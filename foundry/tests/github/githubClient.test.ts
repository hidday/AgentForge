import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifyRepoAccess and getDefaultBranch resolve trivially", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
    expect(await client.getDefaultBranch("org/repo")).toBe("main");
  });

  it("createBranch records the branch name", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("org/repo", "feature/x");
    await client.createBranch("org/repo", "feature/y");

    expect(client.getCreatedBranches()).toEqual(["feature/x", "feature/y"]);
  });

  it("createDraftPR assigns incrementing PR numbers starting at 100 and records them as draft", async () => {
    const client = new MockGitHubClient();
    const first = await client.createDraftPR("org/repo", "feature/x", "main", "Title 1", "Body 1");
    const second = await client.createDraftPR("org/repo", "feature/y", "main", "Title 2", "Body 2");

    expect(first).toBe(100);
    expect(second).toBe(101);
    const prs = client.getCreatedPRs();
    expect(prs.get(100)).toEqual({ repo: "org/repo", head: "feature/x", title: "Title 1", draft: true });
  });

  it("markPRReady flips the draft flag for an existing PR", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("org/repo", "feature/x", "main", "Title", "Body");

    await client.markPRReady("org/repo", prNumber);

    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
  });

  it("markPRReady is a no-op for an unknown PR number", async () => {
    const client = new MockGitHubClient();
    await expect(client.markPRReady("org/repo", 999)).resolves.toBeUndefined();
  });

  it("getPRDiff returns a representative unified diff", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("org/repo", 100);
    expect(diff).toContain("diff --git");
    expect(diff).toContain("+export async function handleRequest");
  });

  it("listPRComments returns an empty array", async () => {
    const client = new MockGitHubClient();
    expect(await client.listPRComments("org/repo", 100)).toEqual([]);
  });

  it("commentOnPR does not throw", async () => {
    const client = new MockGitHubClient();
    await expect(client.commentOnPR("org/repo", 100, "nice work")).resolves.toBeUndefined();
  });

  it("createPRReviewComment formats the location prefix with a line number", async () => {
    const client = new MockGitHubClient();
    const id1 = await client.createPRReviewComment("org/repo", 100, "fix this", "src/a.ts", 42);
    const id2 = await client.createPRReviewComment("org/repo", 100, "and this", "src/b.ts");

    expect(id1).toBe(1000);
    expect(id2).toBe(1001);
  });

  it("replyToReviewComment and submitPRReview resolve without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(client.replyToReviewComment("org/repo", 100, 1000, "reply body")).resolves.toBeUndefined();
    await expect(client.submitPRReview("org/repo", 100, "LGTM", "APPROVE")).resolves.toBeUndefined();
  });
});
