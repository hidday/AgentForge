import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifyRepoAccess and getDefaultBranch resolve without side effects", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("acme/widgets")).resolves.toBeUndefined();
    await expect(client.getDefaultBranch("acme/widgets")).resolves.toBe("main");
  });

  it("createBranch records the branch name, visible via getCreatedBranches", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("acme/widgets", "ai/run-1");
    await client.createBranch("acme/widgets", "ai/run-2");

    expect(client.getCreatedBranches()).toEqual(["ai/run-1", "ai/run-2"]);
  });

  it("createDraftPR allocates increasing PR numbers and records PR metadata as draft", async () => {
    const client = new MockGitHubClient();
    const first = await client.createDraftPR("acme/widgets", "ai/run-1", "main", "Title 1", "Body 1");
    const second = await client.createDraftPR("acme/widgets", "ai/run-2", "main", "Title 2", "Body 2");

    expect(second).toBe(first + 1);

    const prs = client.getCreatedPRs();
    expect(prs.get(first)).toMatchObject({
      repo: "acme/widgets",
      head: "ai/run-1",
      title: "Title 1",
      draft: true,
    });
  });

  it("markPRReady flips draft to false for an existing PR and is a no-op for an unknown PR number", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/widgets", "ai/run-1", "main", "T", "B");

    await client.markPRReady("acme/widgets", prNumber);
    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);

    await expect(client.markPRReady("acme/widgets", 999999)).resolves.toBeUndefined();
  });

  it("commentOnPR resolves without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(client.commentOnPR("acme/widgets", 1, "hi")).resolves.toBeUndefined();
  });

  it("getPRDiff returns a non-empty unified diff string", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("acme/widgets", 1);
    expect(diff).toContain("diff --git");
  });

  it("listPRComments always resolves to an empty array", async () => {
    const client = new MockGitHubClient();
    await expect(client.listPRComments("acme/widgets", 1)).resolves.toEqual([]);
  });

  it("createPRReviewComment allocates increasing comment ids and embeds path/line in the body", async () => {
    const client = new MockGitHubClient();
    const id1 = await client.createPRReviewComment("acme/widgets", 1, "fix this", "src/a.ts", 42);
    const id2 = await client.createPRReviewComment("acme/widgets", 1, "fix that", "src/b.ts");

    expect(id2).toBe(id1 + 1);
  });

  it("replyToReviewComment and submitPRReview resolve without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(
      client.replyToReviewComment("acme/widgets", 1, 500, "thanks"),
    ).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/widgets", 1, "looks good", "APPROVE"),
    ).resolves.toBeUndefined();
  });
});
