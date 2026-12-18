import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRepos = { get: vi.fn() };
const mockGit = { getRef: vi.fn(), createRef: vi.fn() };
const mockPulls = {
  create: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  createReviewComment: vi.fn(),
  createReplyForReviewComment: vi.fn(),
  createReview: vi.fn(),
};
const mockIssues = { createComment: vi.fn(), listComments: vi.fn() };
const mockGraphql = vi.fn();

vi.mock("@octokit/rest", () => ({
  Octokit: vi.fn().mockImplementation(() => ({
    repos: mockRepos,
    git: mockGit,
    pulls: mockPulls,
    issues: mockIssues,
    graphql: mockGraphql,
  })),
}));

const { RealGitHubClient } = await import("../../src/github/realGitHubClient.js");

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function statusError(status: number, message = "boom") {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("RealGitHubClient", () => {
  let logger: ReturnType<typeof makeLogger>;
  let client: InstanceType<typeof RealGitHubClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    logger = makeLogger();
    client = new RealGitHubClient("test-token", logger as never);
  });

  describe("splitRepo validation", () => {
    it("rejects a repo string without an owner/repo slash", async () => {
      await expect(client.getDefaultBranch("not-a-valid-repo")).rejects.toThrow(
        /Invalid repo format/,
      );
    });
  });

  describe("verifyRepoAccess", () => {
    it("resolves and logs on success", async () => {
      mockRepos.get.mockResolvedValue({ data: { default_branch: "main" } });

      await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
      expect(logger.debug).toHaveBeenCalled();
    });

    it("wraps the underlying error with repo access guidance", async () => {
      mockRepos.get.mockRejectedValue(new Error("Not Found"));

      await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
        /cannot access repo "acme\/repo".*Not Found/s,
      );
    });
  });

  describe("getDefaultBranch", () => {
    it("returns the repo's default branch", async () => {
      mockRepos.get.mockResolvedValue({ data: { default_branch: "develop" } });

      await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("develop");
    });

    it("wraps errors with operation context", async () => {
      mockRepos.get.mockRejectedValue(new Error("rate limited"));

      await expect(client.getDefaultBranch("acme/repo")).rejects.toThrow(
        /GitHub getDefaultBranch failed for "acme\/repo".*rate limited/s,
      );
    });
  });

  describe("createBranch", () => {
    it("creates a branch from the default branch's HEAD sha", async () => {
      mockRepos.get.mockResolvedValue({ data: { default_branch: "main" } });
      mockGit.getRef.mockResolvedValue({ data: { object: { sha: "sha123" } } });
      mockGit.createRef.mockResolvedValue({});

      await client.createBranch("acme/repo", "ai/run-1");

      expect(mockGit.createRef).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        ref: "refs/heads/ai/run-1",
        sha: "sha123",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("treats a 422 (branch already exists) as success", async () => {
      mockRepos.get.mockResolvedValue({ data: { default_branch: "main" } });
      mockGit.getRef.mockResolvedValue({ data: { object: { sha: "sha123" } } });
      mockGit.createRef.mockRejectedValue(statusError(422));

      await expect(client.createBranch("acme/repo", "ai/run-1")).resolves.toBeUndefined();
      expect(logger.info).toHaveBeenCalled();
    });

    it("wraps non-422 errors", async () => {
      mockRepos.get.mockResolvedValue({ data: { default_branch: "main" } });
      mockGit.getRef.mockRejectedValue(new Error("network down"));

      await expect(client.createBranch("acme/repo", "ai/run-1")).rejects.toThrow(
        /GitHub createBranch failed for "acme\/repo".*network down/s,
      );
    });
  });

  describe("createDraftPR", () => {
    it("returns the new PR number on success", async () => {
      mockPulls.create.mockResolvedValue({ data: { number: 7 } });

      const result = await client.createDraftPR("acme/repo", "head", "main", "Title", "Body");

      expect(result).toBe(7);
      expect(mockPulls.create).toHaveBeenCalledWith(
        expect.objectContaining({ owner: "acme", repo: "repo", draft: true }),
      );
    });

    it("throws a wrapped field-validation error on 422 with invalid code", async () => {
      mockPulls.create.mockRejectedValue(statusError(422, '{"code":"invalid"}'));

      await expect(
        client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
      expect(logger.error).toHaveBeenCalled();
    });

    it("falls back to the existing open PR when one already exists for the head branch", async () => {
      mockPulls.create.mockRejectedValue(statusError(422, "A pull request already exists"));
      mockPulls.list.mockResolvedValue({ data: [{ number: 55 }] });

      const result = await client.createDraftPR("acme/repo", "head", "main", "Title", "Body");

      expect(result).toBe(55);
      expect(logger.info).toHaveBeenCalled();
    });

    it("throws when a 422 'already exists' case finds no matching open PR", async () => {
      mockPulls.create.mockRejectedValue(statusError(422, "A pull request already exists"));
      mockPulls.list.mockResolvedValue({ data: [] });

      await expect(
        client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
    });

    it("wraps non-422 errors", async () => {
      mockPulls.create.mockRejectedValue(new Error("server error"));

      await expect(
        client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed.*server error/s);
    });
  });

  describe("commentOnPR", () => {
    it("posts a comment", async () => {
      mockIssues.createComment.mockResolvedValue({});

      await expect(client.commentOnPR("acme/repo", 1, "hello")).resolves.toBeUndefined();
      expect(mockIssues.createComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "repo",
        issue_number: 1,
        body: "hello",
      });
    });

    it("wraps errors", async () => {
      mockIssues.createComment.mockRejectedValue(new Error("nope"));

      await expect(client.commentOnPR("acme/repo", 1, "hello")).rejects.toThrow(
        /GitHub commentOnPR failed.*nope/s,
      );
    });
  });

  describe("getPRDiff", () => {
    it("returns the diff text", async () => {
      mockPulls.get.mockResolvedValue({ data: "diff --git a b" });

      await expect(client.getPRDiff("acme/repo", 1)).resolves.toBe("diff --git a b");
    });

    it("wraps errors", async () => {
      mockPulls.get.mockRejectedValue(new Error("not found"));

      await expect(client.getPRDiff("acme/repo", 1)).rejects.toThrow(
        /GitHub getPRDiff failed.*not found/s,
      );
    });
  });

  describe("markPRReady", () => {
    it("is a no-op when the PR is already non-draft", async () => {
      mockPulls.get.mockResolvedValue({ data: { draft: false, node_id: "node-1" } });

      await client.markPRReady("acme/repo", 1);

      expect(mockGraphql).not.toHaveBeenCalled();
    });

    it("marks a draft PR ready via the GraphQL mutation", async () => {
      mockPulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
      mockGraphql.mockResolvedValue({});

      await client.markPRReady("acme/repo", 1);

      expect(mockGraphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
        prId: "node-1",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("wraps errors", async () => {
      mockPulls.get.mockRejectedValue(new Error("boom"));

      await expect(client.markPRReady("acme/repo", 1)).rejects.toThrow(
        /GitHub markPRReady failed.*boom/s,
      );
    });
  });

  describe("listPRComments", () => {
    it("maps comments, defaulting missing author/body", async () => {
      mockIssues.listComments.mockResolvedValue({
        data: [
          { id: 1, user: { login: "alice" }, body: "hi", created_at: "2024-01-01T00:00:00Z" },
          { id: 2, user: null, body: null, created_at: "2024-01-02T00:00:00Z" },
        ],
      });

      const comments = await client.listPRComments("acme/repo", 1);

      expect(comments).toEqual([
        { id: "1", author: "alice", body: "hi", createdAt: "2024-01-01T00:00:00Z" },
        { id: "2", author: "unknown", body: "", createdAt: "2024-01-02T00:00:00Z" },
      ]);
    });

    it("wraps errors", async () => {
      mockIssues.listComments.mockRejectedValue(new Error("boom"));

      await expect(client.listPRComments("acme/repo", 1)).rejects.toThrow(
        /GitHub listPRComments failed.*boom/s,
      );
    });
  });

  describe("createPRReviewComment", () => {
    it("creates a line-level comment when line is provided", async () => {
      mockPulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      mockPulls.createReviewComment.mockResolvedValue({ data: { id: 500 } });

      const id = await client.createPRReviewComment("acme/repo", 1, "note", "src/a.ts", 10);

      expect(id).toBe(500);
      expect(mockPulls.createReviewComment).toHaveBeenCalledWith(
        expect.objectContaining({ line: 10, side: "RIGHT", commit_id: "sha1" }),
      );
    });

    it("falls back to a file-level comment when the line-level comment 422s", async () => {
      mockPulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      mockPulls.createReviewComment
        .mockRejectedValueOnce(statusError(422))
        .mockResolvedValueOnce({ data: { id: 501 } });

      const id = await client.createPRReviewComment("acme/repo", 1, "note", "src/a.ts", 10);

      expect(id).toBe(501);
      expect(mockPulls.createReviewComment).toHaveBeenCalledTimes(2);
      expect(logger.warn).toHaveBeenCalled();
    });

    it("creates a file-level comment directly when no line is given", async () => {
      mockPulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      mockPulls.createReviewComment.mockResolvedValue({ data: { id: 502 } });

      const id = await client.createPRReviewComment("acme/repo", 1, "note", "src/a.ts");

      expect(id).toBe(502);
      expect(mockPulls.createReviewComment).toHaveBeenCalledWith(
        expect.objectContaining({ subject_type: "file" }),
      );
    });

    it("rethrows a non-422 line-level error, which the outer wrapper then wraps", async () => {
      mockPulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      mockPulls.createReviewComment.mockRejectedValue(new Error("validation error"));

      await expect(
        client.createPRReviewComment("acme/repo", 1, "note", "src/a.ts", 10),
      ).rejects.toThrow(/GitHub createPRReviewComment failed.*validation error/s);
      expect(mockPulls.createReviewComment).toHaveBeenCalledTimes(1);
    });

    it("returns 0 and warns when the whole operation 422s (file not in diff)", async () => {
      mockPulls.get.mockRejectedValue(statusError(422));

      const id = await client.createPRReviewComment("acme/repo", 1, "note", "src/a.ts", 10);

      expect(id).toBe(0);
      expect(logger.warn).toHaveBeenCalled();
    });

    it("wraps non-422 errors", async () => {
      mockPulls.get.mockRejectedValue(new Error("boom"));

      await expect(
        client.createPRReviewComment("acme/repo", 1, "note", "src/a.ts", 10),
      ).rejects.toThrow(/GitHub createPRReviewComment failed.*boom/s);
    });
  });

  describe("replyToReviewComment", () => {
    it("resolves on success", async () => {
      mockPulls.createReplyForReviewComment.mockResolvedValue({});

      await expect(
        client.replyToReviewComment("acme/repo", 1, 500, "thanks"),
      ).resolves.toBeUndefined();
      expect(logger.debug).toHaveBeenCalled();
    });

    it("swallows errors and warns instead of throwing", async () => {
      mockPulls.createReplyForReviewComment.mockRejectedValue(new Error("boom"));

      await expect(
        client.replyToReviewComment("acme/repo", 1, 500, "thanks"),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe("submitPRReview", () => {
    it("submits a review with the given event", async () => {
      mockPulls.createReview.mockResolvedValue({});

      await client.submitPRReview("acme/repo", 1, "LGTM", "APPROVE");

      expect(mockPulls.createReview).toHaveBeenCalledWith(
        expect.objectContaining({ body: "LGTM", event: "APPROVE" }),
      );
    });

    it("falls back to COMMENT when requesting changes on your own PR", async () => {
      mockPulls.createReview
        .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
        .mockResolvedValueOnce({});

      await expect(
        client.submitPRReview("acme/repo", 1, "needs work", "REQUEST_CHANGES"),
      ).resolves.toBeUndefined();

      expect(mockPulls.createReview).toHaveBeenCalledTimes(2);
      expect(mockPulls.createReview).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ event: "COMMENT" }),
      );
    });

    it("wraps other errors", async () => {
      mockPulls.createReview.mockRejectedValue(new Error("boom"));

      await expect(client.submitPRReview("acme/repo", 1, "LGTM", "APPROVE")).rejects.toThrow(
        /GitHub submitPRReview failed.*boom/s,
      );
    });
  });
});
