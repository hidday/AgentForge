import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("resolves verifyRepoAccess without throwing regardless of repo", async () => {
    const client = new MockGitHubClient();

    await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
  });

  it("always returns 'main' as the default branch", async () => {
    const client = new MockGitHubClient();

    await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("main");
  });

  describe("createBranch", () => {
    it("records the created branch name, retrievable via getCreatedBranches", async () => {
      const client = new MockGitHubClient();

      await client.createBranch("acme/repo", "feature/one");
      await client.createBranch("acme/repo", "feature/two");

      expect(client.getCreatedBranches()).toEqual(["feature/one", "feature/two"]);
    });

    it("returns a copy, so mutating the result does not affect internal state", async () => {
      const client = new MockGitHubClient();
      await client.createBranch("acme/repo", "feature/one");

      const branches = client.getCreatedBranches();
      branches.push("mutated");

      expect(client.getCreatedBranches()).toEqual(["feature/one"]);
    });
  });

  describe("createDraftPR", () => {
    it("creates a PR starting at number 100 and increments on subsequent calls", async () => {
      const client = new MockGitHubClient();

      const first = await client.createDraftPR("acme/repo", "head1", "main", "Title 1", "Body 1");
      const second = await client.createDraftPR("acme/repo", "head2", "main", "Title 2", "Body 2");

      expect(first).toBe(100);
      expect(second).toBe(101);
    });

    it("stores the PR as a draft, retrievable via getCreatedPRs", async () => {
      const client = new MockGitHubClient();

      const prNumber = await client.createDraftPR("acme/repo", "head1", "main", "My PR", "Body");

      const prs = client.getCreatedPRs();
      expect(prs.get(prNumber)).toEqual({
        repo: "acme/repo",
        head: "head1",
        title: "My PR",
        draft: true,
      });
    });
  });

  it("commentOnPR resolves without throwing and does not affect PR state", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/repo", "head", "main", "My PR", "Body");

    await expect(client.commentOnPR("acme/repo", prNumber, "nice work")).resolves.toBeUndefined();

    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(true);
  });

  it("getPRDiff returns a non-empty unified diff string", async () => {
    const client = new MockGitHubClient();

    const diff = await client.getPRDiff("acme/repo", 100);

    expect(diff).toContain("diff --git");
    expect(diff).toContain("+++ b/src/handler.ts");
  });

  describe("markPRReady", () => {
    it("flips an existing PR's draft flag to false", async () => {
      const client = new MockGitHubClient();
      const prNumber = await client.createDraftPR("acme/repo", "head1", "main", "My PR", "Body");

      await client.markPRReady("acme/repo", prNumber);

      expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
    });

    it("is a no-op when the PR does not exist", async () => {
      const client = new MockGitHubClient();

      await expect(client.markPRReady("acme/repo", 999)).resolves.toBeUndefined();
    });
  });

  it("listPRComments always resolves to an empty array", async () => {
    const client = new MockGitHubClient();
    await client.commentOnPR("acme/repo", 100, "a comment");

    await expect(client.listPRComments("acme/repo", 100)).resolves.toEqual([]);
  });

  describe("createPRReviewComment", () => {
    it("returns incrementing comment ids starting at 1000", async () => {
      const client = new MockGitHubClient();

      const first = await client.createPRReviewComment("acme/repo", 100, "nit", "src/a.ts", 10);
      const second = await client.createPRReviewComment("acme/repo", 100, "nit2", "src/b.ts");

      expect(first).toBe(1000);
      expect(second).toBe(1001);
    });

    it("resolves without throwing whether or not a line is given", async () => {
      const client = new MockGitHubClient();

      await expect(
        client.createPRReviewComment("acme/repo", 100, "fix this", "src/a.ts", 10),
      ).resolves.toBe(1000);
      await expect(
        client.createPRReviewComment("acme/repo", 100, "fix that", "src/b.ts"),
      ).resolves.toBe(1001);
    });
  });

  it("replyToReviewComment resolves without throwing", async () => {
    const client = new MockGitHubClient();

    await expect(
      client.replyToReviewComment("acme/repo", 100, 1000, "thanks"),
    ).resolves.toBeUndefined();
  });

  it("submitPRReview resolves without throwing for any review event", async () => {
    const client = new MockGitHubClient();

    await expect(
      client.submitPRReview("acme/repo", 100, "lgtm", "APPROVE"),
    ).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/repo", 100, "needs work", "REQUEST_CHANGES"),
    ).resolves.toBeUndefined();
  });
});
