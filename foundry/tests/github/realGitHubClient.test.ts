import { describe, it, expect, vi, beforeEach } from "vitest";
import { Octokit } from "@octokit/rest";
import { RealGitHubClient } from "../../src/github/realGitHubClient.js";

vi.mock("@octokit/rest", () => {
  return { Octokit: vi.fn() };
});

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

function makeOctokitMock() {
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

function makeClient(octokitMock: ReturnType<typeof makeOctokitMock>, logger = makeLogger()) {
  (Octokit as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => octokitMock);
  return { client: new RealGitHubClient("token", logger as never), logger };
}

function httpError(status: number, message = "boom"): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("RealGitHubClient", () => {
  let octokit: ReturnType<typeof makeOctokitMock>;

  beforeEach(() => {
    octokit = makeOctokitMock();
  });

  it("throws synchronously for a malformed repo string, before any API call", async () => {
    const { client } = makeClient(octokit);
    await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
      'Invalid repo format "not-a-valid-repo", expected "owner/repo"',
    );
    expect(octokit.repos.get).not.toHaveBeenCalled();
  });

  describe("verifyRepoAccess", () => {
    it("resolves when the repo is accessible", async () => {
      octokit.repos.get.mockResolvedValue({ data: {} });
      const { client } = makeClient(octokit);
      await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
      expect(octokit.repos.get).toHaveBeenCalledWith({ owner: "acme", repo: "repo" });
    });

    it("throws a descriptive error when access fails", async () => {
      octokit.repos.get.mockRejectedValue(new Error("Not Found"));
      const { client } = makeClient(octokit);
      await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
        /cannot access repo "acme\/repo".*Not Found/,
      );
    });

    it("stringifies a non-Error rejection in the thrown message", async () => {
      octokit.repos.get.mockRejectedValue("plain string failure");
      const { client } = makeClient(octokit);
      await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
        /cannot access repo "acme\/repo".*plain string failure/,
      );
    });
  });

  describe("getDefaultBranch", () => {
    it("returns the repo's default branch", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });
      const { client } = makeClient(octokit);
      await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("develop");
    });

    it("wraps errors with operation context", async () => {
      octokit.repos.get.mockRejectedValue(new Error("rate limited"));
      const { client } = makeClient(octokit);
      await expect(client.getDefaultBranch("acme/repo")).rejects.toThrow(
        /GitHub getDefaultBranch failed for "acme\/repo".*rate limited/,
      );
    });

    it("wraps a non-Error rejection by stringifying it", async () => {
      octokit.repos.get.mockRejectedValue(42);
      const { client } = makeClient(octokit);
      await expect(client.getDefaultBranch("acme/repo")).rejects.toThrow(
        /GitHub getDefaultBranch failed for "acme\/repo".*42/,
      );
    });
  });

  describe("createBranch", () => {
    it("creates a ref from the default branch head", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "sha123" } } });
      octokit.git.createRef.mockResolvedValue({ data: {} });
      const { client, logger } = makeClient(octokit);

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
        sha: "sha123",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("treats a 422 as 'branch already exists' and does not throw", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockRejectedValue(httpError(422));
      const { client, logger } = makeClient(octokit);

      await expect(client.createBranch("acme/repo", "feature/x")).resolves.toBeUndefined();
      expect(logger.info).toHaveBeenCalledWith(
        { repo: "acme/repo", branchName: "feature/x" },
        "Branch already exists on GitHub, continuing",
      );
    });

    it("wraps non-422 errors", async () => {
      octokit.repos.get.mockRejectedValue(httpError(500, "server error"));
      const { client } = makeClient(octokit);
      await expect(client.createBranch("acme/repo", "feature/x")).rejects.toThrow(
        /GitHub createBranch failed for "acme\/repo".*server error/,
      );
    });
  });

  describe("createDraftPR", () => {
    it("creates a draft PR and returns its number", async () => {
      octokit.pulls.create.mockResolvedValue({ data: { number: 55 } });
      const { client } = makeClient(octokit);

      const prNumber = await client.createDraftPR("acme/repo", "head", "main", "Title", "Body");

      expect(prNumber).toBe(55);
      expect(octokit.pulls.create).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        head: "head",
        base: "main",
        title: "Title",
        body: "Body",
        draft: true,
      });
    });

    it("throws for a 422 field-validation error (e.g. missing base branch)", async () => {
      octokit.pulls.create.mockRejectedValue(
        httpError(422, 'Validation Failed {"code":"invalid","field":"base"}'),
      );
      const { client, logger } = makeClient(octokit);

      await expect(
        client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
      expect(logger.error).toHaveBeenCalled();
    });

    it("returns the existing open PR number when one already exists for the head branch", async () => {
      octokit.pulls.create.mockRejectedValue(httpError(422, "A pull request already exists"));
      octokit.pulls.list.mockResolvedValue({ data: [{ number: 77 }] });
      const { client, logger } = makeClient(octokit);

      const prNumber = await client.createDraftPR("acme/repo", "head", "main", "Title", "Body");

      expect(prNumber).toBe(77);
      expect(octokit.pulls.list).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        head: "acme:head",
        base: "main",
        state: "open",
      });
      expect(logger.info).toHaveBeenCalledWith(
        { repo: "acme/repo", prNumber: 77 },
        "Found existing open PR",
      );
    });

    it("throws when a 422 'already exists' error has no matching open PR", async () => {
      octokit.pulls.create.mockRejectedValue(httpError(422, "A pull request already exists"));
      octokit.pulls.list.mockResolvedValue({ data: [] });
      const { client } = makeClient(octokit);

      await expect(
        client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
    });

    it("throws a wrapped error for non-422 failures", async () => {
      octokit.pulls.create.mockRejectedValue(httpError(500, "boom"));
      const { client } = makeClient(octokit);

      await expect(
        client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
    });

    it("stringifies a non-Error 422 rejection when checking for field validation", async () => {
      octokit.pulls.create.mockRejectedValue({ status: 422 });
      octokit.pulls.list.mockResolvedValue({ data: [] });
      const { client } = makeClient(octokit);

      await expect(
        client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
    });
  });

  describe("commentOnPR", () => {
    it("posts a comment", async () => {
      octokit.issues.createComment.mockResolvedValue({ data: {} });
      const { client } = makeClient(octokit);

      await client.commentOnPR("acme/repo", 7, "hello");

      expect(octokit.issues.createComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        issue_number: 7,
        body: "hello",
      });
    });

    it("wraps errors", async () => {
      octokit.issues.createComment.mockRejectedValue(new Error("down"));
      const { client } = makeClient(octokit);
      await expect(client.commentOnPR("acme/repo", 7, "hello")).rejects.toThrow(
        /GitHub commentOnPR failed/,
      );
    });
  });

  describe("getPRDiff", () => {
    it("returns the diff text", async () => {
      octokit.pulls.get.mockResolvedValue({ data: "diff --git a b" });
      const { client } = makeClient(octokit);
      await expect(client.getPRDiff("acme/repo", 7)).resolves.toBe("diff --git a b");
    });

    it("wraps errors", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("down"));
      const { client } = makeClient(octokit);
      await expect(client.getPRDiff("acme/repo", 7)).rejects.toThrow(/GitHub getPRDiff failed/);
    });
  });

  describe("markPRReady", () => {
    it("does nothing when the PR is already not a draft", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: false, node_id: "node-1" } });
      const { client } = makeClient(octokit);

      await client.markPRReady("acme/repo", 7);

      expect(octokit.graphql).not.toHaveBeenCalled();
    });

    it("marks a draft PR ready via the GraphQL mutation", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
      octokit.graphql.mockResolvedValue({});
      const { client } = makeClient(octokit);

      await client.markPRReady("acme/repo", 7);

      expect(octokit.graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
        prId: "node-1",
      });
    });

    it("wraps errors", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("down"));
      const { client } = makeClient(octokit);
      await expect(client.markPRReady("acme/repo", 7)).rejects.toThrow(/GitHub markPRReady failed/);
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
      const { client } = makeClient(octokit);

      const comments = await client.listPRComments("acme/repo", 7);

      expect(comments).toEqual([
        { id: "1", author: "alice", body: "hi", createdAt: "2024-01-01T00:00:00Z" },
        { id: "2", author: "unknown", body: "", createdAt: "2024-01-02T00:00:00Z" },
      ]);
    });

    it("wraps errors", async () => {
      octokit.issues.listComments.mockRejectedValue(new Error("down"));
      const { client } = makeClient(octokit);
      await expect(client.listPRComments("acme/repo", 7)).rejects.toThrow(
        /GitHub listPRComments failed/,
      );
    });
  });

  describe("createPRReviewComment", () => {
    it("creates a line-level comment when a line is given", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 900 } });
      const { client } = makeClient(octokit);

      const id = await client.createPRReviewComment("acme/repo", 7, "body", "src/a.ts", 10);

      expect(id).toBe(900);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 7,
        body: "body",
        path: "src/a.ts",
        line: 10,
        side: "RIGHT",
        commit_id: "sha1",
      });
    });

    it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment
        .mockRejectedValueOnce(httpError(422))
        .mockResolvedValueOnce({ data: { id: 901 } });
      const { client, logger } = makeClient(octokit);

      const id = await client.createPRReviewComment("acme/repo", 7, "body", "src/a.ts", 10);

      expect(id).toBe(901);
      expect(octokit.pulls.createReviewComment).toHaveBeenLastCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 7,
        body: "*(line 10)* body",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
      expect(logger.warn).toHaveBeenCalled();
    });

    it("creates a file-level comment when no line is given", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 902 } });
      const { client } = makeClient(octokit);

      const id = await client.createPRReviewComment("acme/repo", 7, "body", "src/a.ts");

      expect(id).toBe(902);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 7,
        body: "body",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
    });

    it("rethrows a non-422 line-level error so it is wrapped by the outer catch", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockRejectedValue(httpError(500, "server exploded"));
      const { client } = makeClient(octokit);

      await expect(
        client.createPRReviewComment("acme/repo", 7, "body", "src/a.ts", 10),
      ).rejects.toThrow(/GitHub createPRReviewComment failed.*server exploded/);
    });

    it("returns 0 and warns when the outer call fails with 422 (file not in diff, no line given)", async () => {
      octokit.pulls.get.mockRejectedValue(httpError(422));
      const { client, logger } = makeClient(octokit);

      const id = await client.createPRReviewComment("acme/repo", 7, "body", "src/a.ts");

      expect(id).toBe(0);
      expect(logger.warn).toHaveBeenCalled();
    });

    it("wraps a non-422 outer error", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("down"));
      const { client } = makeClient(octokit);
      await expect(
        client.createPRReviewComment("acme/repo", 7, "body", "src/a.ts"),
      ).rejects.toThrow(/GitHub createPRReviewComment failed/);
    });
  });

  describe("replyToReviewComment", () => {
    it("posts a reply", async () => {
      octokit.pulls.createReplyForReviewComment.mockResolvedValue({ data: {} });
      const { client } = makeClient(octokit);

      await client.replyToReviewComment("acme/repo", 7, 900, "reply");

      expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 7,
        comment_id: 900,
        body: "reply",
      });
    });

    it("swallows errors and logs a warning instead of throwing", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue(new Error("gone"));
      const { client, logger } = makeClient(octokit);

      await expect(client.replyToReviewComment("acme/repo", 7, 900, "reply")).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ repo: "acme/repo", prNumber: 7, commentId: 900, error: "gone" }),
        "Failed to reply to PR review comment, skipping",
      );
    });

    it("stringifies a non-Error rejection in the warning log", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue("not an error object");
      const { client, logger } = makeClient(octokit);

      await client.replyToReviewComment("acme/repo", 7, 900, "reply");

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ error: "not an error object" }),
        "Failed to reply to PR review comment, skipping",
      );
    });
  });

  describe("submitPRReview", () => {
    it("submits a review with the given event", async () => {
      octokit.pulls.createReview.mockResolvedValue({ data: {} });
      const { client } = makeClient(octokit);

      await client.submitPRReview("acme/repo", 7, "looks good", "APPROVE");

      expect(octokit.pulls.createReview).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 7,
        body: "looks good",
        event: "APPROVE",
      });
    });

    it("falls back to COMMENT when requesting changes on your own PR", async () => {
      octokit.pulls.createReview
        .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
        .mockResolvedValueOnce({ data: {} });
      const { client, logger } = makeClient(octokit);

      await client.submitPRReview("acme/repo", 7, "body", "REQUEST_CHANGES");

      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(2);
      expect(octokit.pulls.createReview).toHaveBeenLastCalledWith({
        owner: "acme",
        repo: "repo",
        pull_number: 7,
        body: "body",
        event: "COMMENT",
      });
      expect(logger.info).toHaveBeenCalled();
    });

    it("does not fall back when the event is already COMMENT", async () => {
      octokit.pulls.createReview.mockRejectedValue(
        new Error("Can not request changes on your own pull request"),
      );
      const { client } = makeClient(octokit);

      await expect(client.submitPRReview("acme/repo", 7, "body", "COMMENT")).rejects.toThrow(
        /GitHub submitPRReview failed/,
      );
      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(1);
    });

    it("wraps an unrelated error without falling back", async () => {
      octokit.pulls.createReview.mockRejectedValue(new Error("totally unrelated failure"));
      const { client } = makeClient(octokit);

      await expect(client.submitPRReview("acme/repo", 7, "body", "APPROVE")).rejects.toThrow(
        /GitHub submitPRReview failed/,
      );
      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(1);
    });

    it("stringifies a non-Error rejection when checking the fallback condition", async () => {
      octokit.pulls.createReview.mockRejectedValue({ weird: "object" });
      const { client } = makeClient(octokit);

      await expect(client.submitPRReview("acme/repo", 7, "body", "APPROVE")).rejects.toThrow(
        /GitHub submitPRReview failed/,
      );
      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(1);
    });
  });
});
