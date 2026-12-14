import { describe, it, expect, beforeEach } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  let client: MockGitHubClient;

  beforeEach(() => {
    client = new MockGitHubClient();
  });

  it("starts with no created branches or PRs", () => {
    expect(client.getCreatedBranches()).toEqual([]);
    expect(client.getCreatedPRs().size).toBe(0);
  });

  it("records created branches in call order", async () => {
    await client.createBranch("owner/repo", "feature/a");
    await client.createBranch("owner/repo", "feature/b");
    expect(client.getCreatedBranches()).toEqual(["feature/a", "feature/b"]);
  });

  it("verifyRepoAccess and getDefaultBranch resolve without side effects", async () => {
    await expect(client.verifyRepoAccess("owner/repo")).resolves.toBeUndefined();
    await expect(client.getDefaultBranch("owner/repo")).resolves.toBe("main");
  });

  it("assigns incrementing PR numbers starting at 100", async () => {
    const first = await client.createDraftPR("owner/repo", "head", "main", "Title 1", "Body 1");
    const second = await client.createDraftPR("owner/repo", "head2", "main", "Title 2", "Body 2");
    expect(first).toBe(100);
    expect(second).toBe(101);
  });

  it("tracks created PRs as draft:true with repo/head/title metadata", async () => {
    const prNumber = await client.createDraftPR("owner/repo", "feature/x", "main", "My PR", "desc");
    const prs = client.getCreatedPRs();
    expect(prs.get(prNumber)).toEqual({
      repo: "owner/repo",
      head: "feature/x",
      title: "My PR",
      draft: true,
    });
  });

  it("markPRReady flips draft to false for an existing PR", async () => {
    const prNumber = await client.createDraftPR("owner/repo", "feature/x", "main", "My PR", "desc");
    await client.markPRReady("owner/repo", prNumber);
    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
  });

  it("markPRReady is a no-op for a PR number that was never created", async () => {
    await expect(client.markPRReady("owner/repo", 9999)).resolves.toBeUndefined();
    expect(client.getCreatedPRs().size).toBe(0);
  });

  it("getPRDiff resolves to a non-empty unified diff string", async () => {
    const diff = await client.getPRDiff("owner/repo", 1);
    expect(diff).toContain("diff --git");
    expect(diff).toContain("+++ b/src/handler.ts");
  });

  it("listPRComments always resolves to an empty array", async () => {
    await expect(client.listPRComments("owner/repo", 1)).resolves.toEqual([]);
  });

  it("createPRReviewComment assigns incrementing comment ids starting at 1000", async () => {
    const first = await client.createPRReviewComment("owner/repo", 1, "nit", "src/a.ts", 10);
    const second = await client.createPRReviewComment("owner/repo", 1, "nit2", "src/b.ts");
    expect(first).toBe(1000);
    expect(second).toBe(1001);
  });

  it("commentOnPR, replyToReviewComment and submitPRReview resolve without throwing", async () => {
    await expect(client.commentOnPR("owner/repo", 1, "hi")).resolves.toBeUndefined();
    await expect(client.replyToReviewComment("owner/repo", 1, 1000, "reply")).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("owner/repo", 1, "lgtm", "APPROVE"),
    ).resolves.toBeUndefined();
  });
});
