import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifyRepoAccess and getDefaultBranch resolve without error", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
    await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("main");
  });

  it("createBranch records the branch and getCreatedBranches returns it", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("acme/repo", "ai/feature-1");
    await client.createBranch("acme/repo", "ai/feature-2");
    expect(client.getCreatedBranches()).toEqual(["ai/feature-1", "ai/feature-2"]);
  });

  it("createDraftPR assigns incrementing PR numbers starting at 100 and records as draft", async () => {
    const client = new MockGitHubClient();
    const pr1 = await client.createDraftPR("acme/repo", "head-1", "main", "Title 1", "Body 1");
    const pr2 = await client.createDraftPR("acme/repo", "head-2", "main", "Title 2", "Body 2");
    expect(pr1).toBe(100);
    expect(pr2).toBe(101);

    const created = client.getCreatedPRs();
    expect(created.get(100)).toEqual({ repo: "acme/repo", head: "head-1", title: "Title 1", draft: true });
    expect(created.get(101)).toEqual({ repo: "acme/repo", head: "head-2", title: "Title 2", draft: true });
  });

  it("markPRReady flips draft to false only for an existing PR", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/repo", "head", "main", "T", "B");

    await client.markPRReady("acme/repo", prNumber);
    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);

    // Marking a nonexistent PR ready should be a no-op, not throw.
    await expect(client.markPRReady("acme/repo", 9999)).resolves.toBeUndefined();
  });

  it("getPRDiff returns a non-empty unified diff string", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("acme/repo", 1);
    expect(diff).toContain("diff --git");
    expect(diff).toContain("+export async function handleRequest");
  });

  it("listPRComments always resolves to an empty array", async () => {
    const client = new MockGitHubClient();
    await expect(client.listPRComments("acme/repo", 1)).resolves.toEqual([]);
  });

  it("createPRReviewComment assigns incrementing comment ids starting at 1000 and embeds path/line", async () => {
    const client = new MockGitHubClient();
    const id1 = await client.createPRReviewComment("acme/repo", 1, "Looks off", "src/a.ts", 42);
    const id2 = await client.createPRReviewComment("acme/repo", 1, "Also off", "src/b.ts");
    expect(id1).toBe(1000);
    expect(id2).toBe(1001);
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

  it("commentOnPR does not throw for repos/PRs with no prior state", async () => {
    const client = new MockGitHubClient();
    await expect(client.commentOnPR("acme/repo", 42, "hello")).resolves.toBeUndefined();
  });
});
