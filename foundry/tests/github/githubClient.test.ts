import { describe, it, expect, beforeEach } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  let client: MockGitHubClient;

  beforeEach(() => {
    client = new MockGitHubClient();
  });

  it("resolves verifyRepoAccess without error", async () => {
    await expect(client.verifyRepoAccess("acme/widgets")).resolves.toBeUndefined();
  });

  it("returns 'main' as the default branch", async () => {
    await expect(client.getDefaultBranch("acme/widgets")).resolves.toBe("main");
  });

  it("records created branches and exposes them via getCreatedBranches", async () => {
    await client.createBranch("acme/widgets", "ai/issue-1");
    await client.createBranch("acme/widgets", "ai/issue-2");
    expect(client.getCreatedBranches()).toEqual(["ai/issue-1", "ai/issue-2"]);
  });

  it("creates draft PRs with incrementing numbers starting at 100", async () => {
    const first = await client.createDraftPR("acme/widgets", "ai/issue-1", "main", "Title", "Body");
    const second = await client.createDraftPR("acme/widgets", "ai/issue-2", "main", "Title2", "Body2");
    expect(first).toBe(100);
    expect(second).toBe(101);
  });

  it("tracks created PRs as drafts via getCreatedPRs", async () => {
    const prNumber = await client.createDraftPR("acme/widgets", "ai/issue-1", "main", "My PR", "Body");
    const prs = client.getCreatedPRs();
    expect(prs.get(prNumber)).toEqual({
      repo: "acme/widgets",
      head: "ai/issue-1",
      title: "My PR",
      draft: true,
    });
  });

  it("flips draft to false when markPRReady is called on a known PR", async () => {
    const prNumber = await client.createDraftPR("acme/widgets", "ai/issue-1", "main", "T", "B");
    await client.markPRReady("acme/widgets", prNumber);
    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
  });

  it("does nothing when markPRReady is called on an unknown PR number", async () => {
    await expect(client.markPRReady("acme/widgets", 9999)).resolves.toBeUndefined();
  });

  it("commentOnPR resolves without error", async () => {
    await expect(client.commentOnPR("acme/widgets", 100, "Nice work")).resolves.toBeUndefined();
  });

  it("returns an empty array from listPRComments", async () => {
    await expect(client.listPRComments("acme/widgets", 100)).resolves.toEqual([]);
  });

  it("returns a non-empty unified diff from getPRDiff", async () => {
    const diff = await client.getPRDiff("acme/widgets", 100);
    expect(diff).toContain("diff --git");
  });

  it("creates PR review comments with incrementing ids starting at 1000", async () => {
    const first = await client.createPRReviewComment("acme/widgets", 100, "Looks wrong", "src/a.ts", 5);
    const second = await client.createPRReviewComment("acme/widgets", 100, "Also wrong", "src/b.ts");
    expect(first).toBe(1000);
    expect(second).toBe(1001);
  });

  it("resolves replyToReviewComment and submitPRReview without error", async () => {
    await expect(
      client.replyToReviewComment("acme/widgets", 100, 1000, "Reply body"),
    ).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/widgets", 100, "Review body", "APPROVE"),
    ).resolves.toBeUndefined();
  });
});
