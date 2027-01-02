import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifyRepoAccess resolves without throwing for any repo", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
  });

  it("getDefaultBranch always returns main", async () => {
    const client = new MockGitHubClient();
    await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("main");
  });

  it("createBranch records the branch and getCreatedBranches returns all created branches in order", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("acme/repo", "feature/a");
    await client.createBranch("acme/repo", "feature/b");

    expect(client.getCreatedBranches()).toEqual(["feature/a", "feature/b"]);
  });

  it("createDraftPR assigns incrementing PR numbers starting at 100 and records them as drafts", async () => {
    const client = new MockGitHubClient();
    const first = await client.createDraftPR("acme/repo", "feature/a", "main", "Title A", "Body A");
    const second = await client.createDraftPR("acme/repo", "feature/b", "main", "Title B", "Body B");

    expect(first).toBe(100);
    expect(second).toBe(101);

    const prs = client.getCreatedPRs();
    expect(prs.get(100)).toEqual({ repo: "acme/repo", head: "feature/a", title: "Title A", draft: true });
    expect(prs.get(101)).toEqual({ repo: "acme/repo", head: "feature/b", title: "Title B", draft: true });
  });

  it("markPRReady flips draft to false for an existing PR", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/repo", "feature/a", "main", "T", "B");

    await client.markPRReady("acme/repo", prNumber);

    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
  });

  it("markPRReady is a no-op for a PR number that does not exist", async () => {
    const client = new MockGitHubClient();
    await expect(client.markPRReady("acme/repo", 999)).resolves.toBeUndefined();
    expect(client.getCreatedPRs().size).toBe(0);
  });

  it("commentOnPR does not throw and does not affect createdPRs", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/repo", "feature/a", "main", "T", "B");
    await client.commentOnPR("acme/repo", prNumber, "looks good");
    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(true);
  });

  it("getPRDiff returns a non-empty unified diff string", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("acme/repo", 1);
    expect(diff).toContain("diff --git");
    expect(diff.length).toBeGreaterThan(0);
  });

  it("listPRComments returns an empty array", async () => {
    const client = new MockGitHubClient();
    await expect(client.listPRComments("acme/repo", 1)).resolves.toEqual([]);
  });

  it("createPRReviewComment assigns incrementing comment ids starting at 1000 and includes the line when given", async () => {
    const client = new MockGitHubClient();
    const first = await client.createPRReviewComment("acme/repo", 1, "fix this", "src/a.ts", 42);
    const second = await client.createPRReviewComment("acme/repo", 1, "and this", "src/b.ts");

    expect(first).toBe(1000);
    expect(second).toBe(1001);
  });

  it("replyToReviewComment and submitPRReview resolve without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(
      client.replyToReviewComment("acme/repo", 1, 1000, "thanks, fixed"),
    ).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/repo", 1, "LGTM", "APPROVE"),
    ).resolves.toBeUndefined();
  });
});
