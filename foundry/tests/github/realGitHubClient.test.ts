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

// RealGitHubClient talks to GitHub exclusively through an injected `octokit`
// instance (constructed internally from `new Octokit(...)`). Rather than
// mocking the `@octokit/rest` module, we follow the same pattern used for
// RealLinearClient's SDK: construct the client normally (the Octokit
// constructor itself performs no network I/O) and then replace the private
// `octokit` field with a fully-controlled fake, so no real HTTP call can
// ever be made.
function makeFakeOctokit() {
  return {
    repos: {
      get: vi.fn(),
    },
    git: {
      getRef: vi.fn(),
      createRef: vi.fn(),
    },
    pulls: {
      create: vi.fn(),
      list: vi.fn(),
      get: vi.fn(),
      createReviewComment: vi.fn(),
      createReplyForReviewComment: vi.fn(),
      createReview: vi.fn(),
    },
    issues: {
      createComment: vi.fn(),
      listComments: vi.fn(),
    },
    graphql: vi.fn(),
  };
}

type FakeOctokit = ReturnType<typeof makeFakeOctokit>;

function injectOctokit(client: RealGitHubClient, fake: FakeOctokit): void {
  (client as unknown as { octokit: FakeOctokit }).octokit = fake;
}

function httpError(status: number, message = "boom"): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("RealGitHubClient", () => {
  let octokit: FakeOctokit;
  let logger: ReturnType<typeof makeLogger>;
  let client: RealGitHubClient;

  beforeEach(() => {
    octokit = makeFakeOctokit();
    logger = makeLogger();
    client = new RealGitHubClient("fake-token", logger as never);
    injectOctokit(client, octokit);
  });

  describe("repo format validation", () => {
    it("throws for a repo string without a slash, before making any HTTP call", async () => {
      await expect(client.verifyRepoAccess("not-a-valid-repo")).rejects.toThrow(
        /Invalid repo format/,
      );
      expect(octokit.repos.get).not.toHaveBeenCalled();
    });
  });

  describe("verifyRepoAccess", () => {
    it("resolves and logs debug on success", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });

      await expect(client.verifyRepoAccess("acme/widgets")).resolves.toBeUndefined();

      expect(octokit.repos.get).toHaveBeenCalledWith({ owner: "acme", repo: "widgets" });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("throws a descriptive error on failure", async () => {
      octokit.repos.get.mockRejectedValue(httpError(404, "Not Found"));

      await expect(client.verifyRepoAccess("acme/widgets")).rejects.toThrow(
        /cannot access repo "acme\/widgets".*Not Found/s,
      );
    });

    it("stringifies a non-Error rejection instead of reading .message off it", async () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      octokit.repos.get.mockRejectedValue("a plain string failure");

      await expect(client.verifyRepoAccess("acme/widgets")).rejects.toThrow(
        /Original: a plain string failure/,
      );
    });
  });

  describe("getDefaultBranch", () => {
    it("returns the repo's default branch", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "develop" } });

      await expect(client.getDefaultBranch("acme/widgets")).resolves.toBe("develop");
    });

    it("wraps the error on failure", async () => {
      octokit.repos.get.mockRejectedValue(httpError(500, "server error"));

      await expect(client.getDefaultBranch("acme/widgets")).rejects.toThrow(
        /GitHub getDefaultBranch failed for "acme\/widgets".*server error/s,
      );
    });

    it("wraps a non-Error rejection via wrapError's String() fallback", async () => {
      octokit.repos.get.mockRejectedValue({ weird: "failure" });

      await expect(client.getDefaultBranch("acme/widgets")).rejects.toThrow(
        /GitHub getDefaultBranch failed for "acme\/widgets".*\[object Object\]/s,
      );
    });
  });

  describe("createBranch", () => {
    it("creates a new ref from the default branch's sha", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "sha123" } } });
      octokit.git.createRef.mockResolvedValue({});

      await expect(client.createBranch("acme/widgets", "feature/x")).resolves.toBeUndefined();

      expect(octokit.git.getRef).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        ref: "heads/main",
      });
      expect(octokit.git.createRef).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        ref: "refs/heads/feature/x",
        sha: "sha123",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("treats a 422 as 'branch already exists' and resolves without throwing", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockResolvedValue({ data: { object: { sha: "sha123" } } });
      octokit.git.createRef.mockRejectedValue(httpError(422, "Reference already exists"));

      await expect(client.createBranch("acme/widgets", "feature/x")).resolves.toBeUndefined();
      expect(logger.info).toHaveBeenCalled();
    });

    it("wraps and rethrows a non-422 error", async () => {
      octokit.repos.get.mockResolvedValue({ data: { default_branch: "main" } });
      octokit.git.getRef.mockRejectedValue(httpError(500, "network blip"));

      await expect(client.createBranch("acme/widgets", "feature/x")).rejects.toThrow(
        /GitHub createBranch failed for "acme\/widgets".*network blip/s,
      );
    });
  });

  describe("createDraftPR", () => {
    it("returns the new PR number on success", async () => {
      octokit.pulls.create.mockResolvedValue({ data: { number: 42 } });

      const num = await client.createDraftPR("acme/widgets", "head", "main", "Title", "Body");

      expect(num).toBe(42);
      expect(octokit.pulls.create).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        head: "head",
        base: "main",
        title: "Title",
        body: "Body",
        draft: true,
      });
    });

    it("throws a wrapped error for a 422 field-validation failure", async () => {
      octokit.pulls.create.mockRejectedValue(
        httpError(422, 'Validation Failed: {"code":"invalid","field":"base"}'),
      );

      await expect(
        client.createDraftPR("acme/widgets", "head", "bogus-base", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
      expect(logger.error).toHaveBeenCalled();
      expect(octokit.pulls.list).not.toHaveBeenCalled();
    });

    it("looks up and returns the existing open PR when one already exists for the head branch", async () => {
      octokit.pulls.create.mockRejectedValue(httpError(422, "A pull request already exists"));
      octokit.pulls.list.mockResolvedValue({ data: [{ number: 77 }] });

      const num = await client.createDraftPR("acme/widgets", "head", "main", "Title", "Body");

      expect(num).toBe(77);
      expect(octokit.pulls.list).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        head: "acme:head",
        base: "main",
        state: "open",
      });
    });

    it("throws a wrapped error when a 422 is not field validation and no existing PR is found", async () => {
      octokit.pulls.create.mockRejectedValue(httpError(422, "A pull request already exists"));
      octokit.pulls.list.mockResolvedValue({ data: [] });

      await expect(
        client.createDraftPR("acme/widgets", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
    });

    it("throws a wrapped error for a non-422 failure", async () => {
      octokit.pulls.create.mockRejectedValue(httpError(500, "server error"));

      await expect(
        client.createDraftPR("acme/widgets", "head", "main", "Title", "Body"),
      ).rejects.toThrow(/GitHub createDraftPR failed/);
    });

    it("treats a 422 whose rejection is not an Error instance as 'PR already exists', via String() fallback", async () => {
      const nonError = { status: 422 };
      octokit.pulls.create.mockRejectedValue(nonError);
      octokit.pulls.list.mockResolvedValue({ data: [{ number: 88 }] });

      const num = await client.createDraftPR("acme/widgets", "head", "main", "Title", "Body");

      expect(num).toBe(88);
    });
  });

  describe("commentOnPR", () => {
    it("posts the comment on success", async () => {
      octokit.issues.createComment.mockResolvedValue({});

      await expect(
        client.commentOnPR("acme/widgets", 10, "hello there"),
      ).resolves.toBeUndefined();

      expect(octokit.issues.createComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        issue_number: 10,
        body: "hello there",
      });
    });

    it("wraps and rethrows on failure", async () => {
      octokit.issues.createComment.mockRejectedValue(httpError(403, "forbidden"));

      await expect(client.commentOnPR("acme/widgets", 10, "hi")).rejects.toThrow(
        /GitHub commentOnPR failed for "acme\/widgets".*forbidden/s,
      );
    });
  });

  describe("getPRDiff", () => {
    it("returns the raw diff text on success", async () => {
      octokit.pulls.get.mockResolvedValue({ data: "diff --git a/x b/x" });

      await expect(client.getPRDiff("acme/widgets", 10)).resolves.toBe("diff --git a/x b/x");
      expect(octokit.pulls.get).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        pull_number: 10,
        mediaType: { format: "diff" },
      });
    });

    it("wraps and rethrows on failure", async () => {
      octokit.pulls.get.mockRejectedValue(httpError(404, "not found"));

      await expect(client.getPRDiff("acme/widgets", 10)).rejects.toThrow(
        /GitHub getPRDiff failed for "acme\/widgets".*not found/s,
      );
    });
  });

  describe("markPRReady", () => {
    it("does nothing when the PR is already not a draft", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: false, node_id: "node-1" } });

      await expect(client.markPRReady("acme/widgets", 10)).resolves.toBeUndefined();
      expect(octokit.graphql).not.toHaveBeenCalled();
    });

    it("marks a draft PR ready via the GraphQL mutation", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { draft: true, node_id: "node-1" } });
      octokit.graphql.mockResolvedValue({ markPullRequestReadyForReview: { pullRequest: {} } });

      await expect(client.markPRReady("acme/widgets", 10)).resolves.toBeUndefined();
      expect(octokit.graphql).toHaveBeenCalledWith(expect.stringContaining("markPullRequestReadyForReview"), {
        prId: "node-1",
      });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("wraps and rethrows on failure", async () => {
      octokit.pulls.get.mockRejectedValue(httpError(404, "not found"));

      await expect(client.markPRReady("acme/widgets", 10)).rejects.toThrow(
        /GitHub markPRReady failed for "acme\/widgets".*not found/s,
      );
    });
  });

  describe("listPRComments", () => {
    it("maps comments to the PRComment shape, defaulting missing fields", async () => {
      octokit.issues.listComments.mockResolvedValue({
        data: [
          { id: 1, user: { login: "alice" }, body: "hi", created_at: "2024-01-01T00:00:00Z" },
          { id: 2, user: null, body: null, created_at: "2024-01-02T00:00:00Z" },
        ],
      });

      const comments = await client.listPRComments("acme/widgets", 10);

      expect(comments).toEqual([
        { id: "1", author: "alice", body: "hi", createdAt: "2024-01-01T00:00:00Z" },
        { id: "2", author: "unknown", body: "", createdAt: "2024-01-02T00:00:00Z" },
      ]);
    });

    it("wraps and rethrows on failure", async () => {
      octokit.issues.listComments.mockRejectedValue(httpError(500, "boom"));

      await expect(client.listPRComments("acme/widgets", 10)).rejects.toThrow(
        /GitHub listPRComments failed for "acme\/widgets"/,
      );
    });
  });

  describe("createPRReviewComment", () => {
    it("creates a line-level comment when a line is given", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 501 } });

      const id = await client.createPRReviewComment(
        "acme/widgets",
        10,
        "fix this",
        "src/a.ts",
        5,
      );

      expect(id).toBe(501);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        pull_number: 10,
        body: "fix this",
        path: "src/a.ts",
        line: 5,
        side: "RIGHT",
        commit_id: "sha1",
      });
    });

    it("falls back to a file-level comment when the line is not in the diff (422)", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment
        .mockRejectedValueOnce(httpError(422, "line not in diff"))
        .mockResolvedValueOnce({ data: { id: 502 } });

      const id = await client.createPRReviewComment(
        "acme/widgets",
        10,
        "fix this",
        "src/a.ts",
        5,
      );

      expect(id).toBe(502);
      expect(octokit.pulls.createReviewComment).toHaveBeenLastCalledWith({
        owner: "acme",
        repo: "widgets",
        pull_number: 10,
        body: "*(line 5)* fix this",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
      expect(logger.warn).toHaveBeenCalled();
    });

    it("rethrows a non-422 line-level failure, wrapped by the outer handler", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockRejectedValue(httpError(500, "server error"));

      await expect(
        client.createPRReviewComment("acme/widgets", 10, "fix this", "src/a.ts", 5),
      ).rejects.toThrow(/GitHub createPRReviewComment failed/);
    });

    it("creates a file-level comment when no line is given", async () => {
      octokit.pulls.get.mockResolvedValue({ data: { head: { sha: "sha1" } } });
      octokit.pulls.createReviewComment.mockResolvedValue({ data: { id: 503 } });

      const id = await client.createPRReviewComment("acme/widgets", 10, "general note", "src/a.ts");

      expect(id).toBe(503);
      expect(octokit.pulls.createReviewComment).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        pull_number: 10,
        body: "general note",
        path: "src/a.ts",
        subject_type: "file",
        commit_id: "sha1",
      });
    });

    it("returns 0 and logs a warning when the outer call fails with 422 (file not in diff)", async () => {
      octokit.pulls.get.mockRejectedValue(httpError(422, "file not in diff"));

      const id = await client.createPRReviewComment("acme/widgets", 10, "note", "src/missing.ts");

      expect(id).toBe(0);
      expect(logger.warn).toHaveBeenCalled();
    });

    it("wraps and rethrows a non-422 outer failure", async () => {
      octokit.pulls.get.mockRejectedValue(httpError(500, "server error"));

      await expect(
        client.createPRReviewComment("acme/widgets", 10, "note", "src/a.ts"),
      ).rejects.toThrow(/GitHub createPRReviewComment failed/);
    });
  });

  describe("replyToReviewComment", () => {
    it("resolves and logs debug on success", async () => {
      octokit.pulls.createReplyForReviewComment.mockResolvedValue({});

      await expect(
        client.replyToReviewComment("acme/widgets", 10, 501, "reply body"),
      ).resolves.toBeUndefined();
      expect(logger.debug).toHaveBeenCalled();
    });

    it("swallows the error and logs a warning instead of throwing", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue(httpError(404, "not found"));

      await expect(
        client.replyToReviewComment("acme/widgets", 10, 501, "reply body"),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
    });

    it("stringifies a non-Error rejection in the warning log instead of throwing", async () => {
      octokit.pulls.createReplyForReviewComment.mockRejectedValue("not an Error instance");

      await expect(
        client.replyToReviewComment("acme/widgets", 10, 501, "reply body"),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ error: "not an Error instance" }),
        expect.any(String),
      );
    });
  });

  describe("submitPRReview", () => {
    it("submits a review with the given event on success", async () => {
      octokit.pulls.createReview.mockResolvedValue({});

      await expect(
        client.submitPRReview("acme/widgets", 10, "lgtm", "APPROVE"),
      ).resolves.toBeUndefined();
      expect(octokit.pulls.createReview).toHaveBeenCalledWith({
        owner: "acme",
        repo: "widgets",
        pull_number: 10,
        body: "lgtm",
        event: "APPROVE",
      });
    });

    it("falls back to COMMENT when requesting changes on one's own PR", async () => {
      octokit.pulls.createReview
        .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
        .mockResolvedValueOnce({});

      await expect(
        client.submitPRReview("acme/widgets", 10, "needs work", "REQUEST_CHANGES"),
      ).resolves.toBeUndefined();

      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(2);
      expect(octokit.pulls.createReview).toHaveBeenLastCalledWith({
        owner: "acme",
        repo: "widgets",
        pull_number: 10,
        body: "needs work",
        event: "COMMENT",
      });
    });

    it("does not fall back and rethrows (wrapped) when the event is already COMMENT", async () => {
      octokit.pulls.createReview.mockRejectedValue(
        new Error("Can not request changes on your own pull request"),
      );

      await expect(
        client.submitPRReview("acme/widgets", 10, "fyi", "COMMENT"),
      ).rejects.toThrow(/GitHub submitPRReview failed/);
      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(1);
    });

    it("wraps and rethrows an unrelated failure", async () => {
      octokit.pulls.createReview.mockRejectedValue(new Error("server error"));

      await expect(
        client.submitPRReview("acme/widgets", 10, "lgtm", "APPROVE"),
      ).rejects.toThrow(/GitHub submitPRReview failed/);
    });

    it("wraps a non-Error rejection via its String() fallback instead of the own-PR regex", async () => {
      octokit.pulls.createReview.mockRejectedValue({ reason: "mysterious" });

      await expect(
        client.submitPRReview("acme/widgets", 10, "needs work", "REQUEST_CHANGES"),
      ).rejects.toThrow(/GitHub submitPRReview failed/);
      expect(octokit.pulls.createReview).toHaveBeenCalledTimes(1);
    });
  });
});
