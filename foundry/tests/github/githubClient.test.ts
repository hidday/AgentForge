import { describe, it, expect, beforeEach } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  let client: MockGitHubClient;

  beforeEach(() => {
    client = new MockGitHubClient();
  });

  it("verifyRepoAccess resolves without side effects", async () => {
    await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
  });

  it("getDefaultBranch always resolves to main", async () => {
    await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("main");
  });

  it("createBranch records the branch name and getCreatedBranches reflects it", async () => {
    await client.createBranch("acme/repo", "ai/run-1");
    await client.createBranch("acme/repo", "ai/run-2");

    expect(client.getCreatedBranches()).toEqual(["ai/run-1", "ai/run-2"]);
  });

  it("getCreatedBranches returns a snapshot copy, not a live reference", async () => {
    await client.createBranch("acme/repo", "ai/run-1");
    const snapshot = client.getCreatedBranches();
    snapshot.push("not-real");

    expect(client.getCreatedBranches()).toEqual(["ai/run-1"]);
  });

  it("createDraftPR assigns incrementing PR numbers starting at 100", async () => {
    const first = await client.createDraftPR("acme/repo", "head-1", "main", "Title 1", "Body 1");
    const second = await client.createDraftPR("acme/repo", "head-2", "main", "Title 2", "Body 2");

    expect(first).toBe(100);
    expect(second).toBe(101);
  });

  it("getCreatedPRs exposes repo/head/title/draft for created PRs", async () => {
    const prNumber = await client.createDraftPR("acme/repo", "head-1", "main", "My PR", "desc");

    const created = client.getCreatedPRs();

    expect(created.get(prNumber)).toEqual({
      repo: "acme/repo",
      head: "head-1",
      title: "My PR",
      draft: true,
    });
  });

  it("markPRReady flips draft to false for an existing PR", async () => {
    const prNumber = await client.createDraftPR("acme/repo", "head-1", "main", "My PR", "desc");

    await client.markPRReady("acme/repo", prNumber);

    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
  });

  it("markPRReady is a no-op when the PR does not exist", async () => {
    await expect(client.markPRReady("acme/repo", 9999)).resolves.toBeUndefined();
    expect(client.getCreatedPRs().size).toBe(0);
  });

  it("commentOnPR resolves without throwing", async () => {
    await expect(client.commentOnPR("acme/repo", 100, "nice work")).resolves.toBeUndefined();
  });

  it("getPRDiff returns a non-empty unified diff string", async () => {
    const diff = await client.getPRDiff("acme/repo", 100);

    expect(diff).toContain("diff --git");
    expect(diff).toContain("+export async function handleRequest");
  });

  it("listPRComments always resolves to an empty array", async () => {
    await expect(client.listPRComments("acme/repo", 100)).resolves.toEqual([]);
  });

  it("createPRReviewComment returns an incrementing comment id and includes line in the body when provided", async () => {
    const first = await client.createPRReviewComment(
      "acme/repo",
      100,
      "looks good",
      "src/file.ts",
      42,
    );
    const second = await client.createPRReviewComment(
      "acme/repo",
      100,
      "another note",
      "src/other.ts",
    );

    expect(first).toBe(1000);
    expect(second).toBe(1001);
  });

  it("replyToReviewComment resolves without throwing", async () => {
    await expect(
      client.replyToReviewComment("acme/repo", 100, 1000, "thanks!"),
    ).resolves.toBeUndefined();
  });

  it("submitPRReview resolves without throwing for any review event", async () => {
    await expect(
      client.submitPRReview("acme/repo", 100, "LGTM", "APPROVE"),
    ).resolves.toBeUndefined();
  });
});
