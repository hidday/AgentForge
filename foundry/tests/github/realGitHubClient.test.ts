import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealGitHubClient } from "../../src/github/realGitHubClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeClient() {
  const logger = makeLogger();
  const client = new RealGitHubClient("test-token", logger as never);
  const octokit = {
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
  (client as unknown as { octokit: typeof octokit }).octokit = octokit;
  return { client, octokit, logger };
}

function apiError(status: number, message = "api error") {
  return Object.assign(new Error(message), { status });
}

describe("RealGitHubClient repo/branch naming", () => {
  it("rejects a repo string without an owner/repo slash", async () => {
    const { client } = makeClient();
    await expect(client.getDefaultBranch("no-slash")).rejects.toThrow('Invalid repo format "no-slash"');
  });
});

describe("RealGitHubClient.verifyRepoAccess", () => {
  it("resolves when the repo is accessible", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: {} });
    await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
  });

  it("wraps the underlying error with guidance when access fails", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockRejectedValue(new Error("Not Found"));
    await expect(client.verifyRepoAccess("org/repo")).rejects.toThrow(
      'GitHub: cannot access repo "org/repo"',
    );
  });
});

describe("RealGitHubClient.getDefaultBranch", () => {
  it("returns the repo's default branch", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });
    expect(await client.getDefaultBranch("org/repo")).toBe("develop");
  });

  it("wraps a failure with the operation name", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockRejectedValue(new Error("boom"));
    await expect(client.getDefaultBranch("org/repo")).rejects.toThrow("GitHub getDefaultBranch failed");
  });
});

describe("RealGitHubClient.createBranch", () => {
  it("creates a ref from the default branch's sha", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
    octokit.git.createRef.mockResolvedValue({});

    await client.createBranch("org/repo", "ai/run-1");

    expect(octokit.git.createRef).toHaveBeenCalledWith({
      owner: "org",
      repo: "repo",
      ref: "refs/heads/ai/run-1",
      sha: "abc123",
    });
  });

  it("treats a 422 (branch already exists) as success rather than an error", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
    octokit.git.createRef.mockRejectedValue(apiError(422));

    await expect(client.createBranch("org/repo", "ai/run-1")).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith(
      { repo: "org/repo", branchName: "ai/run-1" },
      "Branch already exists on GitHub, continuing",
    );
  });

  it("wraps a non-422 error", async () => {
    const { client, octokit } = makeClient();
    octokit.repos.get.mockRejectedValue(new Error("rate limited"));
    await expect(client.createBranch("org/repo", "ai/run-1")).rejects.toThrow("GitHub createBranch failed");
  });
});

describe("RealGitHubClient.createDraftPR", () => {
  it("creates a draft PR and returns its number", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockResolvedValue({ data: { number: 42 } });

    const prNumber = await client.createDraftPR("org/repo", "head", "base", "title", "body");

    expect(prNumber).toBe(42);
    expect(octokit.pulls.create).toHaveBeenCalledWith(
      expect.objectContaining({ head: "head", base: "base", draft: true }),
    );
  });

  it("on a 422 validation error (invalid field), wraps and throws without looking up existing PRs", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockRejectedValue(apiError(422, '{"code":"missing_field"}'));

    await expect(client.createDraftPR("org/repo", "head", "base", "t", "b")).rejects.toThrow(
      "GitHub createDraftPR failed",
    );
    expect(octokit.pulls.list).not.toHaveBeenCalled();
  });

  it("on a 422 'PR already exists' error, looks up and returns the existing open PR", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockRejectedValue(apiError(422, "A pull request already exists"));
    octokit.pulls.list.mockResolvedValue({ data: [{ number: 77 }] });

    const prNumber = await client.createDraftPR("org/repo", "head", "base", "t", "b");

    expect(prNumber).toBe(77);
  });

  it("re-throws when a 422 'already exists' error has no matching open PR to fall back to", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockRejectedValue(apiError(422, "A pull request already exists"));
    octokit.pulls.list.mockResolvedValue({ data: [] });

    await expect(client.createDraftPR("org/repo", "head", "base", "t", "b")).rejects.toThrow(
      "GitHub createDraftPR failed",
    );
  });

  it("wraps a non-422 error", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.create.mockRejectedValue(new Error("network error"));
    await expect(client.createDraftPR("org/repo", "head", "base", "t", "b")).rejects.toThrow(
      "GitHub createDraftPR failed",
    );
  });
});

describe("RealGitHubClient.commentOnPR", () => {
  it("posts the comment", async () => {
    const { client, octokit } = makeClient();
    octokit.issues.createComment.mockResolvedValue({});
    await client.commentOnPR("org/repo", 1, "hello");
    expect(octokit.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 1, body: "hello" }),
    );
  });

  it("wraps a failure", async () => {
    const { client, octokit } = makeClient();
    octokit.issues.createComment.mockRejectedValue(new Error("fail"));
    await expect(client.commentOnPR("org/repo", 1, "hello")).rejects.toThrow("GitHub commentOnPR failed");
  });
});

describe("RealGitHubClient.getPRDiff", () => {
  it("returns the raw diff text", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: "diff --git a/x b/x" });
    expect(await client.getPRDiff("org/repo", 1)).toBe("diff --git a/x b/x");
  });

  it("wraps a failure", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockRejectedValue(new Error("fail"));
    await expect(client.getPRDiff("org/repo", 1)).rejects.toThrow("GitHub getPRDiff failed");
  });
});

describe("RealGitHubClient.markPRReady", () => {
  it("is a no-op when the PR is already not a draft", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { draft: false } });

    await client.markPRReady("org/repo", 1);

    expect(octokit.graphql).not.toHaveBeenCalled();
  });

  it("marks a draft PR ready via the GraphQL mutation", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
    octokit.graphql.mockResolvedValue({});

    await client.markPRReady("org/repo", 1);

    expect(octokit.graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
      prId: "node-1",
    });
  });

  it("wraps a failure", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockRejectedValue(new Error("fail"));
    await expect(client.markPRReady("org/repo", 1)).rejects.toThrow("GitHub markPRReady failed");
  });
});

describe("RealGitHubClient.listPRComments", () => {
  it("maps API comments to PRComment, defaulting missing author/body", async () => {
    const { client, octokit } = makeClient();
    octokit.issues.listComments.mockResolvedValue({
      data: [
        { id: 1, user: { login: "alice" }, body: "hi", created_at: "2026-01-01T00:00:00Z" },
        { id: 2, user: null, body: null, created_at: "2026-01-02T00:00:00Z" },
      ],
    });

    const comments = await client.listPRComments("org/repo", 1);

    expect(comments).toEqual([
      { id: "1", author: "alice", body: "hi", createdAt: "2026-01-01T00:00:00Z" },
      { id: "2", author: "unknown", body: "", createdAt: "2026-01-02T00:00:00Z" },
    ]);
  });

  it("wraps a failure", async () => {
    const { client, octokit } = makeClient();
    octokit.issues.listComments.mockRejectedValue(new Error("fail"));
    await expect(client.listPRComments("org/repo", 1)).rejects.toThrow("GitHub listPRComments failed");
  });
});

describe("RealGitHubClient.createPRReviewComment", () => {
  it("creates a line-level comment when a line is given", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 55 } });

    const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts", 10);

    expect(id).toBe(55);
    expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ body: "body", path: "src/a.ts", line: 10, side: "RIGHT", commit_id: "sha1" }),
    );
  });

  it("falls back to a file-level comment when the line comment 422s (line not in diff)", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment
      .mockRejectedValueOnce(apiError(422))
      .mockResolvedValueOnce({ data: { id: 56 } });

    const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts", 10);

    expect(id).toBe(56);
    expect(octokit.pulls.createReviewComment).toHaveBeenLastCalledWith(
      expect.objectContaining({ subject_type: "file", body: "*(line 10)* body" }),
    );
    expect(logger.warn).toHaveBeenCalled();
  });

  it("re-throws a non-422 error from the line-level attempt", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockRejectedValue(new Error("network error"));

    await expect(client.createPRReviewComment("org/repo", 1, "body", "src/a.ts", 10)).rejects.toThrow(
      "GitHub createPRReviewComment failed",
    );
  });

  it("creates a file-level comment directly when no line is given", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 57 } });

    const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts");

    expect(id).toBe(57);
    expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ subject_type: "file" }),
    );
  });

  it("returns 0 and logs a warning when the whole operation 422s (file not in diff at all)", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.get.mockRejectedValue(apiError(422));

    const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts");

    expect(id).toBe(0);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("wraps a non-422 failure from the outer try/catch", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.get.mockRejectedValue(new Error("fail"));
    await expect(client.createPRReviewComment("org/repo", 1, "body", "src/a.ts")).rejects.toThrow(
      "GitHub createPRReviewComment failed",
    );
  });
});

describe("RealGitHubClient.replyToReviewComment", () => {
  it("replies to the comment", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReplyForReviewComment.mockResolvedValue({});
    await client.replyToReviewComment("org/repo", 1, 55, "thanks");
    expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: 55, body: "thanks" }),
    );
  });

  it("swallows a failure and logs a warning instead of throwing", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.createReplyForReviewComment.mockRejectedValue(new Error("fail"));
    await expect(client.replyToReviewComment("org/repo", 1, 55, "thanks")).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe("RealGitHubClient.submitPRReview", () => {
  it("submits the review with the given event", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReview.mockResolvedValue({});
    await client.submitPRReview("org/repo", 1, "lgtm", "APPROVE");
    expect(octokit.pulls.createReview).toHaveBeenCalledWith(
      expect.objectContaining({ body: "lgtm", event: "APPROVE" }),
    );
  });

  it("falls back to COMMENT when REQUEST_CHANGES fails because it's the author's own PR", async () => {
    const { client, octokit, logger } = makeClient();
    octokit.pulls.createReview
      .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
      .mockResolvedValueOnce({});

    await client.submitPRReview("org/repo", 1, "needs work", "REQUEST_CHANGES");

    expect(octokit.pulls.createReview).toHaveBeenLastCalledWith(
      expect.objectContaining({ event: "COMMENT" }),
    );
    expect(logger.info).toHaveBeenCalled();
  });

  it("re-throws when the own-PR fallback does not apply (event is already COMMENT)", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReview.mockRejectedValue(
      new Error("Can not request changes on your own pull request"),
    );

    await expect(client.submitPRReview("org/repo", 1, "note", "COMMENT")).rejects.toThrow(
      "GitHub submitPRReview failed",
    );
  });

  it("wraps an unrelated failure", async () => {
    const { client, octokit } = makeClient();
    octokit.pulls.createReview.mockRejectedValue(new Error("rate limited"));
    await expect(client.submitPRReview("org/repo", 1, "note", "APPROVE")).rejects.toThrow(
      "GitHub submitPRReview failed",
    );
  });
});
