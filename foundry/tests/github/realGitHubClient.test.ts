import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealGitHubClient } from "../../src/github/realGitHubClient.js";

class FakeOctokitError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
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

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

function makeClient(): { client: RealGitHubClient; octokit: FakeOctokit; logger: ReturnType<typeof makeLogger> } {
  const logger = makeLogger();
  const client = new RealGitHubClient("test-token", logger as never);
  const octokit = makeFakeOctokit();
  (client as unknown as { octokit: FakeOctokit }).octokit = octokit;
  return { client, octokit, logger };
}

describe("RealGitHubClient", () => {
  let client: RealGitHubClient;
  let octokit: FakeOctokit;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    ({ client, octokit, logger } = makeClient());
  });

  describe("repo format validation", () => {
    it("rejects with an error when the repo string has no slash", async () => {
      await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
        'Invalid repo format "not-a-valid-repo", expected "owner/repo"',
      );
    });
  });

  describe("verifyRepoAccess", () => {
    it("resolves and logs debug on success", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });

      await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
      expect(octokit.repos.get).toHaveBeenCalledWith({ owner: "org", repo: "repo" });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("wraps the underlying error with repo-access guidance", async () => {
      octokit.repos.get.mockRejectedValue(new FakeOctokitError("Not Found", 404));

      await expect(client.verifyRepoAccess("org/repo")).rejects.toThrow(
        /cannot access repo "org\/repo".*GITHUB_TOKEN.*Not Found/s,
      );
    });

    it("stringifies a non-Error rejection value in the wrapped message", async () => {
      octokit.repos.get.mockRejectedValue("plain string failure");

      await expect(client.verifyRepoAccess("org/repo")).rejects.toThrow(
        /Original: plain string failure/,
      );
    });
  });

  describe("getDefaultBranch", () => {
    it("returns the default branch on success", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });
      await expect(client.getDefaultBranch("org/repo")).resolves.toBe("develop");
    });

    it("wraps errors with the operation name", async () => {
      octokit.repos.get.mockRejectedValue(new Error("boom"));
      await expect(client.getDefaultBranch("org/repo")).rejects.toThrow(
        'GitHub getDefaultBranch failed for "org/repo": boom',
      );
    });

    it("stringifies a non-Error rejection value via wrapError", async () => {
      octokit.repos.get.mockRejectedValue(404);
      await expect(client.getDefaultBranch("org/repo")).rejects.toThrow(
        'GitHub getDefaultBranch failed for "org/repo": 404',
      );
    });
  });

  describe("createBranch", () => {
    it("creates a branch from the repo's default branch ref", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "sha123" } } });
      octokit.git.createRef.mockResolvedValue({});

      await client.createBranch("org/repo", "ai/feature");

      expect(octokit.git.getRef).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        ref: "heads/main",
      });
      expect(octokit.git.createRef).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        ref: "refs/heads/ai/feature",
        sha: "sha123",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("treats a 422 (branch already exists) as success and logs info", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "sha123" } } });
      octokit.git.createRef.mockRejectedValue(new FakeOctokitError("already exists", 422));

      await expect(client.createBranch("org/repo", "ai/feature")).resolves.toBeUndefined();
      expect(logger.info).toHaveBeenCalledWith(
        { repo: "org/repo", branchName: "ai/feature" },
        "Branch already exists on GitHub, continuing",
      );
    });

    it("wraps non-422 errors", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockRejectedValue(new FakeOctokitError("rate limited", 403));

      await expect(client.createBranch("org/repo", "ai/feature")).rejects.toThrow(
        'GitHub createBranch failed for "org/repo"',
      );
    });
  });

  describe("createDraftPR", () => {
    it("creates a draft PR and returns its number", async () => {
      octokit.pulls.create.mockResolvedValue({ data: { number: 55 } });

      const prNumber = await client.createDraftPR("org/repo", "head", "main", "Title", "Body");

      expect(prNumber).toBe(55);
      expect(octokit.pulls.create).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        head: "head",
        base: "main",
        title: "Title",
        body: "Body",
        draft: true,
      });
    });

    it("throws a wrapped field-validation error for a 422 with an invalid field", async () => {
      octokit.pulls.create.mockRejectedValue(
        new FakeOctokitError('Validation Failed: {"code":"invalid","field":"base"}', 422),
      );

      await expect(
        client.createDraftPR("org/repo", "head", "bad-base", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "org/repo"');
      expect(logger.error).toHaveBeenCalled();
    });

    it("looks up and returns the existing open PR when a 422 indicates a duplicate head branch", async () => {
      octokit.pulls.create.mockRejectedValue(new FakeOctokitError("A pull request already exists", 422));
      octokit.pulls.list.mockResolvedValue({ data: [{ number: 77 }] });

      const prNumber = await client.createDraftPR("org/repo", "head", "main", "Title", "Body");

      expect(prNumber).toBe(77);
      expect(octokit.pulls.list).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        head: "org:head",
        base: "main",
        state: "open",
      });
    });

    it("throws when a 422 occurs but no existing open PR can be found", async () => {
      octokit.pulls.create.mockRejectedValue(new FakeOctokitError("A pull request already exists", 422));
      octokit.pulls.list.mockResolvedValue({ data: [] });

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "org/repo"');
    });

    it("wraps non-422 errors", async () => {
      octokit.pulls.create.mockRejectedValue(new Error("network down"));

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "org/repo"');
    });

    it("treats a non-Error 422 rejection as a duplicate-PR lookup (message is stringified)", async () => {
      octokit.pulls.create.mockRejectedValue({ status: 422 });
      octokit.pulls.list.mockResolvedValue({ data: [{ number: 88 }] });

      const prNumber = await client.createDraftPR("org/repo", "head", "main", "Title", "Body");

      expect(prNumber).toBe(88);
    });
  });

  describe("commentOnPR", () => {
    it("posts an issue comment on success", async () => {
      octokit.issues.createComment.mockResolvedValue({});

      await client.commentOnPR("org/repo", 10, "hello");

      expect(octokit.issues.createComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        issue_number: 10,
        body: "hello",
      });
    });

    it("wraps errors with the PR number as context", async () => {
      octokit.issues.createComment.mockRejectedValue(new Error("boom"));

      await expect(client.commentOnPR("org/repo", 10, "hello")).rejects.toThrow(
        'GitHub commentOnPR failed for "org/repo" {"prNumber":10}: boom',
      );
    });
  });

  describe("getPRDiff", () => {
    it("returns the raw diff text on success", async () => {
      octokit.pulls.get.mockResolvedValue({ data: "diff --git a/x b/x" });

      await expect(client.getPRDiff("org/repo", 10)).resolves.toBe("diff --git a/x b/x");
      expect(octokit.pulls.get).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 10,
        mediaType: { format: "diff" },
      });
    });

    it("wraps errors", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("boom"));
      await expect(client.getPRDiff("org/repo", 10)).rejects.toThrow('GitHub getPRDiff failed');
    });
  });

  describe("markPRReady", () => {
    it("marks a draft PR as ready via graphql", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
      octokit.graphql.mockResolvedValue({});

      await client.markPRReady("org/repo", 10);

      expect(octokit.graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
        prId: "node-1",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("does nothing when the PR is already not a draft", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: false, node_id: "node-1" } });

      await client.markPRReady("org/repo", 10);

      expect(octokit.graphql).not.toHaveBeenCalled();
    });

    it("wraps errors from the lookup", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("boom"));
      await expect(client.markPRReady("org/repo", 10)).rejects.toThrow('GitHub markPRReady failed');
    });
  });

  describe("listPRComments", () => {
    it("maps comments, defaulting missing author and body", async () => {
      octokit.issues.listComments.mockResolvedValue({
        data: [
          { id: 1, user: { login: "alice" }, body: "hi", created_at: "2024-01-01T00:00:00Z" },
          { id: 2, user: null, body: null, created_at: "2024-01-02T00:00:00Z" },
        ],
      });

      const comments = await client.listPRComments("org/repo", 10);

      expect(comments).toEqual([
        { id: "1", author: "alice", body: "hi", createdAt: "2024-01-01T00:00:00Z" },
        { id: "2", author: "unknown", body: "", createdAt: "2024-01-02T00:00:00Z" },
      ]);
    });

    it("wraps errors", async () => {
      octokit.issues.listComments.mockRejectedValue(new Error("boom"));
      await expect(client.listPRComments("org/repo", 10)).rejects.toThrow('GitHub listPRComments failed');
    });
  });

  describe("createPRReviewComment", () => {
    it("creates a line-level comment when line is provided", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 500 } });

      const id = await client.createPRReviewComment("org/repo", 10, "body", "src/a.ts", 5);

      expect(id).toBe(500);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 10,
        body: "body",
        path: "src/a.ts",
        line: 5,
        side: "RIGHT",
        commit_id: "sha1",
      });
    });

    it("creates a file-level comment when no line is provided", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 501 } });

      const id = await client.createPRReviewComment("org/repo", 10, "body", "src/a.ts");

      expect(id).toBe(501);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 10,
        body: "body",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
    });

    it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment
        .mockRejectedValueOnce(new FakeOctokitError("line not in diff", 422))
        .mockResolvedValueOnce({ data: { id: 502 } });

      const id = await client.createPRReviewComment("org/repo", 10, "body", "src/a.ts", 5);

      expect(id).toBe(502);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledTimes(2);
      expect(octokit.pulls.createReviewComment).toHaveBeenNthCalledWith(2, {
        owner: "org",
        repo: "repo",
        pull_number: 10,
        body: "*(line 5)* body",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
      expect(logger.warn).toHaveBeenCalled();
    });

    it("returns 0 and logs a warning when the file-level comment itself gets a 422", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockRejectedValue(new FakeOctokitError("file not in diff", 422));

      const id = await client.createPRReviewComment("org/repo", 10, "body", "src/a.ts");

      expect(id).toBe(0);
      expect(logger.warn).toHaveBeenCalled();
    });

    it("propagates a non-422 error from the line-specific attempt as a wrapped error", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockRejectedValue(new FakeOctokitError("server error", 500));

      await expect(
        client.createPRReviewComment("org/repo", 10, "body", "src/a.ts", 5),
      ).rejects.toThrow('GitHub createPRReviewComment failed');
    });

    it("wraps a lookup failure (pulls.get) as a non-422 error", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("lookup failed"));

      await expect(
        client.createPRReviewComment("org/repo", 10, "body", "src/a.ts", 5),
      ).rejects.toThrow('GitHub createPRReviewComment failed');
    });
  });

  describe("replyToReviewComment", () => {
    it("posts a reply on success", async () => {
      octokit.pulls.createReplyForReviewComment.mockResolvedValue({});

      await client.replyToReviewComment("org/repo", 10, 500, "thanks");

      expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 10,
        comment_id: 500,
        body: "thanks",
      });
    });

    it("swallows errors and logs a warning instead of throwing", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue(new Error("comment deleted"));

      await expect(client.replyToReviewComment("org/repo", 10, 500, "thanks")).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ repo: "org/repo", prNumber: 10, commentId: 500, error: "comment deleted" }),
        "Failed to reply to PR review comment, skipping",
      );
    });

    it("stringifies a non-Error rejection in the warn log", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue("deleted");

      await client.replyToReviewComment("org/repo", 10, 500, "thanks");

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ error: "deleted" }),
        "Failed to reply to PR review comment, skipping",
      );
    });
  });

  describe("submitPRReview", () => {
    it("submits a review on success", async () => {
      octokit.pulls.createReview.mockResolvedValue({});

      await client.submitPRReview("org/repo", 10, "LGTM", "APPROVE");

      expect(octokit.pulls.createReview).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 10,
        body: "LGTM",
        event: "APPROVE",
      });
    });

    it("falls back to COMMENT when GitHub refuses REQUEST_CHANGES on the author's own PR", async () => {
      octokit.pulls.createReview
        .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
        .mockResolvedValueOnce({});

      await client.submitPRReview("org/repo", 10, "Needs fixes", "REQUEST_CHANGES");

      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(2);
      expect(octokit.pulls.createReview).toHaveBeenNthCalledWith(2, {
        owner: "org",
        repo: "repo",
        pull_number: 10,
        body: "Needs fixes",
        event: "COMMENT",
      });
    });

    it("wraps the error when the own-PR fallback does not apply because event is already COMMENT", async () => {
      octokit.pulls.createReview.mockRejectedValue(
        new Error("Can not request changes on your own pull request"),
      );

      await expect(client.submitPRReview("org/repo", 10, "note", "COMMENT")).rejects.toThrow(
        'GitHub submitPRReview failed',
      );
    });

    it("wraps unrelated errors", async () => {
      octokit.pulls.createReview.mockRejectedValue(new Error("network down"));

      await expect(client.submitPRReview("org/repo", 10, "note", "APPROVE")).rejects.toThrow(
        'GitHub submitPRReview failed for "org/repo" {"prNumber":10,"event":"APPROVE"}: network down',
      );
    });

    it("wraps a non-Error rejection (stringified message does not match the own-PR pattern)", async () => {
      octokit.pulls.createReview.mockRejectedValue({ weird: "failure" });

      await expect(client.submitPRReview("org/repo", 10, "note", "REQUEST_CHANGES")).rejects.toThrow(
        'GitHub submitPRReview failed for "org/repo"',
      );
    });
  });
});
