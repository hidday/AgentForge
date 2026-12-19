import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifies repo access and reports the default branch", async () => {
    const client = new MockGitHubClient();

    await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
    await expect(client.getDefaultBranch("org/repo")).resolves.toBe("main");
  });

  it("tracks created branches", async () => {
    const client = new MockGitHubClient();

    await client.createBranch("org/repo", "ai/feature-1");
    await client.createBranch("org/repo", "ai/feature-2");

    expect(client.getCreatedBranches()).toEqual(["ai/feature-1", "ai/feature-2"]);
  });

  it("creates draft PRs with incrementing PR numbers and tracks them as draft", async () => {
    const client = new MockGitHubClient();

    const first = await client.createDraftPR("org/repo", "head-1", "main", "Title 1", "Body 1");
    const second = await client.createDraftPR("org/repo", "head-2", "main", "Title 2", "Body 2");

    expect(second).toBe(first + 1);
    const prs = client.getCreatedPRs();
    expect(prs.get(first)).toEqual({ repo: "org/repo", head: "head-1", title: "Title 1", draft: true });
  });

  it("marks an existing PR as not draft", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("org/repo", "head-1", "main", "Title", "Body");

    await client.markPRReady("org/repo", prNumber);

    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
  });

  it("is a no-op when marking a nonexistent PR as ready", async () => {
    const client = new MockGitHubClient();

    await expect(client.markPRReady("org/repo", 999)).resolves.toBeUndefined();
  });

  it("records a comment posted on a PR", async () => {
    const client = new MockGitHubClient();

    await expect(client.commentOnPR("org/repo", 1, "nice work")).resolves.toBeUndefined();
  });

  it("returns a canned diff from getPRDiff", async () => {
    const client = new MockGitHubClient();

    const diff = await client.getPRDiff("org/repo", 1);

    expect(diff).toContain("diff --git a/src/handler.ts b/src/handler.ts");
  });

  it("returns an empty array from listPRComments", async () => {
    const client = new MockGitHubClient();

    await expect(client.listPRComments("org/repo", 1)).resolves.toEqual([]);
  });

  it("creates a line-level PR review comment with an incrementing comment id", async () => {
    const client = new MockGitHubClient();

    const id1 = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts", 10);
    const id2 = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts", 11);

    expect(id2).toBe(id1 + 1);
  });

  it("creates a file-level PR review comment when no line is given", async () => {
    const client = new MockGitHubClient();

    const id = await client.createPRReviewComment("org/repo", 1, "body", "src/a.ts");

    expect(id).toBeGreaterThan(0);
  });

  it("replies to a review comment", async () => {
    const client = new MockGitHubClient();

    await expect(
      client.replyToReviewComment("org/repo", 1, 1000, "reply body"),
    ).resolves.toBeUndefined();
  });

  it("submits a PR review for any event type", async () => {
    const client = new MockGitHubClient();

    await expect(
      client.submitPRReview("org/repo", 1, "looks good", "APPROVE"),
    ).resolves.toBeUndefined();
  });
});
