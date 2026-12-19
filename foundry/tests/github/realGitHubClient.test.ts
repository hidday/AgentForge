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

function httpError(status: number, message = "GitHub error"): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("RealGitHubClient", () => {
  let client: RealGitHubClient;
  let octokit: {
    repos: Record<string, ReturnType<typeof vi.fn>>;
    git: Record<string, ReturnType<typeof vi.fn>>;
    pulls: Record<string, ReturnType<typeof vi.fn>>;
    issues: Record<string, ReturnType<typeof vi.fn>>;
    graphql: ReturnType<typeof vi.fn>;
  };
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    logger = makeLogger();
    client = new RealGitHubClient("test-token", logger as never);
    octokit = {
      repos: {},
      git: {},
      pulls: {},
      issues: {},
      graphql: vi.fn(),
    };
    (client as unknown as { octokit: typeof octokit }).octokit = octokit;
  });

  describe("splitRepo validation (via any method)", () => {
    it("rejects a repo string with no slash", async () => {
      await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
        'Invalid repo format "not-a-valid-repo", expected "owner/repo"',
      );
    });
  });

  describe("verifyRepoAccess", () => {
    it("resolves when the repo is accessible", async () => {
      octokit.repos.get = vi.fn().mockResolvedValue({ data: {} });

      await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
      expect(octokit.repos.get).toHaveBeenCalledWith({ owner: "org", repo: "repo" });
    });

    it("wraps the underlying error with a clear message", async () => {
      octokit.repos.get = vi.fn().mockRejectedValue(new Error("404 Not Found"));

      await expect(client.verifyRepoAccess("org/repo")).rejects.toThrow(
        'GitHub: cannot access repo "org/repo". Check that GITHUB_TOKEN has repository access permissions. Original: 404 Not Found',
      );
    });

    it("stringifies a non-Error rejection", async () => {
      octokit.repos.get = vi.fn().mockRejectedValue("boom");

      await expect(client.verifyRepoAccess("org/repo")).rejects.toThrow(/Original: boom/);
    });
  });

  describe("wrapError", () => {
    it("stringifies a non-Error value when wrapping a failure", async () => {
      octokit.repos.get = vi.fn().mockRejectedValue("not-an-error-object");

      await expect(client.getDefaultBranch("org/repo")).rejects.toThrow(
        'GitHub getDefaultBranch failed for "org/repo": not-an-error-object',
      );
    });
  });

  describe("getDefaultBranch", () => {
    it("returns the repo's default branch", async () => {
      octokit.repos.get = vi.fn().mockResolvedValue({ data: { default_branch: "main" } });

      await expect(client.getDefaultBranch("org/repo")).resolves.toBe("main");
    });

    it("wraps a failure with the operation name and repo", async () => {
      octokit.repos.get = vi.fn().mockRejectedValue(new Error("rate limited"));

      await expect(client.getDefaultBranch("org/repo")).rejects.toThrow(
        'GitHub getDefaultBranch failed for "org/repo": rate limited',
      );
    });
  });

  describe("createBranch", () => {
    it("creates a ref from the default branch's sha", async () => {
      octokit.repos.get = vi.fn().mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef = vi.fn().mockResolvedValue({ data: { object: { sha: "abc123" } } });
      octokit.git.createRef = vi.fn().mockResolvedValue({});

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
        sha: "abc123",
      });
    });

    it("treats a 422 (branch already exists) as success", async () => {
      octokit.repos.get = vi.fn().mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef = vi.fn().mockResolvedValue({ data: { object: { sha: "abc123" } } });
      octokit.git.createRef = vi.fn().mockRejectedValue(httpError(422));

      await expect(client.createBranch("org/repo", "ai/feature")).resolves.toBeUndefined();
      expect(logger.info).toHaveBeenCalledWith(
        { repo: "org/repo", branchName: "ai/feature" },
        "Branch already exists on GitHub, continuing",
      );
    });

    it("wraps other errors with branchName context", async () => {
      octokit.repos.get = vi.fn().mockRejectedValue(new Error("boom"));

      await expect(client.createBranch("org/repo", "ai/feature")).rejects.toThrow(
        /GitHub createBranch failed for "org\/repo" .*"branchName":"ai\/feature".*: boom/,
      );
    });
  });

  describe("createDraftPR", () => {
    it("creates a draft PR and returns its number", async () => {
      octokit.pulls.create = vi.fn().mockResolvedValue({ data: { number: 42 } });

      const prNumber = await client.createDraftPR("org/repo", "head", "main", "Title", "Body");

      expect(prNumber).toBe(42);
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

    it("throws a wrapped error on a 422 field validation failure (invalid code)", async () => {
      octokit.pulls.create = vi
        .fn()
        .mockRejectedValue(httpError(422, '{"code":"invalid","field":"base"}'));

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed for "org\/repo"/);
    });

    it("throws a wrapped error on a 422 field validation failure (missing_field code)", async () => {
      octokit.pulls.create = vi
        .fn()
        .mockRejectedValue(httpError(422, '{"code":"missing_field","field":"title"}'));

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed for "org\/repo"/);
    });

    it("looks up and returns an existing open PR on a non-field-validation 422", async () => {
      octokit.pulls.create = vi.fn().mockRejectedValue(httpError(422, "pull request already exists"));
      octokit.pulls.list = vi.fn().mockResolvedValue({ data: [{ number: 7 }] });

      const prNumber = await client.createDraftPR("org/repo", "head", "main", "Title", "Body");

      expect(prNumber).toBe(7);
      expect(octokit.pulls.list).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        head: "org:head",
        base: "main",
        state: "open",
      });
    });

    it("throws when a 422 is not field validation but no existing PR is found", async () => {
      octokit.pulls.create = vi.fn().mockRejectedValue(httpError(422, "pull request already exists"));
      octokit.pulls.list = vi.fn().mockResolvedValue({ data: [] });

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed for "org\/repo"/);
    });

    it("looks up an existing PR on a non-Error 422-shaped rejection", async () => {
      octokit.pulls.create = vi.fn().mockRejectedValue({ status: 422 });
      octokit.pulls.list = vi.fn().mockResolvedValue({ data: [{ number: 9 }] });

      const prNumber = await client.createDraftPR("org/repo", "head", "main", "Title", "Body");

      expect(prNumber).toBe(9);
    });

    it("throws a wrapped error for a non-422 failure", async () => {
      octokit.pulls.create = vi.fn().mockRejectedValue(new Error("server error"));

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "org/repo"');
    });
  });

  describe("commentOnPR", () => {
    it("posts a comment", async () => {
      octokit.issues.createComment = vi.fn().mockResolvedValue({});

      await client.commentOnPR("org/repo", 1, "hello");

      expect(octokit.issues.createComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        issue_number: 1,
        body: "hello",
      });
    });

    it("wraps a failure", async () => {
      octokit.issues.createComment = vi.fn().mockRejectedValue(new Error("boom"));

      await expect(client.commentOnPR("org/repo", 1, "hello")).rejects.toThrow(
        'GitHub commentOnPR failed for "org/repo"',
      );
    });
  });

  describe("getPRDiff", () => {
    it("returns the diff text", async () => {
      octokit.pulls.get = vi.fn().mockResolvedValue({ data: "diff --git a/x b/x" });

      await expect(client.getPRDiff("org/repo", 1)).resolves.toBe("diff --git a/x b/x");
    });

    it("wraps a failure", async () => {
      octokit.pulls.get = vi.fn().mockRejectedValue(new Error("boom"));

      await expect(client.getPRDiff("org/repo", 1)).rejects.toThrow(
        'GitHub getPRDiff failed for "org/repo"',
      );
    });
  });

  describe("markPRReady", () => {
    it("marks a draft PR as ready via the GraphQL mutation", async () => {
      octokit.pulls.get = vi.fn().mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
      octokit.graphql = vi.fn().mockResolvedValue({});

      await client.markPRReady("org/repo", 1);

      expect(octokit.graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
        prId: "node-1",
      });
    });

    it("is a no-op when the PR is already not a draft", async () => {
      octokit.pulls.get = vi.fn().mockResolvedValue({ data: { draft: false, node_id: "node-1" } });

      await client.markPRReady("org/repo", 1);

      expect(octokit.graphql).not.toHaveBeenCalled();
    });

    it("wraps a failure", async () => {
      octokit.pulls.get = vi.fn().mockRejectedValue(new Error("boom"));

      await expect(client.markPRReady("org/repo", 1)).rejects.toThrow(
        'GitHub markPRReady failed for "org/repo"',
      );
    });
  });

  describe("listPRComments", () => {
    it("maps comments, defaulting missing author/body", async () => {
      octokit.issues.listComments = vi.fn().mockResolvedValue({
        data: [
          { id: 1, user: { login: "alice" }, body: "hi", created_at: "2024-01-01" },
          { id: 2, user: null, body: null, created_at: "2024-01-02" },
        ],
      });

      const comments = await client.listPRComments("org/repo", 1);

      expect(comments).toEqual([
        { id: "1", author: "alice", body: "hi", createdAt: "2024-01-01" },
        { id: "2", author: "unknown", body: "", createdAt: "2024-01-02" },
      ]);
    });

    it("wraps a failure", async () => {
      octokit.issues.listComments = vi.fn().mockRejectedValue(new Error("boom"));

      await expect(client.listPRComments("org/repo", 1)).rejects.toThrow(
        'GitHub listPRComments failed for "org/repo"',
      );
    });
  });

  describe("createPRReviewComment", () => {
    it("creates a line-level comment when a line is given", async () => {
      octokit.pulls.get = vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment = vi.fn().mockResolvedValue({ data: { id: 555 } });

      const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts", 10);

      expect(id).toBe(555);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 1,
        body: "body",
        path: "src/a.ts",
        line: 10,
        side: "RIGHT",
        commit_id: "sha1",
      });
    });

    it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
      octokit.pulls.get = vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment = vi
        .fn()
        .mockRejectedValueOnce(httpError(422))
        .mockResolvedValueOnce({ data: { id: 556 } });

      const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts", 10);

      expect(id).toBe(556);
      expect(octokit.pulls.createReviewComment).toHaveBeenLastCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 1,
        body: "*(line 10)* body",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
    });

    it("rethrows a non-422 line-level error", async () => {
      octokit.pulls.get = vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment = vi.fn().mockRejectedValue(new Error("boom"));

      await expect(
        client.createPRReviewComment("org/repo", 1, "body", "src/a.ts", 10),
      ).rejects.toThrow('GitHub createPRReviewComment failed for "org/repo"');
    });

    it("creates a file-level comment when no line is given", async () => {
      octokit.pulls.get = vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment = vi.fn().mockResolvedValue({ data: { id: 557 } });

      const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts");

      expect(id).toBe(557);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 1,
        body: "body",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
    });

    it("returns 0 when the outer call ultimately fails with a 422 (file not in diff)", async () => {
      octokit.pulls.get = vi.fn().mockRejectedValue(httpError(422));

      const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts");

      expect(id).toBe(0);
    });

    it("wraps a non-422 outer failure", async () => {
      octokit.pulls.get = vi.fn().mockRejectedValue(new Error("boom"));

      await expect(
        client.createPRReviewComment("org/repo", 1, "body", "src/a.ts"),
      ).rejects.toThrow('GitHub createPRReviewComment failed for "org/repo"');
    });
  });

  describe("replyToReviewComment", () => {
    it("posts a reply", async () => {
      octokit.pulls.createReplyForReviewComment = vi.fn().mockResolvedValue({});

      await client.replyToReviewComment("org/repo", 1, 1000, "reply");

      expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 1,
        comment_id: 1000,
        body: "reply",
      });
    });

    it("swallows a failure and only logs a warning", async () => {
      octokit.pulls.createReplyForReviewComment = vi.fn().mockRejectedValue(new Error("boom"));

      await expect(client.replyToReviewComment("org/repo", 1, 1000, "reply")).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
    });

    it("stringifies a non-Error rejection in the warning log", async () => {
      octokit.pulls.createReplyForReviewComment = vi.fn().mockRejectedValue("boom");

      await expect(client.replyToReviewComment("org/repo", 1, 1000, "reply")).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ error: "boom" }),
        "Failed to reply to PR review comment, skipping",
      );
    });
  });

  describe("submitPRReview", () => {
    it("submits a review", async () => {
      octokit.pulls.createReview = vi.fn().mockResolvedValue({});

      await client.submitPRReview("org/repo", 1, "lgtm", "APPROVE");

      expect(octokit.pulls.createReview).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 1,
        body: "lgtm",
        event: "APPROVE",
      });
    });

    it("falls back to COMMENT when REQUEST_CHANGES fails because it's the author's own PR", async () => {
      octokit.pulls.createReview = vi
        .fn()
        .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
        .mockResolvedValueOnce({});

      await client.submitPRReview("org/repo", 1, "please fix", "REQUEST_CHANGES");

      expect(octokit.pulls.createReview).toHaveBeenNthCalledWith(2, {
        owner: "org",
        repo: "repo",
        pull_number: 1,
        body: "please fix",
        event: "COMMENT",
      });
    });

    it("rethrows when the own-PR fallback does not apply to a COMMENT event", async () => {
      octokit.pulls.createReview = vi
        .fn()
        .mockRejectedValue(new Error("Can not request changes on your own pull request"));

      await expect(client.submitPRReview("org/repo", 1, "note", "COMMENT")).rejects.toThrow(
        'GitHub submitPRReview failed for "org/repo"',
      );
    });

    it("rethrows an unrelated error", async () => {
      octokit.pulls.createReview = vi.fn().mockRejectedValue(new Error("server error"));

      await expect(client.submitPRReview("org/repo", 1, "note", "APPROVE")).rejects.toThrow(
        'GitHub submitPRReview failed for "org/repo"',
      );
    });

    it("wraps a non-Error rejection", async () => {
      octokit.pulls.createReview = vi.fn().mockRejectedValue(404);

      await expect(client.submitPRReview("org/repo", 1, "note", "APPROVE")).rejects.toThrow(
        'GitHub submitPRReview failed for "org/repo"',
      );
    });
  });
});
