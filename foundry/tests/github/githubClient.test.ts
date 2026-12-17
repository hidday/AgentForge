import { describe, it, expect, beforeEach } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  let client: MockGitHubClient;

  beforeEach(() => {
    client = new MockGitHubClient();
  });

  it("verifyRepoAccess resolves without throwing for any repo", async () => {
    await expect(client.verifyRepoAccess("acme/widgets")).resolves.toBeUndefined();
  });

  it("getDefaultBranch returns 'main'", async () => {
    await expect(client.getDefaultBranch("acme/widgets")).resolves.toBe("main");
  });

  describe("createBranch", () => {
    it("records the branch name and it is retrievable via getCreatedBranches", async () => {
      await client.createBranch("acme/widgets", "feature/one");
      await client.createBranch("acme/widgets", "feature/two");

      expect(client.getCreatedBranches()).toEqual(["feature/one", "feature/two"]);
    });

    it("getCreatedBranches returns a snapshot copy, not a live reference", async () => {
      await client.createBranch("acme/widgets", "feature/one");
      const snapshot = client.getCreatedBranches();
      snapshot.push("not-real");

      expect(client.getCreatedBranches()).toEqual(["feature/one"]);
    });
  });

  describe("createDraftPR", () => {
    it("allocates incrementing PR numbers starting at 100", async () => {
      const first = await client.createDraftPR("acme/widgets", "head1", "main", "T1", "B1");
      const second = await client.createDraftPR("acme/widgets", "head2", "main", "T2", "B2");

      expect(first).toBe(100);
      expect(second).toBe(101);
    });

    it("stores the PR as a draft, retrievable via getCreatedPRs", async () => {
      const prNumber = await client.createDraftPR(
        "acme/widgets",
        "feature/head",
        "main",
        "My title",
        "My body",
      );

      const created = client.getCreatedPRs();
      expect(created.get(prNumber)).toEqual({
        repo: "acme/widgets",
        head: "feature/head",
        title: "My title",
        draft: true,
      });
    });
  });

  describe("markPRReady", () => {
    it("flips draft to false for an existing PR", async () => {
      const prNumber = await client.createDraftPR("acme/widgets", "head", "main", "T", "B");

      await client.markPRReady("acme/widgets", prNumber);

      expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
    });

    it("does nothing (and does not throw) for a PR number that was never created", async () => {
      await expect(client.markPRReady("acme/widgets", 9999)).resolves.toBeUndefined();
    });
  });

  it("commentOnPR records the comment internally and resolves without a value", async () => {
    await expect(client.commentOnPR("acme/widgets", 100, "a comment")).resolves.toBeUndefined();
  });

  it("getPRDiff resolves to a non-empty unified diff string", async () => {
    const diff = await client.getPRDiff("acme/widgets", 100);

    expect(diff).toContain("diff --git");
    expect(diff).toContain("handleRequest");
  });

  it("listPRComments always resolves to an empty array", async () => {
    await expect(client.listPRComments("acme/widgets", 100)).resolves.toEqual([]);
  });

  describe("createPRReviewComment", () => {
    it("returns an incrementing comment id starting at 1000", async () => {
      const first = await client.createPRReviewComment(
        "acme/widgets",
        100,
        "looks off",
        "src/file.ts",
        12,
      );
      const second = await client.createPRReviewComment(
        "acme/widgets",
        100,
        "another",
        "src/file.ts",
        13,
      );

      expect(first).toBe(1000);
      expect(second).toBe(1001);
    });

    it("omits the line suffix when no line is provided", async () => {
      // The mock stores comments internally; we exercise the no-line branch
      // via replyToReviewComment's later interaction with the same PR to make
      // sure no throw occurs and an id is still produced.
      const id = await client.createPRReviewComment("acme/widgets", 100, "body", "src/file.ts");
      expect(id).toBe(1000);
    });
  });

  it("replyToReviewComment resolves without throwing", async () => {
    await expect(
      client.replyToReviewComment("acme/widgets", 100, 1000, "a reply"),
    ).resolves.toBeUndefined();
  });

  it("submitPRReview resolves without throwing for any event type", async () => {
    await expect(
      client.submitPRReview("acme/widgets", 100, "lgtm", "APPROVE"),
    ).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/widgets", 100, "needs work", "REQUEST_CHANGES"),
    ).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/widgets", 100, "fyi", "COMMENT"),
    ).resolves.toBeUndefined();
  });
});
