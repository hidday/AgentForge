import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("has no branches or PRs initially", () => {
    const client = new MockGitHubClient();
    expect(client.getCreatedBranches()).toEqual([]);
    expect(client.getCreatedPRs()).toEqual(new Map());
  });

  it("verifyRepoAccess resolves without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
  });

  it("getDefaultBranch always returns main", async () => {
    const client = new MockGitHubClient();
    await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("main");
  });

  it("createBranch records the branch name", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("acme/repo", "feature/foo");
    await client.createBranch("acme/repo", "feature/bar");
    expect(client.getCreatedBranches()).toEqual(["feature/foo", "feature/bar"]);
  });

  it("createDraftPR assigns incrementing PR numbers starting at 100", async () => {
    const client = new MockGitHubClient();
    const first = await client.createDraftPR("acme/repo", "head1", "main", "Title 1", "Body 1");
    const second = await client.createDraftPR("acme/repo", "head2", "main", "Title 2", "Body 2");

    expect(first).toBe(100);
    expect(second).toBe(101);

    const prs = client.getCreatedPRs();
    expect(prs.get(100)).toEqual({ repo: "acme/repo", head: "head1", title: "Title 1", draft: true });
    expect(prs.get(101)).toEqual({ repo: "acme/repo", head: "head2", title: "Title 2", draft: true });
  });

  it("commentOnPR does not throw", async () => {
    const client = new MockGitHubClient();
    await expect(client.commentOnPR("acme/repo", 100, "hello")).resolves.toBeUndefined();
  });

  it("getPRDiff returns a non-empty fixture diff", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("acme/repo", 100);
    expect(diff).toContain("diff --git");
    expect(diff).toContain("handleRequest");
  });

  it("markPRReady flips draft to false for an existing PR", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/repo", "head1", "main", "Title", "Body");
    await client.markPRReady("acme/repo", prNumber);

    const prs = client.getCreatedPRs();
    expect(prs.get(prNumber)?.draft).toBe(false);
  });

  it("markPRReady is a no-op when the PR does not exist", async () => {
    const client = new MockGitHubClient();
    await expect(client.markPRReady("acme/repo", 9999)).resolves.toBeUndefined();
    expect(client.getCreatedPRs().size).toBe(0);
  });

  it("listPRComments always returns an empty array", async () => {
    const client = new MockGitHubClient();
    await expect(client.listPRComments("acme/repo", 100)).resolves.toEqual([]);
  });

  it("createPRReviewComment returns incrementing comment ids starting at 1000", async () => {
    const client = new MockGitHubClient();
    const id1 = await client.createPRReviewComment("acme/repo", 100, "body1", "src/a.ts", 5);
    const id2 = await client.createPRReviewComment("acme/repo", 100, "body2", "src/b.ts");

    expect(id1).toBe(1000);
    expect(id2).toBe(1001);
  });

  it("replyToReviewComment resolves without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(
      client.replyToReviewComment("acme/repo", 100, 1000, "reply body"),
    ).resolves.toBeUndefined();
  });

  it("submitPRReview resolves without throwing for any event type", async () => {
    const client = new MockGitHubClient();
    await expect(
      client.submitPRReview("acme/repo", 100, "review body", "APPROVE"),
    ).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/repo", 100, "review body", "REQUEST_CHANGES"),
    ).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/repo", 100, "review body", "COMMENT"),
    ).resolves.toBeUndefined();
  });
});
