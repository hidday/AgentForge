import { describe, it, expect, vi } from "vitest";
import { RealGitHubClient } from "../../src/github/realGitHubClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeFakeOctokit(overrides: Record<string, Record<string, unknown>> = {}) {
  return {
    repos: { get: vi.fn(), ...overrides.repos },
    git: { getRef: vi.fn(), createRef: vi.fn(), ...overrides.git },
    pulls: {
      create: vi.fn(),
      list: vi.fn(),
      get: vi.fn(),
      createReviewComment: vi.fn(),
      createReplyForReviewComment: vi.fn(),
      createReview: vi.fn(),
      ...overrides.pulls,
    },
    issues: { createComment: vi.fn(), listComments: vi.fn(), ...overrides.issues },
    graphql: vi.fn(),
    ...overrides,
  };
}

function withFakeOctokit(client: RealGitHubClient, octokit: ReturnType<typeof makeFakeOctokit>) {
  (client as unknown as { octokit: unknown }).octokit = octokit;
  return octokit;
}

function statusError(status: number, message = "boom") {
  return Object.assign(new Error(message), { status });
}

describe("RealGitHubClient repo-format validation", () => {
  it("throws a clear error when the repo string is not owner/repo", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
      /Invalid repo format "not-a-valid-repo"/,
    );
  });
});

describe("RealGitHubClient.verifyRepoAccess", () => {
  it("resolves and logs on success", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.repos.get.mockResolvedValue({ data: {} });

    await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
    expect(octokit.repos.get).toHaveBeenCalledWith({ owner: "org", repo: "repo" });
  });

  it("wraps the underlying error with a helpful message and cause", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    const original = new Error("401 Unauthorized");
    octokit.repos.get.mockRejectedValue(original);

    await expect(client.verifyRepoAccess("org/repo")).rejects.toThrow(
      /cannot access repo "org\/repo".*401 Unauthorized/s,
    );
  });
});

describe("RealGitHubClient.getDefaultBranch", () => {
  it("returns the repo's default branch", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });

    expect(await client.getDefaultBranch("org/repo")).toBe("develop");
  });

  it("wraps errors", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.repos.get.mockRejectedValue(new Error("not found"));

    await expect(client.getDefaultBranch("org/repo")).rejects.toThrow(
      /GitHub getDefaultBranch failed for "org\/repo".*not found/,
    );
  });
});

describe("RealGitHubClient.createBranch", () => {
  it("creates a branch off the default branch's HEAD sha", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
    octokit.git.createRef.mockResolvedValue({});

    await client.createBranch("org/repo", "feature/x");

    expect(octokit.git.getRef).toHaveBeenCalledWith({ owner: "org", repo: "repo", ref: "heads/main" });
    expect(octokit.git.createRef).toHaveBeenCalledWith({
      owner: "org",
      repo: "repo",
      ref: "refs/heads/feature/x",
      sha: "abc123",
    });
  });

  it("treats a 422 as the branch already existing and does not throw", async () => {
    const logger = makeLogger();
    const client = new RealGitHubClient("token", logger as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
    octokit.git.createRef.mockRejectedValue(statusError(422));

    await expect(client.createBranch("org/repo", "feature/x")).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith(
      { repo: "org/repo", branchName: "feature/x" },
      "Branch already exists on GitHub, continuing",
    );
  });

  it("wraps a non-422 error", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.repos.get.mockRejectedValue(statusError(500, "server error"));

    await expect(client.createBranch("org/repo", "feature/x")).rejects.toThrow(
      /GitHub createBranch failed for "org\/repo"/,
    );
  });
});

describe("RealGitHubClient.createDraftPR", () => {
  it("creates a draft PR and returns its number", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.create.mockResolvedValue({ data: { number: 55 } });

    const prNumber = await client.createDraftPR("org/repo", "feature/x", "main", "Title", "Body");

    expect(prNumber).toBe(55);
    expect(octokit.pulls.create).toHaveBeenCalledWith(
      expect.objectContaining({ head: "feature/x", base: "main", draft: true }),
    );
  });

  it("on a 422 field-validation error, logs and throws a wrapped error", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.create.mockRejectedValue(
      statusError(422, '{"message":"Validation Failed","errors":[{"code":"invalid"}]}'),
    );

    await expect(client.createDraftPR("org/repo", "feature/x", "main", "Title", "Body")).rejects.toThrow(
      /GitHub createDraftPR failed/,
    );
  });

  it("on a 422 duplicate-PR error, looks up and returns the existing open PR", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.create.mockRejectedValue(statusError(422, "A pull request already exists"));
    octokit.pulls.list.mockResolvedValue({ data: [{ number: 77 }] });

    const prNumber = await client.createDraftPR("org/repo", "feature/x", "main", "Title", "Body");

    expect(prNumber).toBe(77);
    expect(octokit.pulls.list).toHaveBeenCalledWith(
      expect.objectContaining({ head: "org:feature/x", base: "main", state: "open" }),
    );
  });

  it("on a 422 with no existing open PR found, throws a wrapped error", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.create.mockRejectedValue(statusError(422, "A pull request already exists"));
    octokit.pulls.list.mockResolvedValue({ data: [] });

    await expect(client.createDraftPR("org/repo", "feature/x", "main", "Title", "Body")).rejects.toThrow(
      /GitHub createDraftPR failed/,
    );
  });

  it("wraps a non-422 error", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.create.mockRejectedValue(statusError(500));

    await expect(client.createDraftPR("org/repo", "feature/x", "main", "Title", "Body")).rejects.toThrow(
      /GitHub createDraftPR failed/,
    );
  });
});

describe("RealGitHubClient.commentOnPR", () => {
  it("posts an issue comment", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.issues.createComment.mockResolvedValue({});

    await client.commentOnPR("org/repo", 10, "hello");

    expect(octokit.issues.createComment).toHaveBeenCalledWith({
      owner: "org",
      repo: "repo",
      issue_number: 10,
      body: "hello",
    });
  });

  it("wraps errors", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.issues.createComment.mockRejectedValue(new Error("rate limited"));

    await expect(client.commentOnPR("org/repo", 10, "hello")).rejects.toThrow(
      /GitHub commentOnPR failed/,
    );
  });
});

describe("RealGitHubClient.getPRDiff", () => {
  it("returns the raw diff text", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockResolvedValue({ data: "diff --git a/x b/x" });

    expect(await client.getPRDiff("org/repo", 10)).toBe("diff --git a/x b/x");
  });

  it("wraps errors", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockRejectedValue(new Error("not found"));

    await expect(client.getPRDiff("org/repo", 10)).rejects.toThrow(/GitHub getPRDiff failed/);
  });
});

describe("RealGitHubClient.markPRReady", () => {
  it("does nothing when the PR is already not a draft", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockResolvedValue({ data: { draft: false, node_id: "node-1" } });

    await client.markPRReady("org/repo", 10);

    expect(octokit.graphql).not.toHaveBeenCalled();
  });

  it("marks a draft PR ready via the GraphQL mutation", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
    octokit.graphql.mockResolvedValue({});

    await client.markPRReady("org/repo", 10);

    expect(octokit.graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
      prId: "node-1",
    });
  });

  it("wraps errors", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockRejectedValue(new Error("boom"));

    await expect(client.markPRReady("org/repo", 10)).rejects.toThrow(/GitHub markPRReady failed/);
  });
});

describe("RealGitHubClient.listPRComments", () => {
  it("maps comments, defaulting a missing author to 'unknown' and null body to ''", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.issues.listComments.mockResolvedValue({
      data: [
        { id: 1, user: { login: "alice" }, body: "hi", created_at: "2026-01-01T00:00:00Z" },
        { id: 2, user: null, body: null, created_at: "2026-01-02T00:00:00Z" },
      ],
    });

    const comments = await client.listPRComments("org/repo", 10);

    expect(comments).toEqual([
      { id: "1", author: "alice", body: "hi", createdAt: "2026-01-01T00:00:00Z" },
      { id: "2", author: "unknown", body: "", createdAt: "2026-01-02T00:00:00Z" },
    ]);
  });

  it("wraps errors", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.issues.listComments.mockRejectedValue(new Error("boom"));

    await expect(client.listPRComments("org/repo", 10)).rejects.toThrow(/GitHub listPRComments failed/);
  });
});

describe("RealGitHubClient.createPRReviewComment", () => {
  it("creates a file-level comment when no line is given", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 900 } });

    const id = await client.createPRReviewComment("org/repo", 10, "nit", "src/a.ts");

    expect(id).toBe(900);
    expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ subject_type: "file", path: "src/a.ts", commit_id: "sha1" }),
    );
  });

  it("creates a line-level comment when a line is given", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 901 } });

    const id = await client.createPRReviewComment("org/repo", 10, "nit", "src/a.ts", 42);

    expect(id).toBe(901);
    expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ line: 42, side: "RIGHT", commit_id: "sha1" }),
    );
  });

  it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
    const logger = makeLogger();
    const client = new RealGitHubClient("t", logger as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment
      .mockRejectedValueOnce(statusError(422))
      .mockResolvedValueOnce({ data: { id: 902 } });

    const id = await client.createPRReviewComment("org/repo", 10, "nit", "src/a.ts", 42);

    expect(id).toBe(902);
    expect(octokit.pulls.createReviewComment).toHaveBeenCalledTimes(2);
    const secondCall = octokit.pulls.createReviewComment.mock.calls[1]![0];
    expect(secondCall.body).toBe("*(line 42)* nit");
    expect(secondCall.subject_type).toBe("file");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ path: "src/a.ts", line: 42 }),
      "Line not in PR diff, falling back to file-level comment",
    );
  });

  it("rethrows a non-422 line-level error up to the outer handler and wraps it", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockRejectedValue(statusError(500, "server error"));

    await expect(client.createPRReviewComment("org/repo", 10, "nit", "src/a.ts", 42)).rejects.toThrow(
      /GitHub createPRReviewComment failed/,
    );
  });

  it("returns 0 and logs a warning when the outer call fails with 422 (file not in diff)", async () => {
    const logger = makeLogger();
    const client = new RealGitHubClient("t", logger as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockRejectedValue(statusError(422));

    const id = await client.createPRReviewComment("org/repo", 10, "nit", "src/a.ts");

    expect(id).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ path: "src/a.ts" }),
      "Could not post PR review comment (file may not be in diff), skipping",
    );
  });

  it("wraps a non-422 outer error", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.get.mockRejectedValue(statusError(500));

    await expect(client.createPRReviewComment("org/repo", 10, "nit", "src/a.ts")).rejects.toThrow(
      /GitHub createPRReviewComment failed/,
    );
  });
});

describe("RealGitHubClient.replyToReviewComment", () => {
  it("replies to a review comment", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.createReplyForReviewComment.mockResolvedValue({});

    await client.replyToReviewComment("org/repo", 10, 900, "thanks");

    expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: 900, body: "thanks" }),
    );
  });

  it("swallows errors and logs a warning instead of throwing", async () => {
    const logger = makeLogger();
    const client = new RealGitHubClient("t", logger as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.createReplyForReviewComment.mockRejectedValue(new Error("comment deleted"));

    await expect(client.replyToReviewComment("org/repo", 10, 900, "thanks")).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ commentId: 900, error: "comment deleted" }),
      "Failed to reply to PR review comment, skipping",
    );
  });
});

describe("RealGitHubClient.submitPRReview", () => {
  it("submits a review", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.createReview.mockResolvedValue({});

    await client.submitPRReview("org/repo", 10, "LGTM", "APPROVE");

    expect(octokit.pulls.createReview).toHaveBeenCalledWith(
      expect.objectContaining({ body: "LGTM", event: "APPROVE" }),
    );
  });

  it("falls back to COMMENT when requesting changes on one's own PR is rejected", async () => {
    const logger = makeLogger();
    const client = new RealGitHubClient("t", logger as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.createReview
      .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
      .mockResolvedValueOnce({});

    await client.submitPRReview("org/repo", 10, "needs work", "REQUEST_CHANGES");

    expect(octokit.pulls.createReview).toHaveBeenCalledTimes(2);
    expect(octokit.pulls.createReview).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ event: "COMMENT" }),
    );
  });

  it("wraps the error when the own-PR fallback message does not match (event is already COMMENT)", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.createReview.mockRejectedValue(
      new Error("Can not request changes on your own pull request"),
    );

    await expect(client.submitPRReview("org/repo", 10, "note", "COMMENT")).rejects.toThrow(
      /GitHub submitPRReview failed/,
    );
  });

  it("wraps unrelated errors", async () => {
    const client = new RealGitHubClient("token", makeLogger() as never);
    const octokit = withFakeOctokit(client, makeFakeOctokit());
    octokit.pulls.createReview.mockRejectedValue(new Error("rate limited"));

    await expect(client.submitPRReview("org/repo", 10, "note", "APPROVE")).rejects.toThrow(
      /GitHub submitPRReview failed/,
    );
  });
});
