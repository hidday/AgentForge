import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("@octokit/rest", () => ({ Octokit: vi.fn() }));

import { Octokit } from "@octokit/rest";
import { RealGitHubClient } from "../../src/github/realGitHubClient.js";
import type { Logger } from "../../src/utils/logger.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeFakeOctokit() {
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

type FakeOctokit = ReturnType<typeof makeFakeOctokit>;

let fakeOctokit: FakeOctokit;
let logger: ReturnType<typeof makeLogger>;
let client: RealGitHubClient;

beforeEach(() => {
  fakeOctokit = makeFakeOctokit();
  logger = makeLogger();
  (Octokit as unknown as Mock).mockImplementation(() => fakeOctokit);
  client = new RealGitHubClient("token-123", logger as unknown as Logger);
});

describe("RealGitHubClient - repo parsing", () => {
  it("rejects when the repo string is not in owner/repo format", async () => {
    await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
      'Invalid repo format "not-a-valid-repo", expected "owner/repo"',
    );
  });
});

describe("RealGitHubClient.verifyRepoAccess", () => {
  it("resolves and logs on success", async () => {
    fakeOctokit.repos.get.mockResolvedValue({ data: {} });
    await expect(client.verifyRepoAccess("owner/repo")).resolves.toBeUndefined();
    expect(fakeOctokit.repos.get).toHaveBeenCalledWith({ owner: "owner", repo: "repo" });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("wraps the error with guidance when access fails", async () => {
    fakeOctokit.repos.get.mockRejectedValue(new Error("boom"));
    await expect(client.verifyRepoAccess("owner/repo")).rejects.toThrow(
      /cannot access repo "owner\/repo".*Original: boom/s,
    );
  });

  it("stringifies a non-Error rejection value in the wrapped message", async () => {
    fakeOctokit.repos.get.mockRejectedValue("rejected as a plain string");
    await expect(client.verifyRepoAccess("owner/repo")).rejects.toThrow(
      /Original: rejected as a plain string/,
    );
  });
});

describe("RealGitHubClient.getDefaultBranch", () => {
  it("returns the repo's default branch", async () => {
    fakeOctokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });
    await expect(client.getDefaultBranch("owner/repo")).resolves.toBe("develop");
  });

  it("wraps errors with the operation name", async () => {
    fakeOctokit.repos.get.mockRejectedValue(new Error("rate limited"));
    await expect(client.getDefaultBranch("owner/repo")).rejects.toThrow(
      'GitHub getDefaultBranch failed for "owner/repo": rate limited',
    );
  });
});

describe("RealGitHubClient.createBranch", () => {
  it("creates a branch off the default branch's sha", async () => {
    fakeOctokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    fakeOctokit.git.getRef.mockResolvedValue({ data: { object: { sha: "sha-abc" } } });
    fakeOctokit.git.createRef.mockResolvedValue({});

    await client.createBranch("owner/repo", "feature/x");

    expect(fakeOctokit.git.getRef).toHaveBeenCalledWith({
      owner: "owner",
      repo: "repo",
      ref: "heads/main",
    });
    expect(fakeOctokit.git.createRef).toHaveBeenCalledWith({
      owner: "owner",
      repo: "repo",
      ref: "refs/heads/feature/x",
      sha: "sha-abc",
    });
  });

  it("swallows a 422 (branch already exists) without throwing", async () => {
    fakeOctokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
    fakeOctokit.git.getRef.mockResolvedValue({ data: { object: { sha: "sha-abc" } } });
    fakeOctokit.git.createRef.mockRejectedValue({ status: 422 });

    await expect(client.createBranch("owner/repo", "feature/x")).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalled();
  });

  it("wraps non-422 errors", async () => {
    fakeOctokit.repos.get.mockRejectedValue(new Error("network down"));
    await expect(client.createBranch("owner/repo", "feature/x")).rejects.toThrow(
      'GitHub createBranch failed for "owner/repo"',
    );
  });

  it("stringifies a non-Error rejection in the wrapped message", async () => {
    fakeOctokit.repos.get.mockRejectedValue({ some: "object" });
    await expect(client.createBranch("owner/repo", "feature/x")).rejects.toThrow(
      /GitHub createBranch failed for "owner\/repo".*\[object Object\]/,
    );
  });
});

describe("RealGitHubClient.createDraftPR", () => {
  it("returns the new PR number on success", async () => {
    fakeOctokit.pulls.create.mockResolvedValue({ data: { number: 55 } });
    const result = await client.createDraftPR("owner/repo", "head", "main", "Title", "Body");
    expect(result).toBe(55);
    expect(fakeOctokit.pulls.create).toHaveBeenCalledWith(
      expect.objectContaining({ head: "head", base: "main", draft: true }),
    );
  });

  it("throws a wrapped error on a 422 field-validation failure", async () => {
    fakeOctokit.pulls.create.mockRejectedValue(
      Object.assign(new Error('{"code":"invalid","field":"base"}'), { status: 422 }),
    );
    await expect(
      client.createDraftPR("owner/repo", "head", "bad-base", "Title", "Body"),
    ).rejects.toThrow('GitHub createDraftPR failed for "owner/repo"');
    expect(logger.error).toHaveBeenCalled();
  });

  it("treats a non-Error 422 rejection as a non-field-validation failure and looks up the PR", async () => {
    fakeOctokit.pulls.create.mockRejectedValue({ status: 422 });
    fakeOctokit.pulls.list.mockResolvedValue({ data: [{ number: 88 }] });

    const result = await client.createDraftPR("owner/repo", "head", "main", "Title", "Body");
    expect(result).toBe(88);
  });

  it("looks up and returns an existing open PR on a non-field-validation 422", async () => {
    fakeOctokit.pulls.create.mockRejectedValue(
      Object.assign(new Error("A pull request already exists for owner:head"), { status: 422 }),
    );
    fakeOctokit.pulls.list.mockResolvedValue({ data: [{ number: 77 }] });

    const result = await client.createDraftPR("owner/repo", "head", "main", "Title", "Body");
    expect(result).toBe(77);
    expect(fakeOctokit.pulls.list).toHaveBeenCalledWith(
      expect.objectContaining({ head: "owner:head", base: "main", state: "open" }),
    );
  });

  it("throws a wrapped error on a 422 with a missing_field validation code", async () => {
    fakeOctokit.pulls.create.mockRejectedValue(
      Object.assign(new Error('{"code":"missing_field","field":"title"}'), { status: 422 }),
    );
    await expect(
      client.createDraftPR("owner/repo", "head", "main", "", "Body"),
    ).rejects.toThrow('GitHub createDraftPR failed for "owner/repo"');
    expect(logger.error).toHaveBeenCalled();
  });

  it("throws when the 422 was 'already exists' but no open PR is found", async () => {
    fakeOctokit.pulls.create.mockRejectedValue(
      Object.assign(new Error("A pull request already exists for owner:head"), { status: 422 }),
    );
    fakeOctokit.pulls.list.mockResolvedValue({ data: [] });

    await expect(
      client.createDraftPR("owner/repo", "head", "main", "Title", "Body"),
    ).rejects.toThrow('GitHub createDraftPR failed for "owner/repo"');
  });
});

describe("RealGitHubClient.commentOnPR", () => {
  it("posts a comment", async () => {
    fakeOctokit.issues.createComment.mockResolvedValue({});
    await client.commentOnPR("owner/repo", 5, "hello");
    expect(fakeOctokit.issues.createComment).toHaveBeenCalledWith({
      owner: "owner",
      repo: "repo",
      issue_number: 5,
      body: "hello",
    });
  });

  it("wraps errors", async () => {
    fakeOctokit.issues.createComment.mockRejectedValue(new Error("forbidden"));
    await expect(client.commentOnPR("owner/repo", 5, "hello")).rejects.toThrow(
      'GitHub commentOnPR failed for "owner/repo"',
    );
  });
});

describe("RealGitHubClient.getPRDiff", () => {
  it("returns the raw diff text", async () => {
    fakeOctokit.pulls.get.mockResolvedValue({ data: "diff --git a b" });
    await expect(client.getPRDiff("owner/repo", 5)).resolves.toBe("diff --git a b");
  });

  it("wraps errors", async () => {
    fakeOctokit.pulls.get.mockRejectedValue(new Error("not found"));
    await expect(client.getPRDiff("owner/repo", 5)).rejects.toThrow(
      'GitHub getPRDiff failed for "owner/repo"',
    );
  });
});

describe("RealGitHubClient.markPRReady", () => {
  it("does nothing when the PR is already not a draft", async () => {
    fakeOctokit.pulls.get.mockResolvedValue({ data: { draft: false } });
    await client.markPRReady("owner/repo", 5);
    expect(fakeOctokit.graphql).not.toHaveBeenCalled();
  });

  it("marks a draft PR ready via the graphql mutation", async () => {
    fakeOctokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "PR_node" } });
    fakeOctokit.graphql.mockResolvedValue({});
    await client.markPRReady("owner/repo", 5);
    expect(fakeOctokit.graphql).toHaveBeenCalledWith(expect.any(String), { prId: "PR_node" });
  });

  it("wraps errors", async () => {
    fakeOctokit.pulls.get.mockRejectedValue(new Error("gone"));
    await expect(client.markPRReady("owner/repo", 5)).rejects.toThrow(
      'GitHub markPRReady failed for "owner/repo"',
    );
  });
});

describe("RealGitHubClient.listPRComments", () => {
  it("maps octokit comments to the PRComment shape, defaulting missing fields", async () => {
    fakeOctokit.issues.listComments.mockResolvedValue({
      data: [
        { id: 1, user: { login: "alice" }, body: "nice", created_at: "2024-01-01" },
        { id: 2, user: null, body: null, created_at: "2024-01-02" },
      ],
    });

    const comments = await client.listPRComments("owner/repo", 5);
    expect(comments).toEqual([
      { id: "1", author: "alice", body: "nice", createdAt: "2024-01-01" },
      { id: "2", author: "unknown", body: "", createdAt: "2024-01-02" },
    ]);
  });

  it("wraps errors", async () => {
    fakeOctokit.issues.listComments.mockRejectedValue(new Error("rate limited"));
    await expect(client.listPRComments("owner/repo", 5)).rejects.toThrow(
      'GitHub listPRComments failed for "owner/repo"',
    );
  });
});

describe("RealGitHubClient.createPRReviewComment", () => {
  it("creates a file-level comment when no line is given", async () => {
    fakeOctokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    fakeOctokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 900 } });

    const id = await client.createPRReviewComment("owner/repo", 5, "nit", "src/a.ts");
    expect(id).toBe(900);
    expect(fakeOctokit.pulls.createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ subject_type: "file", path: "src/a.ts", commit_id: "sha1" }),
    );
  });

  it("creates a line-level comment when a line is given", async () => {
    fakeOctokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    fakeOctokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 901 } });

    const id = await client.createPRReviewComment("owner/repo", 5, "nit", "src/a.ts", 10);
    expect(id).toBe(901);
    expect(fakeOctokit.pulls.createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ line: 10, side: "RIGHT", commit_id: "sha1" }),
    );
  });

  it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
    fakeOctokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    fakeOctokit.pulls.createReviewComment
      .mockRejectedValueOnce({ status: 422 })
      .mockResolvedValueOnce({ data: { id: 902 } });

    const id = await client.createPRReviewComment("owner/repo", 5, "nit", "src/a.ts", 10);
    expect(id).toBe(902);
    expect(fakeOctokit.pulls.createReviewComment).toHaveBeenCalledTimes(2);
    expect(fakeOctokit.pulls.createReviewComment).toHaveBeenLastCalledWith(
      expect.objectContaining({ subject_type: "file", body: expect.stringContaining("line 10") }),
    );
    expect(logger.warn).toHaveBeenCalled();
  });

  it("rethrows a non-422 line-comment failure and wraps it", async () => {
    fakeOctokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
    fakeOctokit.pulls.createReviewComment.mockRejectedValueOnce(new Error("server error"));

    await expect(
      client.createPRReviewComment("owner/repo", 5, "nit", "src/a.ts", 10),
    ).rejects.toThrow('GitHub createPRReviewComment failed for "owner/repo"');
  });

  it("returns 0 and logs a warning when pulls.get itself 422s", async () => {
    fakeOctokit.pulls.get.mockRejectedValue({ status: 422 });

    const id = await client.createPRReviewComment("owner/repo", 5, "nit", "src/a.ts", 10);
    expect(id).toBe(0);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("wraps a non-422 failure from pulls.get", async () => {
    fakeOctokit.pulls.get.mockRejectedValue(new Error("down"));
    await expect(
      client.createPRReviewComment("owner/repo", 5, "nit", "src/a.ts"),
    ).rejects.toThrow('GitHub createPRReviewComment failed for "owner/repo"');
  });
});

describe("RealGitHubClient.replyToReviewComment", () => {
  it("replies to a review comment", async () => {
    fakeOctokit.pulls.createReplyForReviewComment.mockResolvedValue({});
    await client.replyToReviewComment("owner/repo", 5, 1000, "thanks");
    expect(fakeOctokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith({
      owner: "owner",
      repo: "repo",
      pull_number: 5,
      comment_id: 1000,
      body: "thanks",
    });
  });

  it("never rejects: logs a warning and swallows failures", async () => {
    fakeOctokit.pulls.createReplyForReviewComment.mockRejectedValue(new Error("comment deleted"));
    await expect(
      client.replyToReviewComment("owner/repo", 5, 1000, "thanks"),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("stringifies a non-Error rejection in the warning log", async () => {
    fakeOctokit.pulls.createReplyForReviewComment.mockRejectedValue("deleted");
    await expect(
      client.replyToReviewComment("owner/repo", 5, 1000, "thanks"),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "deleted" }),
      expect.any(String),
    );
  });
});

describe("RealGitHubClient.submitPRReview", () => {
  it("submits a review with the given event", async () => {
    fakeOctokit.pulls.createReview.mockResolvedValue({});
    await client.submitPRReview("owner/repo", 5, "lgtm", "APPROVE");
    expect(fakeOctokit.pulls.createReview).toHaveBeenCalledWith(
      expect.objectContaining({ body: "lgtm", event: "APPROVE" }),
    );
  });

  it("falls back to COMMENT when requesting changes on its own PR", async () => {
    fakeOctokit.pulls.createReview
      .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
      .mockResolvedValueOnce({});

    await client.submitPRReview("owner/repo", 5, "please fix", "REQUEST_CHANGES");

    expect(fakeOctokit.pulls.createReview).toHaveBeenCalledTimes(2);
    expect(fakeOctokit.pulls.createReview).toHaveBeenLastCalledWith(
      expect.objectContaining({ event: "COMMENT" }),
    );
  });

  it("does not fall back and throws when event is already COMMENT", async () => {
    fakeOctokit.pulls.createReview.mockRejectedValue(
      new Error("Can not request changes on your own pull request"),
    );

    await expect(
      client.submitPRReview("owner/repo", 5, "please fix", "COMMENT"),
    ).rejects.toThrow('GitHub submitPRReview failed for "owner/repo"');
    expect(fakeOctokit.pulls.createReview).toHaveBeenCalledTimes(1);
  });

  it("wraps unrelated errors without falling back", async () => {
    fakeOctokit.pulls.createReview.mockRejectedValue(new Error("service unavailable"));
    await expect(
      client.submitPRReview("owner/repo", 5, "lgtm", "APPROVE"),
    ).rejects.toThrow('GitHub submitPRReview failed for "owner/repo"');
  });

  it("stringifies a non-Error rejection in the wrapped message", async () => {
    fakeOctokit.pulls.createReview.mockRejectedValue(42);
    await expect(
      client.submitPRReview("owner/repo", 5, "lgtm", "APPROVE"),
    ).rejects.toThrow('GitHub submitPRReview failed for "owner/repo"');
  });
});
