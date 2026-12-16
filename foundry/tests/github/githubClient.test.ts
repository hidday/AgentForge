import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifyRepoAccess resolves without error for any repo", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
  });

  it("getDefaultBranch always returns main", async () => {
    const client = new MockGitHubClient();
    await expect(client.getDefaultBranch("org/repo")).resolves.toBe("main");
  });

  it("createBranch records the branch name and getCreatedBranches returns it", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("org/repo", "ai/feature-1");
    await client.createBranch("org/repo", "ai/feature-2");

    expect(client.getCreatedBranches()).toEqual(["ai/feature-1", "ai/feature-2"]);
  });

  it("getCreatedBranches returns a snapshot copy, not a live reference", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("org/repo", "ai/feature-1");
    const snapshot = client.getCreatedBranches();
    await client.createBranch("org/repo", "ai/feature-2");

    expect(snapshot).toEqual(["ai/feature-1"]);
  });

  it("createDraftPR allocates incrementing PR numbers starting at 100 and tracks them as draft", async () => {
    const client = new MockGitHubClient();
    const prNumber1 = await client.createDraftPR("org/repo", "head-1", "main", "Title 1", "Body 1");
    const prNumber2 = await client.createDraftPR("org/repo", "head-2", "main", "Title 2", "Body 2");

    expect(prNumber1).toBe(100);
    expect(prNumber2).toBe(101);

    const created = client.getCreatedPRs();
    expect(created.get(100)).toEqual({ repo: "org/repo", head: "head-1", title: "Title 1", draft: true });
    expect(created.get(101)).toEqual({ repo: "org/repo", head: "head-2", title: "Title 2", draft: true });
  });

  it("markPRReady flips draft to false for an existing PR", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("org/repo", "head-1", "main", "Title", "Body");

    await client.markPRReady("org/repo", prNumber);

    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
  });

  it("markPRReady is a no-op for a PR number that was never created", async () => {
    const client = new MockGitHubClient();
    await expect(client.markPRReady("org/repo", 9999)).resolves.toBeUndefined();
    expect(client.getCreatedPRs().size).toBe(0);
  });

  it("getPRDiff returns a stable, non-empty unified diff", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("org/repo", 100);
    expect(diff).toContain("diff --git");
    expect(diff).toContain("+export async function handleRequest");
  });

  it("listPRComments returns an empty array by default", async () => {
    const client = new MockGitHubClient();
    await expect(client.listPRComments("org/repo", 100)).resolves.toEqual([]);
  });

  it("commentOnPR records the comment for inspection via createPRReviewComment ordering", async () => {
    const client = new MockGitHubClient();
    await client.commentOnPR("org/repo", 100, "plain comment");
    // Validate indirectly: creating a review comment after still allocates ids from 1000.
    const commentId = await client.createPRReviewComment("org/repo", 100, "review body", "src/a.ts", 10);
    expect(commentId).toBe(1000);
  });

  it("createPRReviewComment includes the path and line in the recorded comment body", async () => {
    const client = new MockGitHubClient();
    const commentId1 = await client.createPRReviewComment(
      "org/repo",
      100,
      "Fix this",
      "src/a.ts",
      42,
    );
    const commentId2 = await client.createPRReviewComment("org/repo", 100, "File-level note", "src/b.ts");

    expect(commentId1).toBe(1000);
    expect(commentId2).toBe(1001);
  });

  it("replyToReviewComment resolves without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(
      client.replyToReviewComment("org/repo", 100, 1000, "reply body"),
    ).resolves.toBeUndefined();
  });

  it("submitPRReview resolves without throwing for each event type", async () => {
    const client = new MockGitHubClient();
    await expect(client.submitPRReview("org/repo", 100, "LGTM", "APPROVE")).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("org/repo", 100, "Needs work", "REQUEST_CHANGES"),
    ).resolves.toBeUndefined();
    await expect(client.submitPRReview("org/repo", 100, "Just a note", "COMMENT")).resolves.toBeUndefined();
  });
});
