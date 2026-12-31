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

function withStatus(message: string, status: number): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("RealGitHubClient", () => {
  let client: RealGitHubClient;
  let octokit: Record<string, unknown>;

  beforeEach(() => {
    client = new RealGitHubClient("test-token", makeLogger() as never);
    octokit = {};
    (client as unknown as { octokit: Record<string, unknown> }).octokit = octokit;
  });

  it("rejects a repo string without exactly an owner/repo shape", async () => {
    await expect(client.verifyRepoAccess("no-slash")).rejects.toThrow(/Invalid repo format/);
  });

  describe("verifyRepoAccess", () => {
    it("resolves when the repo lookup succeeds", async () => {
      octokit.repos = { get: vi.fn().mockResolvedValue({ data: {} }) };
      await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
    });

    it("wraps the error with an actionable message on failure", async () => {
      octokit.repos = { get: vi.fn().mockRejectedValue(new Error("404 Not Found")) };
      await expect(client.verifyRepoAccess("org/repo")).rejects.toThrow(
        /cannot access repo "org\/repo".*404 Not Found/s,
      );
    });
  });

  describe("getDefaultBranch", () => {
    it("returns the default branch name", async () => {
      octokit.repos = { get: vi.fn().mockResolvedValue({ data: { default_branch: "main" } }) };
      await expect(client.getDefaultBranch("org/repo")).resolves.toBe("main");
    });

    it("wraps failures", async () => {
      octokit.repos = { get: vi.fn().mockRejectedValue(new Error("boom")) };
      await expect(client.getDefaultBranch("org/repo")).rejects.toThrow(/getDefaultBranch failed/);
    });
  });

  describe("createBranch", () => {
    it("creates a ref from the default branch's sha", async () => {
      octokit.repos = { get: vi.fn().mockResolvedValue({ data: { default_branch: "main" } }) };
      octokit.git = {
        getRef: vi.fn().mockResolvedValue({ data: { object: { sha: "abc123" } } }),
        createRef: vi.fn().mockResolvedValue({}),
      };

      await client.createBranch("org/repo", "ai/issue-1");

      expect(octokit.git.getRef).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        ref: "heads/main",
      });
      expect(octokit.git.createRef).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        ref: "refs/heads/ai/issue-1",
        sha: "abc123",
      });
    });

    it("treats a 422 as the branch already existing and returns without throwing", async () => {
      octokit.repos = { get: vi.fn().mockResolvedValue({ data: { default_branch: "main" } }) };
      octokit.git = {
        getRef: vi.fn().mockResolvedValue({ data: { object: { sha: "abc123" } } }),
        createRef: vi.fn().mockRejectedValue(withStatus("exists", 422)),
      };

      await expect(client.createBranch("org/repo", "ai/issue-1")).resolves.toBeUndefined();
    });

    it("wraps a non-422 error", async () => {
      octokit.repos = { get: vi.fn().mockRejectedValue(new Error("network down")) };

      await expect(client.createBranch("org/repo", "ai/issue-1")).rejects.toThrow(
        /createBranch failed/,
      );
    });
  });

  describe("createDraftPR", () => {
    it("creates and returns the new PR number", async () => {
      octokit.pulls = { create: vi.fn().mockResolvedValue({ data: { number: 42 } }) };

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

    it("throws on a 422 field validation error without looking up existing PRs", async () => {
      octokit.pulls = {
        create: vi
          .fn()
          .mockRejectedValue(withStatus('{"code":"invalid"}', 422)),
        list: vi.fn(),
      };

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/createDraftPR failed/);
      expect(octokit.pulls.list).not.toHaveBeenCalled();
    });

    it("falls back to an existing open PR for the same head on a non-field 422", async () => {
      octokit.pulls = {
        create: vi.fn().mockRejectedValue(withStatus("already exists", 422)),
        list: vi.fn().mockResolvedValue({ data: [{ number: 7 }] }),
      };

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

    it("throws when a 422 occurs and no existing PR is found", async () => {
      octokit.pulls = {
        create: vi.fn().mockRejectedValue(withStatus("already exists", 422)),
        list: vi.fn().mockResolvedValue({ data: [] }),
      };

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/createDraftPR failed/);
    });

    it("wraps a non-422 error", async () => {
      octokit.pulls = { create: vi.fn().mockRejectedValue(new Error("boom")) };

      await expect(
        client.createDraftPR("org/repo", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/createDraftPR failed/);
    });
  });

  describe("commentOnPR", () => {
    it("posts an issue comment", async () => {
      octokit.issues = { createComment: vi.fn().mockResolvedValue({}) };

      await client.commentOnPR("org/repo", 5, "hello");

      expect(octokit.issues.createComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        issue_number: 5,
        body: "hello",
      });
    });

    it("wraps failures with the PR number in context", async () => {
      octokit.issues = { createComment: vi.fn().mockRejectedValue(new Error("boom")) };

      await expect(client.commentOnPR("org/repo", 5, "hello")).rejects.toThrow(
        /commentOnPR failed.*"prNumber":5/s,
      );
    });
  });

  describe("getPRDiff", () => {
    it("returns the diff payload", async () => {
      octokit.pulls = { get: vi.fn().mockResolvedValue({ data: "diff --git a b" }) };

      await expect(client.getPRDiff("org/repo", 5)).resolves.toBe("diff --git a b");
      expect(octokit.pulls.get).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 5,
        mediaType: { format: "diff" },
      });
    });

    it("wraps failures", async () => {
      octokit.pulls = { get: vi.fn().mockRejectedValue(new Error("boom")) };
      await expect(client.getPRDiff("org/repo", 5)).rejects.toThrow(/getPRDiff failed/);
    });
  });

  describe("markPRReady", () => {
    it("is a no-op when the PR is not a draft", async () => {
      octokit.pulls = { get: vi.fn().mockResolvedValue({ data: { draft: false } }) };
      octokit.graphql = vi.fn();

      await client.markPRReady("org/repo", 5);

      expect(octokit.graphql).not.toHaveBeenCalled();
    });

    it("calls the markPullRequestReadyForReview mutation for a draft PR", async () => {
      octokit.pulls = {
        get: vi.fn().mockResolvedValue({ data: { draft: true, node_id: "node-1" } }),
      };
      octokit.graphql = vi.fn().mockResolvedValue({});

      await client.markPRReady("org/repo", 5);

      expect(octokit.graphql).toHaveBeenCalledWith(expect.any(String), { prId: "node-1" });
    });

    it("wraps failures", async () => {
      octokit.pulls = { get: vi.fn().mockRejectedValue(new Error("boom")) };
      await expect(client.markPRReady("org/repo", 5)).rejects.toThrow(/markPRReady failed/);
    });
  });

  describe("listPRComments", () => {
    it("maps comments and defaults missing user/body", async () => {
      octokit.issues = {
        listComments: vi.fn().mockResolvedValue({
          data: [
            { id: 1, user: { login: "alice" }, body: "hi", created_at: "2024-01-01T00:00:00Z" },
            { id: 2, user: null, body: null, created_at: "2024-01-02T00:00:00Z" },
          ],
        }),
      };

      const comments = await client.listPRComments("org/repo", 5);

      expect(comments).toEqual([
        { id: "1", author: "alice", body: "hi", createdAt: "2024-01-01T00:00:00Z" },
        { id: "2", author: "unknown", body: "", createdAt: "2024-01-02T00:00:00Z" },
      ]);
    });

    it("wraps failures", async () => {
      octokit.issues = { listComments: vi.fn().mockRejectedValue(new Error("boom")) };
      await expect(client.listPRComments("org/repo", 5)).rejects.toThrow(/listPRComments failed/);
    });
  });

  describe("createPRReviewComment", () => {
    it("creates a line-anchored review comment", async () => {
      octokit.pulls = {
        get: vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } }),
        createReviewComment: vi.fn().mockResolvedValue({ data: { id: 55 } }),
      };

      const id = await client.createPRReviewComment("org/repo", 5, "body", "src/a.ts", 10);

      expect(id).toBe(55);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 5,
        body: "body",
        path: "src/a.ts",
        line: 10,
        side: "RIGHT",
        commit_id: "sha1",
      });
    });

    it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
      octokit.pulls = {
        get: vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } }),
        createReviewComment: vi
          .fn()
          .mockRejectedValueOnce(withStatus("line not in diff", 422))
          .mockResolvedValueOnce({ data: { id: 56 } }),
      };

      const id = await client.createPRReviewComment("org/repo", 5, "body", "src/a.ts", 10);

      expect(id).toBe(56);
      expect(octokit.pulls.createReviewComment).toHaveBeenLastCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 5,
        body: "*(line 10)* body",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
    });

    it("creates a file-level comment when no line is given", async () => {
      octokit.pulls = {
        get: vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } }),
        createReviewComment: vi.fn().mockResolvedValue({ data: { id: 57 } }),
      };

      const id = await client.createPRReviewComment("org/repo", 5, "body", "src/a.ts");

      expect(id).toBe(57);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 5,
        body: "body",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
    });

    it("returns 0 and swallows a top-level 422 (file not in diff at all)", async () => {
      octokit.pulls = {
        get: vi.fn().mockRejectedValue(withStatus("not in diff", 422)),
      };

      const id = await client.createPRReviewComment("org/repo", 5, "body", "src/a.ts", 10);

      expect(id).toBe(0);
    });

    it("propagates a non-422 line-level error instead of retrying", async () => {
      octokit.pulls = {
        get: vi.fn().mockResolvedValue({ data: { head: { sha: "sha1" } } }),
        createReviewComment: vi.fn().mockRejectedValue(new Error("boom")),
      };

      await expect(
        client.createPRReviewComment("org/repo", 5, "body", "src/a.ts", 10),
      ).rejects.toThrow(/createPRReviewComment failed/);
    });
  });

  describe("replyToReviewComment", () => {
    it("posts a reply", async () => {
      octokit.pulls = { createReplyForReviewComment: vi.fn().mockResolvedValue({}) };

      await client.replyToReviewComment("org/repo", 5, 1000, "thanks");

      expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 5,
        comment_id: 1000,
        body: "thanks",
      });
    });

    it("swallows errors instead of throwing", async () => {
      octokit.pulls = {
        createReplyForReviewComment: vi.fn().mockRejectedValue(new Error("comment deleted")),
      };

      await expect(
        client.replyToReviewComment("org/repo", 5, 1000, "thanks"),
      ).resolves.toBeUndefined();
    });
  });

  describe("submitPRReview", () => {
    it("submits a review with the given event", async () => {
      octokit.pulls = { createReview: vi.fn().mockResolvedValue({}) };

      await client.submitPRReview("org/repo", 5, "lgtm", "APPROVE");

      expect(octokit.pulls.createReview).toHaveBeenCalledWith({
        owner: "org",
        repo: "repo",
        pull_number: 5,
        body: "lgtm",
        event: "APPROVE",
      });
    });

    it("falls back to COMMENT when REQUEST_CHANGES is rejected for being the PR author", async () => {
      octokit.pulls = {
        createReview: vi
          .fn()
          .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
          .mockResolvedValueOnce({}),
      };

      await client.submitPRReview("org/repo", 5, "needs work", "REQUEST_CHANGES");

      expect(octokit.pulls.createReview).toHaveBeenNthCalledWith(2, {
        owner: "org",
        repo: "repo",
        pull_number: 5,
        body: "needs work",
        event: "COMMENT",
      });
    });

    it("rethrows an own-PR style error when the event was already COMMENT", async () => {
      octokit.pulls = {
        createReview: vi
          .fn()
          .mockRejectedValue(new Error("Can not request changes on your own pull request")),
      };

      await expect(
        client.submitPRReview("org/repo", 5, "note", "COMMENT"),
      ).rejects.toThrow(/submitPRReview failed/);
    });

    it("wraps an unrelated error", async () => {
      octokit.pulls = { createReview: vi.fn().mockRejectedValue(new Error("rate limited")) };

      await expect(
        client.submitPRReview("org/repo", 5, "note", "APPROVE"),
      ).rejects.toThrow(/submitPRReview failed/);
    });
  });
});
