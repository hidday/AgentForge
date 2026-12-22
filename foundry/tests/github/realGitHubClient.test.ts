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

function makeClient(): { client: RealGitHubClient; octokit: FakeOctokit; logger: ReturnType<typeof makeLogger> } {
  const logger = makeLogger();
  const client = new RealGitHubClient("fake-token", logger as never);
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

  it("rejects a repo string without exactly one slash", async () => {
    await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
      'Invalid repo format "not-a-valid-repo", expected "owner/repo"',
    );
  });

  describe("verifyRepoAccess", () => {
    it("resolves when the repo is accessible", async () => {
      octokit.repos.get.mockResolvedValue({ data: {} });
      await expect(client.verifyRepoAccess("acme/widgets")).resolves.toBeUndefined();
      expect(octokit.repos.get).toHaveBeenCalledWith({ owner: "acme", repo: "widgets" });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("wraps the error with a helpful message when access fails", async () => {
      octokit.repos.get.mockRejectedValue(new Error("Not Found"));
      await expect(client.verifyRepoAccess("acme/widgets")).rejects.toThrow(
        /cannot access repo "acme\/widgets".*Not Found/,
      );
    });

    it("stringifies a non-Error rejection", async () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      octokit.repos.get.mockRejectedValue("rate limited");
      await expect(client.verifyRepoAccess("acme/widgets")).rejects.toThrow(
        /cannot access repo "acme\/widgets".*rate limited/,
      );
    });
  });

  describe("getDefaultBranch", () => {
    it("returns the default_branch from the repo", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });
      await expect(client.getDefaultBranch("acme/widgets")).resolves.toBe("develop");
    });

    it("wraps underlying errors", async () => {
      octokit.repos.get.mockRejectedValue(new Error("boom"));
      await expect(client.getDefaultBranch("acme/widgets")).rejects.toThrow(
        'GitHub getDefaultBranch failed for "acme/widgets"',
      );
    });

    it("stringifies a non-Error rejection in the wrapped message", async () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      octokit.repos.get.mockRejectedValue({ weird: "object" });
      await expect(client.getDefaultBranch("acme/widgets")).rejects.toThrow(
        /GitHub getDefaultBranch failed for "acme\/widgets".*\[object Object\]/,
      );
    });
  });

  describe("createBranch", () => {
    it("creates a ref from the default branch's sha", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
      octokit.git.createRef.mockResolvedValue({});

      await client.createBranch("acme/widgets", "ai/run-1");

      expect(octokit.git.getRef).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        ref: "heads/main",
      });
      expect(octokit.git.createRef).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        ref: "refs/heads/ai/run-1",
        sha: "abc123",
      });
    });

    it("treats a 422 (branch already exists) as success and logs info", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
      const err = Object.assign(new Error("Reference already exists"), { status: 422 });
      octokit.git.createRef.mockRejectedValue(err);

      await expect(client.createBranch("acme/widgets", "ai/run-1")).resolves.toBeUndefined();
      expect(logger.info).toHaveBeenCalled();
    });

    it("wraps non-422 errors", async () => {
      octokit.repos.get.mockRejectedValue(new Error("network down"));
      await expect(client.createBranch("acme/widgets", "ai/run-1")).rejects.toThrow(
        'GitHub createBranch failed for "acme/widgets"',
      );
    });
  });

  describe("createDraftPR", () => {
    it("creates a draft PR and returns its number", async () => {
      octokit.pulls.create.mockResolvedValue({ data: { number: 7 } });
      const num = await client.createDraftPR("acme/widgets", "ai/run-1", "main", "Title", "Body");
      expect(num).toBe(7);
      expect(octokit.pulls.create).toHaveBeenCalledWith(
        expect.objectContaining({ head: "ai/run-1", base: "main", draft: true }),
      );
    });

    it("on 422 invalid-field validation error, wraps and throws without listing PRs", async () => {
      const err = Object.assign(
        new Error('Validation Failed: {"code":"invalid","field":"base"}'),
        { status: 422 },
      );
      octokit.pulls.create.mockRejectedValue(err);

      await expect(
        client.createDraftPR("acme/widgets", "ai/run-1", "main", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "acme/widgets"');
      expect(octokit.pulls.list).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
    });

    it("on a non-Error 422 rejection, stringifies it before checking for field-validation codes", async () => {
      const err = { status: 422, toString: () => '422 "code":"invalid" weird shape' };
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      octokit.pulls.create.mockRejectedValue(err);

      await expect(
        client.createDraftPR("acme/widgets", "ai/run-1", "main", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "acme/widgets"');
      expect(octokit.pulls.list).not.toHaveBeenCalled();
    });

    it("on 422 missing_field validation error, also wraps and throws without listing PRs", async () => {
      const err = Object.assign(
        new Error('Validation Failed: {"code":"missing_field","field":"head"}'),
        { status: 422 },
      );
      octokit.pulls.create.mockRejectedValue(err);

      await expect(
        client.createDraftPR("acme/widgets", "ai/run-1", "main", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "acme/widgets"');
      expect(octokit.pulls.list).not.toHaveBeenCalled();
    });

    it("on 422 'already exists' error, looks up and returns the existing open PR", async () => {
      const err = Object.assign(new Error("A pull request already exists for acme:ai/run-1"), {
        status: 422,
      });
      octokit.pulls.create.mockRejectedValue(err);
      octokit.pulls.list.mockResolvedValue({ data: [{ number: 55 }] });

      const num = await client.createDraftPR("acme/widgets", "ai/run-1", "main", "Title", "Body");
      expect(num).toBe(55);
      expect(octokit.pulls.list).toHaveBeenCalledWith(
        expect.objectContaining({ head: "acme:ai/run-1", base: "main", state: "open" }),
      );
    });

    it("on 422 'already exists' error with no matching open PR found, rethrows wrapped", async () => {
      const err = Object.assign(new Error("A pull request already exists"), { status: 422 });
      octokit.pulls.create.mockRejectedValue(err);
      octokit.pulls.list.mockResolvedValue({ data: [] });

      await expect(
        client.createDraftPR("acme/widgets", "ai/run-1", "main", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "acme/widgets"');
    });

    it("wraps non-422 errors", async () => {
      octokit.pulls.create.mockRejectedValue(new Error("rate limited"));
      await expect(
        client.createDraftPR("acme/widgets", "ai/run-1", "main", "Title", "Body"),
      ).rejects.toThrow('GitHub createDraftPR failed for "acme/widgets"');
    });
  });

  describe("commentOnPR", () => {
    it("posts an issue comment", async () => {
      octokit.issues.createComment.mockResolvedValue({});
      await client.commentOnPR("acme/widgets", 7, "nice work");
      expect(octokit.issues.createComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        issue_number: 7,
        body: "nice work",
      });
    });

    it("wraps errors", async () => {
      octokit.issues.createComment.mockRejectedValue(new Error("boom"));
      await expect(client.commentOnPR("acme/widgets", 7, "x")).rejects.toThrow(
        'GitHub commentOnPR failed for "acme/widgets"',
      );
    });
  });

  describe("getPRDiff", () => {
    it("returns the raw diff text", async () => {
      octokit.pulls.get.mockResolvedValue({ data: "diff --git a b" });
      await expect(client.getPRDiff("acme/widgets", 7)).resolves.toBe("diff --git a b");
    });

    it("wraps errors", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("not found"));
      await expect(client.getPRDiff("acme/widgets", 7)).rejects.toThrow(
        'GitHub getPRDiff failed for "acme/widgets"',
      );
    });
  });

  describe("markPRReady", () => {
    it("is a no-op when the PR is already non-draft", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: false } });
      await client.markPRReady("acme/widgets", 7);
      expect(octokit.graphql).not.toHaveBeenCalled();
    });

    it("marks a draft PR ready via the GraphQL mutation", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
      octokit.graphql.mockResolvedValue({});

      await client.markPRReady("acme/widgets", 7);

      expect(octokit.graphql).toHaveBeenCalledWith(expect.any(String), { prId: "node-1" });
    });

    it("wraps errors", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("boom"));
      await expect(client.markPRReady("acme/widgets", 7)).rejects.toThrow(
        'GitHub markPRReady failed for "acme/widgets"',
      );
    });
  });

  describe("listPRComments", () => {
    it("maps octokit comments to the PRComment shape, defaulting missing fields", async () => {
      octokit.issues.listComments.mockResolvedValue({
        data: [
          { id: 1, user: { login: "alice" }, body: "hi", created_at: "2026-01-01T00:00:00Z" },
          { id: 2, user: null, body: null, created_at: "2026-01-02T00:00:00Z" },
        ],
      });

      const comments = await client.listPRComments("acme/widgets", 7);
      expect(comments).toEqual([
        { id: "1", author: "alice", body: "hi", createdAt: "2026-01-01T00:00:00Z" },
        { id: "2", author: "unknown", body: "", createdAt: "2026-01-02T00:00:00Z" },
      ]);
    });

    it("wraps errors", async () => {
      octokit.issues.listComments.mockRejectedValue(new Error("boom"));
      await expect(client.listPRComments("acme/widgets", 7)).rejects.toThrow(
        'GitHub listPRComments failed for "acme/widgets"',
      );
    });
  });

  describe("createPRReviewComment", () => {
    it("creates a line-level review comment when line is provided", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 900 } });

      const id = await client.createPRReviewComment("acme/widgets", 7, "fix", "src/a.ts", 10);
      expect(id).toBe(900);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith(
        expect.objectContaining({ path: "src/a.ts", line: 10, side: "RIGHT", commit_id: "sha1" }),
      );
    });

    it("creates a file-level review comment when line is omitted", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 901 } });

      const id = await client.createPRReviewComment("acme/widgets", 7, "fix", "src/a.ts");
      expect(id).toBe(901);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith(
        expect.objectContaining({ path: "src/a.ts", subject_type: "file", commit_id: "sha1" }),
      );
      expect(octokit.pulls.createReviewComment).not.toHaveBeenCalledWith(
        expect.objectContaining({ line: expect.anything() }),
      );
    });

    it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      const lineErr = Object.assign(new Error("line not in diff"), { status: 422 });
      octokit.pulls.createReviewComment
        .mockRejectedValueOnce(lineErr)
        .mockResolvedValueOnce({ data: { id: 902 } });

      const id = await client.createPRReviewComment("acme/widgets", 7, "fix", "src/a.ts", 10);
      expect(id).toBe(902);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledTimes(2);
      expect(logger.warn).toHaveBeenCalled();
    });

    it("rethrows a non-422 error from the line-level attempt", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockRejectedValueOnce(new Error("server error"));

      await expect(
        client.createPRReviewComment("acme/widgets", 7, "fix", "src/a.ts", 10),
      ).rejects.toThrow('GitHub createPRReviewComment failed for "acme/widgets"');
    });

    it("returns 0 and logs a warning when the outer call 422s (file not in diff, no line)", async () => {
      const err = Object.assign(new Error("file not in diff"), { status: 422 });
      octokit.pulls.get.mockRejectedValue(err);

      const id = await client.createPRReviewComment("acme/widgets", 7, "fix", "src/a.ts");
      expect(id).toBe(0);
      expect(logger.warn).toHaveBeenCalled();
    });

    it("wraps a non-422 outer error", async () => {
      octokit.pulls.get.mockRejectedValue(new Error("boom"));
      await expect(
        client.createPRReviewComment("acme/widgets", 7, "fix", "src/a.ts"),
      ).rejects.toThrow('GitHub createPRReviewComment failed for "acme/widgets"');
    });
  });

  describe("replyToReviewComment", () => {
    it("posts a reply", async () => {
      octokit.pulls.createReplyForReviewComment.mockResolvedValue({});
      await client.replyToReviewComment("acme/widgets", 7, 900, "thanks");
      expect(octokit.pulls.createReplyForReviewComment).toHaveBeenCalledWith(
        expect.objectContaining({ comment_id: 900, body: "thanks" }),
      );
    });

    it("swallows errors and logs a warning instead of throwing", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue(new Error("boom"));
      await expect(
        client.replyToReviewComment("acme/widgets", 7, 900, "thanks"),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
    });

    it("stringifies a non-Error rejection in the warn log", async () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      octokit.pulls.createReplyForReviewComment.mockRejectedValue("nope");
      await expect(
        client.replyToReviewComment("acme/widgets", 7, 900, "thanks"),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ error: "nope" }),
        expect.any(String),
      );
    });
  });

  describe("submitPRReview", () => {
    it("submits a review with the given event", async () => {
      octokit.pulls.createReview.mockResolvedValue({});
      await client.submitPRReview("acme/widgets", 7, "lgtm", "APPROVE");
      expect(octokit.pulls.createReview).toHaveBeenCalledWith(
        expect.objectContaining({ event: "APPROVE", body: "lgtm" }),
      );
    });

    it("falls back to COMMENT when REQUEST_CHANGES is rejected for the author's own PR", async () => {
      octokit.pulls.createReview
        .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
        .mockResolvedValueOnce({});

      await client.submitPRReview("acme/widgets", 7, "needs work", "REQUEST_CHANGES");

      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(2);
      expect(octokit.pulls.createReview).toHaveBeenLastCalledWith(
        expect.objectContaining({ event: "COMMENT" }),
      );
    });

    it("wraps other errors", async () => {
      octokit.pulls.createReview.mockRejectedValue(new Error("boom"));
      await expect(
        client.submitPRReview("acme/widgets", 7, "x", "COMMENT"),
      ).rejects.toThrow('GitHub submitPRReview failed for "acme/widgets"');
    });

    it("wraps a non-Error rejection", async () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      octokit.pulls.createReview.mockRejectedValue("nope");
      await expect(
        client.submitPRReview("acme/widgets", 7, "x", "COMMENT"),
      ).rejects.toThrow(/GitHub submitPRReview failed for "acme\/widgets".*nope/);
    });
  });
});
