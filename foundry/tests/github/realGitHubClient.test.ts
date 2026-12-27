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
    it("throws a direct error (not wrapped) for a repo with no slash", async () => {
      await expect(client.verifyRepoAccess("not-a-repo")).rejects.toThrow(
        'Invalid repo format "not-a-repo", expected "owner/repo"',
      );
      expect(octokit.repos.get).not.toHaveBeenCalled();
    });

    it("throws for a repo missing the name after the slash", async () => {
      await expect(client.getDefaultBranch("owner/")).rejects.toThrow(/Invalid repo format/);
    });
  });

  describe("verifyRepoAccess", () => {
    it("resolves and logs debug on success", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });

      await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
      expect(octokit.repos.get).toHaveBeenCalledWith({ owner: "acme", repo: "repo" });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("wraps the underlying error with guidance on failure", async () => {
      octokit.repos.get.mockRejectedValue(new Error("Not Found"));

      await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
        /cannot access repo "acme\/repo".*Not Found/,
      );
    });

    it("stringifies a non-Error rejection", async () => {
      octokit.repos.get.mockRejectedValue("boom");

      await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(/Original: boom/);
    });
  });

  describe("getDefaultBranch", () => {
    it("returns the repo's default branch", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });

      await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("develop");
    });

    it("throws a wrapped error on failure", async () => {
      octokit.repos.get.mockRejectedValue(new Error("rate limited"));

      await expect(client.getDefaultBranch("acme/repo")).rejects.toThrow(
        /GitHub getDefaultBranch failed for "acme\/repo".*rate limited/,
      );
    });

    it("stringifies a non-Error rejection when wrapping the error", async () => {
      octokit.repos.get.mockRejectedValue("boom");

      await expect(client.getDefaultBranch("acme/repo")).rejects.toThrow(/: boom$/);
    });
  });

  describe("createBranch", () => {
    it("creates a branch from the default branch's HEAD sha", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
      octokit.git.createRef.mockResolvedValue({});

      await client.createBranch("acme/repo", "feature/x");

      expect(octokit.git.getRef).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        ref: "heads/main",
      });
      expect(octokit.git.createRef).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        ref: "refs/heads/feature/x",
        sha: "abc123",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("swallows a 422 (branch already exists) and logs info instead of throwing", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
      octokit.git.createRef.mockRejectedValue(Object.assign(new Error("Reference already exists"), {
        status: 422,
      }));

      await expect(client.createBranch("acme/repo", "feature/x")).resolves.toBeUndefined();
      expect(logger.info).toHaveBeenCalledWith(
        { repo: "acme/repo", branchName: "feature/x" },
        "Branch already exists on GitHub, continuing",
      );
    });

    it("wraps non-422 errors with branch context", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockRejectedValue(new Error("ref not found"));

      await expect(client.createBranch("acme/repo", "feature/x")).rejects.toThrow(
        /GitHub createBranch failed for "acme\/repo" \{"branchName":"feature\/x"\}.*ref not found/,
      );
    });
  });

  describe("createDraftPR", () => {
    it("returns the new PR number on success", async () => {
      octokit.pulls.create.mockResolvedValue({ data: { number: 42 } });

      const prNumber = await client.createDraftPR("acme/repo", "head", "main", "title", "body");

      expect(prNumber).toBe(42);
      expect(octokit.pulls.create).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        head: "head",
        base: "main",
        title: "title",
        body: "body",
        draft: true,
      });
    });

    it("throws a wrapped error for a 422 field-validation failure (invalid code)", async () => {
      octokit.pulls.create.mockRejectedValue(
        Object.assign(new Error('{"code":"invalid","field":"base"}'), { status: 422 }),
      );

      await expect(client.createDraftPR("acme/repo", "head", "main", "t", "b")).rejects.toThrow(
        /GitHub createDraftPR failed/,
      );
      expect(logger.error).toHaveBeenCalled();
    });

    it("throws a wrapped error for a 422 field-validation failure (missing_field code)", async () => {
      octokit.pulls.create.mockRejectedValue(
        Object.assign(new Error('{"code":"missing_field"}'), { status: 422 }),
      );

      await expect(client.createDraftPR("acme/repo", "head", "main", "t", "b")).rejects.toThrow(
        /GitHub createDraftPR failed/,
      );
    });

    it("returns the existing open PR number when a 422 indicates a duplicate PR", async () => {
      octokit.pulls.create.mockRejectedValue(
        Object.assign(new Error("A pull request already exists for acme:head"), { status: 422 }),
      );
      octokit.pulls.list.mockResolvedValue({ data: [{ number: 77 }] });

      const prNumber = await client.createDraftPR("acme/repo", "head", "main", "t", "b");

      expect(prNumber).toBe(77);
      expect(octokit.pulls.list).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        head: "acme:head",
        base: "main",
        state: "open",
      });
    });

    it("throws a wrapped error when a 422 duplicate-PR lookup finds no existing PR", async () => {
      octokit.pulls.create.mockRejectedValue(
        Object.assign(new Error("A pull request already exists for acme:head"), { status: 422 }),
      );
      octokit.pulls.list.mockResolvedValue({ data: [] });

      await expect(client.createDraftPR("acme/repo", "head", "main", "t", "b")).rejects.toThrow(
        /GitHub createDraftPR failed/,
      );
    });

    it("throws a wrapped error for a non-422 failure", async () => {
      octokit.pulls.create.mockRejectedValue(new Error("network error"));

      await expect(client.createDraftPR("acme/repo", "head", "main", "t", "b")).rejects.toThrow(
        /GitHub createDraftPR failed.*network error/,
      );
    });

    it("stringifies a non-Error 422 rejection when checking for field-validation codes", async () => {
      octokit.pulls.create.mockRejectedValue({ status: 422, toString: () => '"code":"invalid"' });

      await expect(client.createDraftPR("acme/repo", "head", "main", "t", "b")).rejects.toThrow(
        /GitHub createDraftPR failed/,
      );
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe("commentOnPR", () => {
    it("posts a comment on success", async () => {
      octokit.issues.createComment.mockResolvedValue({});

      await client.commentOnPR("acme/repo", 5, "nice work");

      expect(octokit.issues.createComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        issue_number: 5,
        body: "nice work",
      });
    });

    it("throws a wrapped error on failure", async () => {
      octokit.issues.createComment.mockRejectedValue(new Error("forbidden"));

      await expect(client.commentOnPR("acme/repo", 5, "x")).rejects.toThrow(
        /GitHub commentOnPR failed for "acme\/repo" \{"prNumber":5\}.*forbidden/,
      );
    });
  });

  describe("getPRDiff", () => {
    it("returns the diff text on success", async () => {
      octokit.pulls.get.mockResolvedValue({ data: "diff --git a/x b/x" });

      await expect(client.getPRDiff("acme/repo", 5)).resolves.toBe("diff --git a/x b/x");
      expect(octokit.pulls.get).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 5,
        mediaType: { format: "diff" },
      });
    });

    it("throws a wrapped error on failure", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("not found"));

      await expect(client.getPRDiff("acme/repo", 5)).rejects.toThrow(/GitHub getPRDiff failed/);
    });
  });

  describe("markPRReady", () => {
    it("does nothing when the PR is already not a draft", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: false, node_id: "node-1" } });

      await client.markPRReady("acme/repo", 5);

      expect(octokit.graphql).not.toHaveBeenCalled();
    });

    it("marks a draft PR ready via the GraphQL mutation", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
      octokit.graphql.mockResolvedValue({});

      await client.markPRReady("acme/repo", 5);

      expect(octokit.graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
        prId: "node-1",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("throws a wrapped error when fetching the PR fails", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("not found"));

      await expect(client.markPRReady("acme/repo", 5)).rejects.toThrow(/GitHub markPRReady failed/);
    });

    it("throws a wrapped error when the GraphQL mutation fails", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
      octokit.graphql.mockRejectedValue(new Error("graphql boom"));

      await expect(client.markPRReady("acme/repo", 5)).rejects.toThrow(
        /GitHub markPRReady failed.*graphql boom/,
      );
    });
  });

  describe("listPRComments", () => {
    it("maps comments, defaulting missing author/body", async () => {
      octokit.issues.listComments.mockResolvedValue({
        data: [
          { id: 1, user: { login: "alice" }, body: "hello", created_at: "2024-01-01T00:00:00Z" },
          { id: 2, user: null, body: null, created_at: "2024-01-02T00:00:00Z" },
        ],
      });

      const comments = await client.listPRComments("acme/repo", 5);

      expect(comments).toEqual([
        { id: "1", author: "alice", body: "hello", createdAt: "2024-01-01T00:00:00Z" },
        { id: "2", author: "unknown", body: "", createdAt: "2024-01-02T00:00:00Z" },
      ]);
    });

    it("throws a wrapped error on failure", async () => {
      octokit.issues.listComments.mockRejectedValue(new Error("boom"));

      await expect(client.listPRComments("acme/repo", 5)).rejects.toThrow(
        /GitHub listPRComments failed/,
      );
    });
  });

  describe("createPRReviewComment", () => {
    it("creates a line-level comment when line is provided", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 900 } });

      const id = await client.createPRReviewComment("acme/repo", 5, "nit", "src/a.ts", 10);

      expect(id).toBe(900);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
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

    it("creates a file-level comment when no line is provided", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 901 } });

      const id = await client.createPRReviewComment("acme/repo", 5, "nit", "src/a.ts");

      expect(id).toBe(901);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 5,
        body: "nit",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
    });

    it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment
        .mockRejectedValueOnce(Object.assign(new Error("line not in diff"), { status: 422 }))
        .mockResolvedValueOnce({ data: { id: 902 } });

      const id = await client.createPRReviewComment("acme/repo", 5, "nit", "src/a.ts", 10);

      expect(id).toBe(902);
      expect(octokit.pulls.createReviewComment).toHaveBeenLastCalledWith({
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

    it("propagates a non-422 line-level error and wraps it", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockRejectedValue(new Error("server error"));

      await expect(
        client.createPRReviewComment("acme/repo", 5, "nit", "src/a.ts", 10),
      ).rejects.toThrow(/GitHub createPRReviewComment failed.*server error/);
    });

    it("returns 0 and logs a warning on an overall 422 failure (e.g. file not in diff)", async () => {
      octokit.pulls.get.mockRejectedValue(Object.assign(new Error("file missing"), { status: 422 }));

      const id = await client.createPRReviewComment("acme/repo", 5, "nit", "src/missing.ts");

      expect(id).toBe(0);
      expect(logger.warn).toHaveBeenCalled();
    });

    it("throws a wrapped error on a non-422 overall failure", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("boom"));

      await expect(
        client.createPRReviewComment("acme/repo", 5, "nit", "src/a.ts"),
      ).rejects.toThrow(/GitHub createPRReviewComment failed.*boom/);
    });
  });

  describe("replyToReviewComment", () => {
    it("replies to a comment on success", async () => {
      octokit.pulls.createReplyForReviewComment.mockResolvedValue({});

      await client.replyToReviewComment("acme/repo", 5, 900, "thanks");

      expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 5,
        comment_id: 900,
        body: "thanks",
      });
    });

    it("swallows failures and logs a warning instead of throwing", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue(new Error("comment deleted"));

      await expect(
        client.replyToReviewComment("acme/repo", 5, 900, "thanks"),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
    });

    it("stringifies a non-Error rejection when logging the warning", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue("comment deleted");

      await expect(
        client.replyToReviewComment("acme/repo", 5, 900, "thanks"),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ error: "comment deleted" }),
        expect.any(String),
      );
    });
  });

  describe("submitPRReview", () => {
    it("submits a review on success", async () => {
      octokit.pulls.createReview.mockResolvedValue({});

      await client.submitPRReview("acme/repo", 5, "lgtm", "APPROVE");

      expect(octokit.pulls.createReview).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 5,
        body: "lgtm",
        event: "APPROVE",
      });
    });

    it("falls back to a COMMENT review when requesting changes on one's own PR", async () => {
      octokit.pulls.createReview
        .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
        .mockResolvedValueOnce({});

      await expect(
        client.submitPRReview("acme/repo", 5, "feedback", "REQUEST_CHANGES"),
      ).resolves.toBeUndefined();

      expect(octokit.pulls.createReview).toHaveBeenNthCalledWith(2, {
        owner: "acme",
        repo: "repo",
        pull_number: 5,
        body: "feedback",
        event: "COMMENT",
      });
    });

    it("throws a wrapped error for a COMMENT event failure (no fallback)", async () => {
      octokit.pulls.createReview.mockRejectedValue(
        new Error("Can not request changes on your own pull request"),
      );

      await expect(
        client.submitPRReview("acme/repo", 5, "feedback", "COMMENT"),
      ).rejects.toThrow(/GitHub submitPRReview failed/);
      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(1);
    });

    it("throws a wrapped error when the failure message does not match the own-PR pattern", async () => {
      octokit.pulls.createReview.mockRejectedValue(new Error("service unavailable"));

      await expect(
        client.submitPRReview("acme/repo", 5, "feedback", "REQUEST_CHANGES"),
      ).rejects.toThrow(/GitHub submitPRReview failed.*service unavailable/);
      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(1);
    });

    it("stringifies a non-Error rejection when checking the own-PR fallback pattern", async () => {
      octokit.pulls.createReview.mockRejectedValue({ toString: () => "service unavailable" });

      await expect(
        client.submitPRReview("acme/repo", 5, "feedback", "REQUEST_CHANGES"),
      ).rejects.toThrow(/GitHub submitPRReview failed.*service unavailable/);
    });
  });
});
