import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealGitHubClient } from "../../src/github/realGitHubClient.js";

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

interface FakeOctokit {
  repos: { get: ReturnType<typeof vi.fn> };
  git: { getRef: ReturnType<typeof vi.fn>; createRef: ReturnType<typeof vi.fn> };
  pulls: {
    create: ReturnType<typeof vi.fn>;
    list: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    createReviewComment: ReturnType<typeof vi.fn>;
    createReplyForReviewComment: ReturnType<typeof vi.fn>;
    createReview: ReturnType<typeof vi.fn>;
  };
  issues: { createComment: ReturnType<typeof vi.fn>; listComments: ReturnType<typeof vi.fn> };
  graphql: ReturnType<typeof vi.fn>;
}

function makeFakeOctokit(): FakeOctokit {
  return {
    repos: { get: vi.fn() },
    git: { getRef: vi.fn(), createRef: vi.fn() },
    pulls: {
      create: vi.fn(),
      list: vi.fn(),
      get: vi.fn(),
      createReviewComment: vi.fn(),
      createReplyForReviewComment: vi.fn(),
      createReview: vi.fn(),
    },
    issues: { createComment: vi.fn(), listComments: vi.fn() },
    graphql: vi.fn(),
  };
}

function makeClient(): { client: RealGitHubClient; octokit: FakeOctokit; logger: ReturnType<typeof makeLogger> } {
  const logger = makeLogger();
  const client = new RealGitHubClient("fake-token", logger as never);
  const octokit = makeFakeOctokit();
  (client as unknown as { octokit: FakeOctokit }).octokit = octokit;
  return { client, octokit, logger };
}

function httpError(status: number, message = "boom"): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("RealGitHubClient repo path parsing", () => {
  it("throws a descriptive error for a repo string without an owner/repo slash", async () => {
    const { client } = makeClient();
    await expect(client.getDefaultBranch("invalid-repo-name")).rejects.toThrow(
      /Invalid repo format "invalid-repo-name", expected "owner\/repo"/,
    );
  });
});

describe("RealGitHubClient.verifyRepoAccess", () => {
  it("resolves when the repo is accessible", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    await expect(client.verifyRepoAccess("acme/widgets")).resolves.toBeUndefined();
    expect(octokit.repos.get).toHaveBeenCalledWith({ owner: "acme", repo: "widgets" });
  });

  it("wraps the underlying error with a helpful message when access fails", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockRejectedValue(httpError(404, "Not Found"));
    await expect(client.verifyRepoAccess("acme/widgets")).rejects.toThrow(
      /cannot access repo "acme\/widgets".*Not Found/s,
    );
  });

  it("stringifies a rejection that is not an Error instance", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockRejectedValue("plain string rejection");
    await expect(client.verifyRepoAccess("acme/widgets")).rejects.toThrow(
      /Original: plain string rejection/,
    );
  });
});

describe("RealGitHubClient.getDefaultBranch", () => {
  it("returns the repo's default branch", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });
    await expect(client.getDefaultBranch("acme/widgets")).resolves.toBe("develop");
  });

  it("wraps the error on failure", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockRejectedValue(new Error("network down"));
    await expect(client.getDefaultBranch("acme/widgets")).rejects.toThrow(
      /GitHub getDefaultBranch failed for "acme\/widgets".*network down/,
    );
  });

  it("stringifies a non-Error rejection when wrapping the failure", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockRejectedValue({ weird: "object" });
    await expect(client.getDefaultBranch("acme/widgets")).rejects.toThrow(
      /GitHub getDefaultBranch failed.*\[object Object\]/,
    );
  });
});

describe("RealGitHubClient.createBranch", () => {
  it("creates a branch ref from the default branch's sha", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
    octokit.git.createRef.mockResolvedValue({});

    await client.createBranch("acme/widgets", "ai/issue-1");

    expect(octokit.git.getRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      ref: "heads/main",
    });
    expect(octokit.git.createRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      ref: "refs/heads/ai/issue-1",
      sha: "abc123",
    });
  });

  it("treats a 422 (branch already exists) as success", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
    octokit.git.createRef.mockRejectedValue(httpError(422));

    await expect(client.createBranch("acme/widgets", "ai/issue-1")).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "acme/widgets", branchName: "ai/issue-1" }),
      expect.stringContaining("already exists"),
    );
  });

  it("wraps and rethrows non-422 errors", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.git.getRef.mockRejectedValue(new Error("ref lookup failed"));

    await expect(client.createBranch("acme/widgets", "ai/issue-1")).rejects.toThrow(
      /GitHub createBranch failed for "acme\/widgets".*ref lookup failed/,
    );
  });
});

describe("RealGitHubClient.createDraftPR", () => {
  it("creates a draft PR and returns its number", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockResolvedValue({ data: { number: 55 } });

    const prNumber = await client.createDraftPR("acme/widgets", "ai/issue-1", "main", "Title", "Body");

    expect(prNumber).toBe(55);
    expect(octokit.pulls.create).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      head: "ai/issue-1",
      base: "main",
      title: "Title",
      body: "Body",
      draft: true,
    });
  });

  it("throws on a 422 field-validation error (invalid base branch)", async () => {
    const { client, octokit, logger } = makeClient();
    const err = httpError(422, '{"code":"invalid","field":"base"}');
    octokit.pulls.create.mockRejectedValue(err);

    await expect(
      client.createDraftPR("acme/widgets", "ai/issue-1", "bad-base", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
    expect(logger.error).toHaveBeenCalled();
  });

  it("treats a 422 whose rejection is not an Error instance as non-field-validation", async () => {
    const { client, octokit } = makeClient();
    const err = { status: 422 };
    octokit.pulls.create.mockRejectedValue(err);
    octokit.pulls.list.mockResolvedValue({ data: [] });

    await expect(
      client.createDraftPR("acme/widgets", "ai/issue-1", "main", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
  });

  it("falls back to the existing open PR on a 422 'already exists' error", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockRejectedValue(httpError(422, "A pull request already exists"));
    octokit.pulls.list.mockResolvedValue({ data: [{ number: 77 }] });

    const prNumber = await client.createDraftPR("acme/widgets", "ai/issue-1", "main", "Title", "Body");

    expect(prNumber).toBe(77);
    expect(octokit.pulls.list).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      head: "acme:ai/issue-1",
      base: "main",
      state: "open",
    });
  });

  it("rethrows a wrapped error when a 422 'already exists' lookup finds nothing", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockRejectedValue(httpError(422, "A pull request already exists"));
    octokit.pulls.list.mockResolvedValue({ data: [] });

    await expect(
      client.createDraftPR("acme/widgets", "ai/issue-1", "main", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
  });

  it("wraps a non-422 error", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockRejectedValue(new Error("rate limited"));

    await expect(
      client.createDraftPR("acme/widgets", "ai/issue-1", "main", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed.*rate limited/);
  });
});

describe("RealGitHubClient.commentOnPR", () => {
  it("creates an issue comment on the PR", async () => {
    const { client, octokit } = makeClient();
    octokit.issues.createComment.mockResolvedValue({});
    await client.commentOnPR("acme/widgets", 7, "Hello");
    expect(octokit.issues.createComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      issue_number: 7,
      body: "Hello",
    });
  });

  it("wraps the error on failure", async () => {
    const { client, octokit } = makeClient();
    octokit.issues.createComment.mockRejectedValue(new Error("403 forbidden"));
    await expect(client.commentOnPR("acme/widgets", 7, "Hello")).rejects.toThrow(
      /GitHub commentOnPR failed.*403 forbidden/,
    );
  });
});

describe("RealGitHubClient.getPRDiff", () => {
  it("returns the diff text", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: "diff --git a/x b/x" });
    await expect(client.getPRDiff("acme/widgets", 7)).resolves.toBe("diff --git a/x b/x");
  });

  it("wraps the error on failure", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockRejectedValue(new Error("not found"));
    await expect(client.getPRDiff("acme/widgets", 7)).rejects.toThrow(/GitHub getPRDiff failed/);
  });
});

describe("RealGitHubClient.markPRReady", () => {
  it("marks a draft PR ready via the GraphQL mutation", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
    octokit.graphql.mockResolvedValue({});

    await client.markPRReady("acme/widgets", 7);

    expect(octokit.graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
      prId: "node-1",
    });
  });

  it("does nothing when the PR is already not a draft", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { draft: false, node_id: "node-1" } });

    await client.markPRReady("acme/widgets", 7);

    expect(octokit.graphql).not.toHaveBeenCalled();
  });

  it("wraps the error on failure", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockRejectedValue(new Error("boom"));
    await expect(client.markPRReady("acme/widgets", 7)).rejects.toThrow(/GitHub markPRReady failed/);
  });
});

describe("RealGitHubClient.listPRComments", () => {
  it("maps API comments to the PRComment shape", async () => {
    const { client, octokit } = makeClient();
    octokit.issues.listComments.mockResolvedValue({
      data: [
        { id: 1, user: { login: "alice" }, body: "LGTM", created_at: "2024-01-01T00:00:00Z" },
        { id: 2, user: null, body: null, created_at: "2024-01-02T00:00:00Z" },
      ],
    });

    const comments = await client.listPRComments("acme/widgets", 7);

    expect(comments).toEqual([
      { id: "1", author: "alice", body: "LGTM", createdAt: "2024-01-01T00:00:00Z" },
      { id: "2", author: "unknown", body: "", createdAt: "2024-01-02T00:00:00Z" },
    ]);
  });

  it("wraps the error on failure", async () => {
    const { client, octokit } = makeClient();
    octokit.issues.listComments.mockRejectedValue(new Error("boom"));
    await expect(client.listPRComments("acme/widgets", 7)).rejects.toThrow(/GitHub listPRComments failed/);
  });
});

describe("RealGitHubClient.createPRReviewComment", () => {
  it("creates a line-level review comment when a line is given", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 500 } });

    const id = await client.createPRReviewComment("acme/widgets", 7, "Issue here", "src/a.ts", 10);

    expect(id).toBe(500);
    expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      pull_number: 7,
      body: "Issue here",
      path: "src/a.ts",
      line: 10,
      side: "RIGHT",
      commit_id: "sha1",
    });
  });

  it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment
      .mockRejectedValueOnce(httpError(422))
      .mockResolvedValueOnce({ data: { id: 501 } });

    const id = await client.createPRReviewComment("acme/widgets", 7, "Issue here", "src/a.ts", 10);

    expect(id).toBe(501);
    expect(octokit.pulls.createReviewComment).toHaveBeenLastCalledWith({
      owner: "acme",
      repo: "widgets",
      pull_number: 7,
      body: "*(line 10)* Issue here",
      path: "src/a.ts",
      subject_type: "file",
      commit_id: "sha1",
    });
    expect(logger.warn).toHaveBeenCalled();
  });

  it("rethrows a non-422 error from the line-level attempt", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockRejectedValueOnce(new Error("server error"));

    await expect(
      client.createPRReviewComment("acme/widgets", 7, "Issue here", "src/a.ts", 10),
    ).rejects.toThrow(/GitHub createPRReviewComment failed/);
  });

  it("creates a file-level comment directly when no line is given", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 502 } });

    const id = await client.createPRReviewComment("acme/widgets", 7, "Issue here", "src/a.ts");

    expect(id).toBe(502);
    expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      pull_number: 7,
      body: "Issue here",
      path: "src/a.ts",
      subject_type: "file",
      commit_id: "sha1",
    });
  });

  it("returns 0 and logs a warning when the whole operation 422s (file not in diff)", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.get.mockRejectedValue(httpError(422));

    const id = await client.createPRReviewComment("acme/widgets", 7, "Issue here", "src/a.ts");

    expect(id).toBe(0);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("wraps a non-422 error from outside the line/file branches", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockRejectedValue(new Error("boom"));

    await expect(
      client.createPRReviewComment("acme/widgets", 7, "Issue here", "src/a.ts"),
    ).rejects.toThrow(/GitHub createPRReviewComment failed/);
  });
});

describe("RealGitHubClient.replyToReviewComment", () => {
  it("replies to a review comment", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReplyForReviewComment.mockResolvedValue({});

    await client.replyToReviewComment("acme/widgets", 7, 1001, "Thanks, fixed.");

    expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      pull_number: 7,
      comment_id: 1001,
      body: "Thanks, fixed.",
    });
  });

  it("logs a warning and does not throw when the reply fails", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.createReplyForReviewComment.mockRejectedValue(new Error("comment deleted"));

    await expect(
      client.replyToReviewComment("acme/widgets", 7, 1001, "Thanks, fixed."),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "comment deleted" }),
      expect.any(String),
    );
  });

  it("stringifies a non-Error rejection in the warning log", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.createReplyForReviewComment.mockRejectedValue("rate limited");

    await client.replyToReviewComment("acme/widgets", 7, 1001, "Thanks, fixed.");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "rate limited" }),
      expect.any(String),
    );
  });
});

describe("RealGitHubClient.submitPRReview", () => {
  it("submits a review with the given event", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReview.mockResolvedValue({});

    await client.submitPRReview("acme/widgets", 7, "Looks good", "APPROVE");

    expect(octokit.pulls.createReview).toHaveBeenCalledWith({
      owner: "acme",
      repo: "widgets",
      pull_number: 7,
      body: "Looks good",
      event: "APPROVE",
    });
  });

  it("falls back to COMMENT when GitHub refuses REQUEST_CHANGES on the author's own PR", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.createReview
      .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
      .mockResolvedValueOnce({});

    await client.submitPRReview("acme/widgets", 7, "Needs work", "REQUEST_CHANGES");

    expect(octokit.pulls.createReview).toHaveBeenNthCalledWith(2, {
      owner: "acme",
      repo: "widgets",
      pull_number: 7,
      body: "Needs work",
      event: "COMMENT",
    });
    expect(logger.info).toHaveBeenCalled();
  });

  it("does not fall back when the event is already COMMENT", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReview.mockRejectedValue(
      new Error("Can not request changes on your own pull request"),
    );

    await expect(client.submitPRReview("acme/widgets", 7, "Note", "COMMENT")).rejects.toThrow(
      /GitHub submitPRReview failed/,
    );
  });

  it("rethrows a wrapped error for unrelated failures", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReview.mockRejectedValue(new Error("rate limited"));

    await expect(client.submitPRReview("acme/widgets", 7, "Note", "APPROVE")).rejects.toThrow(
      /GitHub submitPRReview failed.*rate limited/,
    );
  });

  it("falls back to COMMENT when the rejection is a non-Error matching string", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReview
      .mockRejectedValueOnce("Can not request changes on your own pull request")
      .mockResolvedValueOnce({});

    await client.submitPRReview("acme/widgets", 7, "Needs work", "REQUEST_CHANGES");

    expect(octokit.pulls.createReview).toHaveBeenNthCalledWith(2, {
      owner: "acme",
      repo: "widgets",
      pull_number: 7,
      body: "Needs work",
      event: "COMMENT",
    });
  });
});
