import { describe, it, expect, vi } from "vitest";
import { RealGitHubClient } from "../../src/github/realGitHubClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function buildClient(logger = makeLogger()) {
  const client = new RealGitHubClient("token", logger as never);
  return { client, logger };
}

function injectOctokit(client: RealGitHubClient, octokit: Record<string, unknown>): void {
  (client as unknown as { octokit: unknown }).octokit = octokit;
}

function httpError(status: number, message = "error") {
  return Object.assign(new Error(message), { status });
}

describe("RealGitHubClient repo name validation", () => {
  it("rejects a repo string without an owner/name split", async () => {
    const { client } = buildClient();
    injectOctokit(client, { repos: { get: vi.fn() } });

    await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
      /Invalid repo format "not-a-valid-repo"/,
    );
  });
});

describe("RealGitHubClient.verifyRepoAccess", () => {
  it("resolves when the repo is accessible", async () => {
    const { client, logger } = buildClient();
    const get = vi.fn().mockResolvedValue({ data: {} });
    injectOctokit(client, { repos: { get } });

    await client.verifyRepoAccess("acme/repo");

    expect(get).toHaveBeenCalledWith({ owner: "acme", repo: "repo" });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("wraps the underlying error with a helpful message", async () => {
    const { client } = buildClient();
    injectOctokit(client, { repos: { get: vi.fn().mockRejectedValue(new Error("404")) } });

    await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
      /cannot access repo "acme\/repo".*Original: 404/,
    );
  });
});

describe("RealGitHubClient.getDefaultBranch", () => {
  it("returns the repo's default branch", async () => {
    const { client } = buildClient();
    injectOctokit(client, { repos: { get: vi.fn().mockResolvedValue({ data: { default_branch: "main" } }) } });

    await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("main");
  });

  it("wraps errors", async () => {
    const { client } = buildClient();
    injectOctokit(client, { repos: { get: vi.fn().mockRejectedValue(new Error("boom")) } });

    await expect(client.getDefaultBranch("acme/repo")).rejects.toThrow(
      /GitHub getDefaultBranch failed for "acme\/repo".*boom/,
    );
  });
});

describe("RealGitHubClient.createBranch", () => {
  it("creates a ref from the default branch's sha", async () => {
    const { client, logger } = buildClient();
    const createRef = vi.fn().mockResolvedValue({});
    injectOctokit(client, {
      repos: { get: vi.fn().mockResolvedValue({ data: { default_branch: "main" } }) },
      git: {
        getRef: vi.fn().mockResolvedValue({ data: { object: { sha: "abc123" } } }),
        createRef,
      },
    });

    await client.createBranch("acme/repo", "ai/run-1");

    expect(createRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      ref: "refs/heads/ai/run-1",
      sha: "abc123",
    });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("treats a 422 as the branch already existing and returns without throwing", async () => {
    const { client, logger } = buildClient();
    injectOctokit(client, {
      repos: { get: vi.fn().mockResolvedValue({ data: { default_branch: "main" } }) },
      git: {
        getRef: vi.fn().mockResolvedValue({ data: { object: { sha: "abc123" } } }),
        createRef: vi.fn().mockRejectedValue(httpError(422)),
      },
    });

    await expect(client.createBranch("acme/repo", "ai/run-1")).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith(
      { repo: "acme/repo", branchName: "ai/run-1" },
      "Branch already exists on GitHub, continuing",
    );
  });

  it("wraps other errors", async () => {
    const { client } = buildClient();
    injectOctokit(client, {
      repos: { get: vi.fn().mockRejectedValue(new Error("network down")) },
    });

    await expect(client.createBranch("acme/repo", "ai/run-1")).rejects.toThrow(
      /GitHub createBranch failed for "acme\/repo"/,
    );
  });
});

describe("RealGitHubClient.createDraftPR", () => {
  it("creates a draft PR and returns its number", async () => {
    const { client } = buildClient();
    const create = vi.fn().mockResolvedValue({ data: { number: 42 } });
    injectOctokit(client, { pulls: { create } });

    const prNumber = await client.createDraftPR("acme/repo", "ai/run-1", "main", "Title", "Body");

    expect(prNumber).toBe(42);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ head: "ai/run-1", base: "main", draft: true }),
    );
  });

  it("throws a wrapped error for a 422 caused by invalid field validation", async () => {
    const { client, logger } = buildClient();
    injectOctokit(client, {
      pulls: {
        create: vi.fn().mockRejectedValue(httpError(422, '{"code":"invalid","field":"base"}')),
        list: vi.fn(),
      },
    });

    await expect(
      client.createDraftPR("acme/repo", "ai/run-1", "missing-base", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
    expect(logger.error).toHaveBeenCalled();
  });

  it("returns the existing open PR's number when a 422 indicates a PR already exists", async () => {
    const { client, logger } = buildClient();
    injectOctokit(client, {
      pulls: {
        create: vi.fn().mockRejectedValue(httpError(422, "A pull request already exists")),
        list: vi.fn().mockResolvedValue({ data: [{ number: 7 }] }),
      },
    });

    const prNumber = await client.createDraftPR("acme/repo", "ai/run-1", "main", "Title", "Body");

    expect(prNumber).toBe(7);
    expect(logger.info).toHaveBeenCalledWith({ repo: "acme/repo", prNumber: 7 }, "Found existing open PR");
  });

  it("throws a wrapped error when a 422 'already exists' case finds no matching open PR", async () => {
    const { client } = buildClient();
    injectOctokit(client, {
      pulls: {
        create: vi.fn().mockRejectedValue(httpError(422, "A pull request already exists")),
        list: vi.fn().mockResolvedValue({ data: [] }),
      },
    });

    await expect(
      client.createDraftPR("acme/repo", "ai/run-1", "main", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
  });

  it("throws a wrapped error for a non-422 failure", async () => {
    const { client } = buildClient();
    injectOctokit(client, { pulls: { create: vi.fn().mockRejectedValue(new Error("server error")) } });

    await expect(
      client.createDraftPR("acme/repo", "ai/run-1", "main", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
  });
});

describe("RealGitHubClient.commentOnPR", () => {
  it("creates an issue comment", async () => {
    const { client } = buildClient();
    const createComment = vi.fn().mockResolvedValue({});
    injectOctokit(client, { issues: { createComment } });

    await client.commentOnPR("acme/repo", 5, "hello");

    expect(createComment).toHaveBeenCalledWith({ owner: "acme", repo: "repo", issue_number: 5, body: "hello" });
  });

  it("wraps errors", async () => {
    const { client } = buildClient();
    injectOctokit(client, { issues: { createComment: vi.fn().mockRejectedValue(new Error("boom")) } });

    await expect(client.commentOnPR("acme/repo", 5, "hello")).rejects.toThrow(
      /GitHub commentOnPR failed for "acme\/repo"/,
    );
  });
});

describe("RealGitHubClient.getPRDiff", () => {
  it("returns the raw diff text", async () => {
    const { client } = buildClient();
    injectOctokit(client, { pulls: { get: vi.fn().mockResolvedValue({ data: "diff --git a b" }) } });

    await expect(client.getPRDiff("acme/repo", 5)).resolves.toBe("diff --git a b");
  });

  it("wraps errors", async () => {
    const { client } = buildClient();
    injectOctokit(client, { pulls: { get: vi.fn().mockRejectedValue(new Error("not found")) } });

    await expect(client.getPRDiff("acme/repo", 5)).rejects.toThrow(/GitHub getPRDiff failed/);
  });
});

describe("RealGitHubClient.markPRReady", () => {
  it("does nothing when the PR is already not a draft", async () => {
    const { client } = buildClient();
    const graphql = vi.fn();
    injectOctokit(client, { pulls: { get: vi.fn().mockResolvedValue({ data: { draft: false } }) }, graphql });

    await client.markPRReady("acme/repo", 5);

    expect(graphql).not.toHaveBeenCalled();
  });

  it("marks a draft PR as ready via the GraphQL mutation", async () => {
    const { client, logger } = buildClient();
    const graphql = vi.fn().mockResolvedValue({});
    injectOctokit(client, {
      pulls: { get: vi.fn().mockResolvedValue({ data: { draft: true, node_id: "PR_node1" } }) },
      graphql,
    });

    await client.markPRReady("acme/repo", 5);

    expect(graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
      prId: "PR_node1",
    });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("wraps errors", async () => {
    const { client } = buildClient();
    injectOctokit(client, { pulls: { get: vi.fn().mockRejectedValue(new Error("boom")) } });

    await expect(client.markPRReady("acme/repo", 5)).rejects.toThrow(/GitHub markPRReady failed/);
  });
});

describe("RealGitHubClient.listPRComments", () => {
  it("maps comments, defaulting missing user/body fields", async () => {
    const { client } = buildClient();
    injectOctokit(client, {
      issues: {
        listComments: vi.fn().mockResolvedValue({
          data: [
            { id: 1, user: { login: "alice" }, body: "hi", created_at: "2024-01-01T00:00:00Z" },
            { id: 2, user: null, body: null, created_at: "2024-01-02T00:00:00Z" },
          ],
        }),
      },
    });

    const comments = await client.listPRComments("acme/repo", 5);

    expect(comments).toEqual([
      { id: "1", author: "alice", body: "hi", createdAt: "2024-01-01T00:00:00Z" },
      { id: "2", author: "unknown", body: "", createdAt: "2024-01-02T00:00:00Z" },
    ]);
  });

  it("wraps errors", async () => {
    const { client } = buildClient();
    injectOctokit(client, { issues: { listComments: vi.fn().mockRejectedValue(new Error("boom")) } });

    await expect(client.listPRComments("acme/repo", 5)).rejects.toThrow(/GitHub listPRComments failed/);
  });
});

describe("RealGitHubClient.createPRReviewComment", () => {
  it("creates an inline comment at the given line", async () => {
    const { client } = buildClient();
    const createReviewComment = vi.fn().mockResolvedValue({ data: { id: 900 } });
    injectOctokit(client, {
      pulls: { get: vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } }), createReviewComment },
    });

    const commentId = await client.createPRReviewComment("acme/repo", 5, "body", "a.ts", 10);

    expect(commentId).toBe(900);
    expect(createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ line: 10, side: "RIGHT", commit_id: "sha1" }),
    );
  });

  it("falls back to a file-level comment when the line is not part of the diff (422)", async () => {
    const { client, logger } = buildClient();
    const createReviewComment = vi
      .fn()
      .mockRejectedValueOnce(httpError(422))
      .mockResolvedValueOnce({ data: { id: 901 } });
    injectOctokit(client, {
      pulls: { get: vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } }), createReviewComment },
    });

    const commentId = await client.createPRReviewComment("acme/repo", 5, "body", "a.ts", 10);

    expect(commentId).toBe(901);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ path: "a.ts", line: 10 }),
      "Line not in PR diff, falling back to file-level comment",
    );
    expect(createReviewComment).toHaveBeenLastCalledWith(
      expect.objectContaining({ subject_type: "file", body: "*(line 10)* body" }),
    );
  });

  it("rethrows a non-422 error from the line-specific attempt", async () => {
    const { client } = buildClient();
    injectOctokit(client, {
      pulls: {
        get: vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } }),
        createReviewComment: vi.fn().mockRejectedValue(new Error("server error")),
      },
    });

    await expect(client.createPRReviewComment("acme/repo", 5, "body", "a.ts", 10)).rejects.toThrow(
      /GitHub createPRReviewComment failed/,
    );
  });

  it("creates a file-level comment directly when no line is given", async () => {
    const { client } = buildClient();
    const createReviewComment = vi.fn().mockResolvedValue({ data: { id: 902 } });
    injectOctokit(client, {
      pulls: { get: vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } }), createReviewComment },
    });

    const commentId = await client.createPRReviewComment("acme/repo", 5, "body", "a.ts");

    expect(commentId).toBe(902);
    expect(createReviewComment).toHaveBeenCalledWith(expect.objectContaining({ subject_type: "file" }));
  });

  it("returns 0 when the outer PR lookup fails with a 422 (file not in diff)", async () => {
    const { client, logger } = buildClient();
    injectOctokit(client, { pulls: { get: vi.fn().mockRejectedValue(httpError(422)) } });

    const commentId = await client.createPRReviewComment("acme/repo", 5, "body", "a.ts", 10);

    expect(commentId).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ path: "a.ts" }),
      "Could not post PR review comment (file may not be in diff), skipping",
    );
  });

  it("wraps a non-422 outer failure", async () => {
    const { client } = buildClient();
    injectOctokit(client, { pulls: { get: vi.fn().mockRejectedValue(new Error("boom")) } });

    await expect(client.createPRReviewComment("acme/repo", 5, "body", "a.ts")).rejects.toThrow(
      /GitHub createPRReviewComment failed/,
    );
  });
});

describe("RealGitHubClient.replyToReviewComment", () => {
  it("replies to an existing review comment", async () => {
    const { client } = buildClient();
    const createReplyForReviewComment = vi.fn().mockResolvedValue({});
    injectOctokit(client, { pulls: { createReplyForReviewComment } });

    await client.replyToReviewComment("acme/repo", 5, 900, "reply body");

    expect(createReplyForReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: 900, body: "reply body" }),
    );
  });

  it("swallows errors and logs a warning instead of throwing", async () => {
    const { client, logger } = buildClient();
    injectOctokit(client, {
      pulls: { createReplyForReviewComment: vi.fn().mockRejectedValue(new Error("comment gone")) },
    });

    await expect(client.replyToReviewComment("acme/repo", 5, 900, "reply body")).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ commentId: 900, error: "comment gone" }),
      "Failed to reply to PR review comment, skipping",
    );
  });
});

describe("RealGitHubClient.submitPRReview", () => {
  it("submits a review with the given event", async () => {
    const { client } = buildClient();
    const createReview = vi.fn().mockResolvedValue({});
    injectOctokit(client, { pulls: { createReview } });

    await client.submitPRReview("acme/repo", 5, "looks good", "APPROVE");

    expect(createReview).toHaveBeenCalledWith(
      expect.objectContaining({ body: "looks good", event: "APPROVE" }),
    );
  });

  it("falls back to COMMENT when REQUEST_CHANGES is rejected for being the author's own PR", async () => {
    const { client, logger } = buildClient();
    const createReview = vi
      .fn()
      .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
      .mockResolvedValueOnce({});
    injectOctokit(client, { pulls: { createReview } });

    await client.submitPRReview("acme/repo", 5, "needs work", "REQUEST_CHANGES");

    expect(createReview).toHaveBeenCalledTimes(2);
    expect(createReview).toHaveBeenLastCalledWith(expect.objectContaining({ event: "COMMENT" }));
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ originalEvent: "REQUEST_CHANGES" }),
      "Cannot request changes on own PR, falling back to COMMENT",
    );
  });

  it("wraps other errors without falling back", async () => {
    const { client } = buildClient();
    injectOctokit(client, { pulls: { createReview: vi.fn().mockRejectedValue(new Error("rate limited")) } });

    await expect(client.submitPRReview("acme/repo", 5, "body", "APPROVE")).rejects.toThrow(
      /GitHub submitPRReview failed/,
    );
  });

  it("does not attempt a fallback for an own-PR error when the event is already COMMENT", async () => {
    const { client } = buildClient();
    const createReview = vi.fn().mockRejectedValue(new Error("Can not request changes on your own pull request"));
    injectOctokit(client, { pulls: { createReview } });

    await expect(client.submitPRReview("acme/repo", 5, "body", "COMMENT")).rejects.toThrow(
      /GitHub submitPRReview failed/,
    );
    expect(createReview).toHaveBeenCalledTimes(1);
  });
});
