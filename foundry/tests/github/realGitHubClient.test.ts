import { describe, it, expect, vi } from "vitest";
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
  repos?: { get?: (...a: unknown[]) => unknown };
  git?: { getRef?: (...a: unknown[]) => unknown; createRef?: (...a: unknown[]) => unknown };
  pulls?: {
    create?: (...a: unknown[]) => unknown;
    list?: (...a: unknown[]) => unknown;
    get?: (...a: unknown[]) => unknown;
    createReviewComment?: (...a: unknown[]) => unknown;
    createReplyForReviewComment?: (...a: unknown[]) => unknown;
    createReview?: (...a: unknown[]) => unknown;
  };
  issues?: { createComment?: (...a: unknown[]) => unknown; listComments?: (...a: unknown[]) => unknown };
  graphql?: (...a: unknown[]) => unknown;
}

function buildClient(octokit: FakeOctokit, logger = makeLogger()) {
  const client = new RealGitHubClient("test-token", logger as never);
  (client as unknown as { octokit: FakeOctokit }).octokit = octokit;
  return { client, logger };
}

function httpError(status: number, message = "error") {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("RealGitHubClient repo helpers", () => {
  it("throws for a malformed repo string on verifyRepoAccess", async () => {
    const { client } = buildClient({});
    await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
      'Invalid repo format "not-a-valid-repo", expected "owner/repo"',
    );
  });

  it("verifyRepoAccess resolves when the repo is accessible", async () => {
    const get = vi.fn().mockResolvedValue({ data: {} });
    const { client, logger } = buildClient({ repos: { get } });

    await client.verifyRepoAccess("acme/repo");

    expect(get).toHaveBeenCalledWith({ owner: "acme", repo: "repo" });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("verifyRepoAccess wraps a non-Error rejection and includes the repo name", async () => {
    const get = vi.fn().mockRejectedValue("not-an-error-instance");
    const { client } = buildClient({ repos: { get } });

    await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
      /cannot access repo "acme\/repo".*not-an-error-instance/,
    );
  });

  it("verifyRepoAccess wraps an Error instance's message", async () => {
    const get = vi.fn().mockRejectedValue(new Error("permission denied"));
    const { client } = buildClient({ repos: { get } });

    await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
      /cannot access repo "acme\/repo".*permission denied/,
    );
  });

  it("getDefaultBranch returns the repo's default branch", async () => {
    const get = vi.fn().mockResolvedValue({ data: { default_branch: "develop" } });
    const { client } = buildClient({ repos: { get } });

    expect(await client.getDefaultBranch("acme/repo")).toBe("develop");
  });

  it("getDefaultBranch wraps the underlying error", async () => {
    const get = vi.fn().mockRejectedValue(new Error("network down"));
    const { client } = buildClient({ repos: { get } });

    await expect(client.getDefaultBranch("acme/repo")).rejects.toThrow(
      'GitHub getDefaultBranch failed for "acme/repo": network down',
    );
  });
});

describe("RealGitHubClient.createBranch", () => {
  it("creates a branch ref from the default branch's sha", async () => {
    const get = vi.fn().mockResolvedValue({ data: { default_branch: "main" } });
    const getRef = vi.fn().mockResolvedValue({ data: { object: { sha: "abc123" } } });
    const createRef = vi.fn().mockResolvedValue({});
    const { client, logger } = buildClient({ repos: { get }, git: { getRef, createRef } });

    await client.createBranch("acme/repo", "ai/new-branch");

    expect(getRef).toHaveBeenCalledWith({ owner: "acme", repo: "repo", ref: "heads/main" });
    expect(createRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      ref: "refs/heads/ai/new-branch",
      sha: "abc123",
    });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("logs and returns (does not throw) when the branch already exists (422)", async () => {
    const get = vi.fn().mockResolvedValue({ data: { default_branch: "main" } });
    const getRef = vi.fn().mockResolvedValue({ data: { object: { sha: "abc123" } } });
    const createRef = vi.fn().mockRejectedValue(httpError(422));
    const { client, logger } = buildClient({ repos: { get }, git: { getRef, createRef } });

    await expect(client.createBranch("acme/repo", "ai/existing")).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith(
      { repo: "acme/repo", branchName: "ai/existing" },
      "Branch already exists on GitHub, continuing",
    );
  });

  it("wraps and rethrows for a non-422 failure", async () => {
    const get = vi.fn().mockResolvedValue({ data: { default_branch: "main" } });
    const getRef = vi.fn().mockRejectedValue(httpError(500, "boom"));
    const { client } = buildClient({ repos: { get }, git: { getRef } });

    await expect(client.createBranch("acme/repo", "ai/new-branch")).rejects.toThrow(
      /GitHub createBranch failed for "acme\/repo"/,
    );
  });
});

describe("RealGitHubClient.createDraftPR", () => {
  it("creates a draft PR and returns its number", async () => {
    const create = vi.fn().mockResolvedValue({ data: { number: 55 } });
    const { client, logger } = buildClient({ pulls: { create } });

    const prNumber = await client.createDraftPR("acme/repo", "head", "main", "Title", "Body");

    expect(prNumber).toBe(55);
    expect(create).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      head: "head",
      base: "main",
      title: "Title",
      body: "Body",
      draft: true,
    });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("throws (field validation) when a 422 error body reports an invalid field", async () => {
    const err = httpError(422, 'Validation Failed: {"code":"invalid","field":"base"}');
    const create = vi.fn().mockRejectedValue(err);
    const { client, logger } = buildClient({ pulls: { create } });

    await expect(client.createDraftPR("acme/repo", "head", "main", "T", "B")).rejects.toThrow(
      /GitHub createDraftPR failed/,
    );
    expect(logger.error).toHaveBeenCalled();
  });

  it("throws (field validation) when a 422 error body reports a missing_field code", async () => {
    const err = httpError(422, '{"code":"missing_field"}');
    const create = vi.fn().mockRejectedValue(err);
    const { client } = buildClient({ pulls: { create } });

    await expect(client.createDraftPR("acme/repo", "head", "main", "T", "B")).rejects.toThrow(
      /GitHub createDraftPR failed/,
    );
  });

  it("looks up and returns the existing open PR when 422 means 'PR already exists'", async () => {
    const create = vi.fn().mockRejectedValue(httpError(422, "A pull request already exists"));
    const list = vi.fn().mockResolvedValue({ data: [{ number: 77 }] });
    const { client, logger } = buildClient({ pulls: { create, list } });

    const prNumber = await client.createDraftPR("acme/repo", "head", "main", "T", "B");

    expect(prNumber).toBe(77);
    expect(list).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      head: "acme:head",
      base: "main",
      state: "open",
    });
    expect(logger.info).toHaveBeenCalledWith({ repo: "acme/repo", prNumber: 77 }, "Found existing open PR");
  });

  it("re-throws wrapped when 'already exists' lookup finds no open PR", async () => {
    const create = vi.fn().mockRejectedValue(httpError(422, "A pull request already exists"));
    const list = vi.fn().mockResolvedValue({ data: [] });
    const { client } = buildClient({ pulls: { create, list } });

    await expect(client.createDraftPR("acme/repo", "head", "main", "T", "B")).rejects.toThrow(
      /GitHub createDraftPR failed/,
    );
  });

  it("wraps a non-422 error", async () => {
    const create = vi.fn().mockRejectedValue(new Error("rate limited"));
    const { client } = buildClient({ pulls: { create } });

    await expect(client.createDraftPR("acme/repo", "head", "main", "T", "B")).rejects.toThrow(
      /GitHub createDraftPR failed.*rate limited/,
    );
  });

  it("treats a non-Error 422 rejection whose stringified form looks like a field validation error", async () => {
    const nonErrorRejection = {
      status: 422,
      toString: () => 'Validation Failed: {"code":"invalid"}',
    };
    const create = vi.fn().mockRejectedValue(nonErrorRejection);
    const { client, logger } = buildClient({ pulls: { create } });

    await expect(client.createDraftPR("acme/repo", "head", "main", "T", "B")).rejects.toThrow(
      /GitHub createDraftPR failed/,
    );
    expect(logger.error).toHaveBeenCalled();
  });
});

describe("RealGitHubClient.commentOnPR", () => {
  it("posts an issue comment", async () => {
    const createComment = vi.fn().mockResolvedValue({});
    const { client } = buildClient({ issues: { createComment } });

    await client.commentOnPR("acme/repo", 5, "hello");

    expect(createComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      issue_number: 5,
      body: "hello",
    });
  });

  it("wraps an error", async () => {
    const createComment = vi.fn().mockRejectedValue(new Error("down"));
    const { client } = buildClient({ issues: { createComment } });

    await expect(client.commentOnPR("acme/repo", 5, "hello")).rejects.toThrow(
      /GitHub commentOnPR failed/,
    );
  });

  it("wraps a non-Error rejection by stringifying it", async () => {
    const createComment = vi.fn().mockRejectedValue("plain-string-failure");
    const { client } = buildClient({ issues: { createComment } });

    await expect(client.commentOnPR("acme/repo", 5, "hello")).rejects.toThrow(
      /GitHub commentOnPR failed.*plain-string-failure/,
    );
  });
});

describe("RealGitHubClient.getPRDiff", () => {
  it("returns the raw diff text", async () => {
    const get = vi.fn().mockResolvedValue({ data: "diff --git a b" });
    const { client } = buildClient({ pulls: { get } });

    expect(await client.getPRDiff("acme/repo", 5)).toBe("diff --git a b");
    expect(get).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      pull_number: 5,
      mediaType: { format: "diff" },
    });
  });

  it("wraps an error", async () => {
    const get = vi.fn().mockRejectedValue(new Error("gone"));
    const { client } = buildClient({ pulls: { get } });

    await expect(client.getPRDiff("acme/repo", 5)).rejects.toThrow(/GitHub getPRDiff failed/);
  });
});

describe("RealGitHubClient.markPRReady", () => {
  it("returns early without calling graphql when the PR is already not a draft", async () => {
    const get = vi.fn().mockResolvedValue({ data: { draft: false, node_id: "node-1" } });
    const graphql = vi.fn();
    const { client } = buildClient({ pulls: { get }, graphql });

    await client.markPRReady("acme/repo", 5);

    expect(graphql).not.toHaveBeenCalled();
  });

  it("calls the markPullRequestReadyForReview mutation for a draft PR", async () => {
    const get = vi.fn().mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
    const graphql = vi.fn().mockResolvedValue({});
    const { client, logger } = buildClient({ pulls: { get }, graphql });

    await client.markPRReady("acme/repo", 5);

    expect(graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
      prId: "node-1",
    });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("wraps an error", async () => {
    const get = vi.fn().mockRejectedValue(new Error("not found"));
    const { client } = buildClient({ pulls: { get } });

    await expect(client.markPRReady("acme/repo", 5)).rejects.toThrow(/GitHub markPRReady failed/);
  });
});

describe("RealGitHubClient.listPRComments", () => {
  it("maps comments, defaulting author to 'unknown' and body to ''", async () => {
    const listComments = vi.fn().mockResolvedValue({
      data: [
        { id: 1, user: { login: "alice" }, body: "hi", created_at: "2026-01-01T00:00:00Z" },
        { id: 2, user: null, body: null, created_at: "2026-01-02T00:00:00Z" },
      ],
    });
    const { client } = buildClient({ issues: { listComments } });

    const comments = await client.listPRComments("acme/repo", 5);

    expect(comments).toEqual([
      { id: "1", author: "alice", body: "hi", createdAt: "2026-01-01T00:00:00Z" },
      { id: "2", author: "unknown", body: "", createdAt: "2026-01-02T00:00:00Z" },
    ]);
  });

  it("wraps an error", async () => {
    const listComments = vi.fn().mockRejectedValue(new Error("fail"));
    const { client } = buildClient({ issues: { listComments } });

    await expect(client.listPRComments("acme/repo", 5)).rejects.toThrow(/GitHub listPRComments failed/);
  });
});

describe("RealGitHubClient.createPRReviewComment", () => {
  it("creates a line-level comment when a line is given", async () => {
    const get = vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } });
    const createReviewComment = vi.fn().mockResolvedValue({ data: { id: 999 } });
    const { client } = buildClient({ pulls: { get, createReviewComment } });

    const id = await client.createPRReviewComment("acme/repo", 5, "nit", "src/a.ts", 10);

    expect(id).toBe(999);
    expect(createReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      pull_number: 5,
      body: "nit",
      path: "src/a.ts",
      line: 10,
      side: "RIGHT",
      commit_id: "sha1",
    });
  });

  it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
    const get = vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } });
    const createReviewComment = vi
      .fn()
      .mockRejectedValueOnce(httpError(422))
      .mockResolvedValueOnce({ data: { id: 1000 } });
    const { client, logger } = buildClient({ pulls: { get, createReviewComment } });

    const id = await client.createPRReviewComment("acme/repo", 5, "nit", "src/a.ts", 10);

    expect(id).toBe(1000);
    expect(createReviewComment).toHaveBeenCalledTimes(2);
    expect(createReviewComment).toHaveBeenLastCalledWith({
      owner: "acme",
      repo: "repo",
      pull_number: 5,
      body: "*(line 10)* nit",
      path: "src/a.ts",
      subject_type: "file",
      commit_id: "sha1",
    });
    expect(logger.warn).toHaveBeenCalled();
  });

  it("re-throws a non-422 line-level error without falling back", async () => {
    const get = vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } });
    const createReviewComment = vi.fn().mockRejectedValue(new Error("unexpected"));
    const { client } = buildClient({ pulls: { get, createReviewComment } });

    await expect(
      client.createPRReviewComment("acme/repo", 5, "nit", "src/a.ts", 10),
    ).rejects.toThrow(/GitHub createPRReviewComment failed/);
  });

  it("creates a file-level comment directly when no line is given", async () => {
    const get = vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } });
    const createReviewComment = vi.fn().mockResolvedValue({ data: { id: 2000 } });
    const { client } = buildClient({ pulls: { get, createReviewComment } });

    const id = await client.createPRReviewComment("acme/repo", 5, "general note", "src/a.ts");

    expect(id).toBe(2000);
    expect(createReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      pull_number: 5,
      body: "general note",
      path: "src/a.ts",
      subject_type: "file",
      commit_id: "sha1",
    });
  });

  it("returns 0 and logs a warning instead of throwing when the outer call 422s", async () => {
    const get = vi.fn().mockRejectedValue(httpError(422));
    const { client, logger } = buildClient({ pulls: { get } });

    const id = await client.createPRReviewComment("acme/repo", 5, "note", "src/a.ts");

    expect(id).toBe(0);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("wraps a non-422 outer error", async () => {
    const get = vi.fn().mockRejectedValue(new Error("server error"));
    const { client } = buildClient({ pulls: { get } });

    await expect(
      client.createPRReviewComment("acme/repo", 5, "note", "src/a.ts"),
    ).rejects.toThrow(/GitHub createPRReviewComment failed/);
  });
});

describe("RealGitHubClient.replyToReviewComment", () => {
  it("posts a reply", async () => {
    const createReplyForReviewComment = vi.fn().mockResolvedValue({});
    const { client, logger } = buildClient({ pulls: { createReplyForReviewComment } });

    await client.replyToReviewComment("acme/repo", 5, 999, "thanks");

    expect(createReplyForReviewComment).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      pull_number: 5,
      comment_id: 999,
      body: "thanks",
    });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("logs a warning and does not throw when the reply fails", async () => {
    const createReplyForReviewComment = vi.fn().mockRejectedValue(new Error("comment deleted"));
    const { client, logger } = buildClient({ pulls: { createReplyForReviewComment } });

    await expect(client.replyToReviewComment("acme/repo", 5, 999, "thanks")).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "comment deleted" }),
      "Failed to reply to PR review comment, skipping",
    );
  });

  it("logs a warning with a stringified error for a non-Error rejection", async () => {
    const createReplyForReviewComment = vi.fn().mockRejectedValue("plain string failure");
    const { client, logger } = buildClient({ pulls: { createReplyForReviewComment } });

    await client.replyToReviewComment("acme/repo", 5, 999, "thanks");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "plain string failure" }),
      "Failed to reply to PR review comment, skipping",
    );
  });
});

describe("RealGitHubClient.submitPRReview", () => {
  it("submits a review with the given event", async () => {
    const createReview = vi.fn().mockResolvedValue({});
    const { client, logger } = buildClient({ pulls: { createReview } });

    await client.submitPRReview("acme/repo", 5, "LGTM", "APPROVE");

    expect(createReview).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      pull_number: 5,
      body: "LGTM",
      event: "APPROVE",
    });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("falls back to COMMENT when REQUEST_CHANGES fails because it is the author's own PR", async () => {
    const createReview = vi
      .fn()
      .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
      .mockResolvedValueOnce({});
    const { client, logger } = buildClient({ pulls: { createReview } });

    await client.submitPRReview("acme/repo", 5, "Needs fixes", "REQUEST_CHANGES");

    expect(createReview).toHaveBeenCalledTimes(2);
    expect(createReview).toHaveBeenLastCalledWith({
      owner: "acme",
      repo: "repo",
      pull_number: 5,
      body: "Needs fixes",
      event: "COMMENT",
    });
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ originalEvent: "REQUEST_CHANGES" }),
      "Cannot request changes on own PR, falling back to COMMENT",
    );
  });

  it("does not fall back for a COMMENT event even if it fails with an own-PR-like message", async () => {
    const createReview = vi
      .fn()
      .mockRejectedValue(new Error("can not request changes on own pull request"));
    const { client } = buildClient({ pulls: { createReview } });

    await expect(client.submitPRReview("acme/repo", 5, "hi", "COMMENT")).rejects.toThrow(
      /GitHub submitPRReview failed/,
    );
  });

  it("wraps an unrelated error without falling back", async () => {
    const createReview = vi.fn().mockRejectedValue(new Error("server exploded"));
    const { client } = buildClient({ pulls: { createReview } });

    await expect(
      client.submitPRReview("acme/repo", 5, "Needs fixes", "REQUEST_CHANGES"),
    ).rejects.toThrow(/GitHub submitPRReview failed.*server exploded/);
  });

  it("wraps a non-Error rejection by stringifying it", async () => {
    const createReview = vi.fn().mockRejectedValue("plain-string-failure");
    const { client } = buildClient({ pulls: { createReview } });

    await expect(client.submitPRReview("acme/repo", 5, "hi", "COMMENT")).rejects.toThrow(
      /GitHub submitPRReview failed.*plain-string-failure/,
    );
  });
});
