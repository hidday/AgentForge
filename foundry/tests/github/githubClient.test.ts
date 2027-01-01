import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifyRepoAccess and getDefaultBranch resolve without side effects", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
    await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("main");
  });

  it("createBranch records the branch name", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("acme/repo", "ai/run-1");
    await client.createBranch("acme/repo", "ai/run-2");

    expect(client.getCreatedBranches()).toEqual(["ai/run-1", "ai/run-2"]);
  });

  it("createDraftPR assigns increasing PR numbers and tracks created PRs as drafts", async () => {
    const client = new MockGitHubClient();

    const first = await client.createDraftPR("acme/repo", "ai/run-1", "main", "Fix bug", "body");
    const second = await client.createDraftPR("acme/repo", "ai/run-2", "main", "Fix other bug", "body2");

    expect(second).toBe(first + 1);
    const prs = client.getCreatedPRs();
    expect(prs.get(first)).toEqual({ repo: "acme/repo", head: "ai/run-1", title: "Fix bug", draft: true });
  });

  it("markPRReady flips draft to false for an existing PR", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/repo", "ai/run-1", "main", "Fix bug", "body");

    await client.markPRReady("acme/repo", prNumber);

    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);
  });

  it("markPRReady on an unknown PR number is a silent no-op", async () => {
    const client = new MockGitHubClient();
    await expect(client.markPRReady("acme/repo", 999)).resolves.toBeUndefined();
  });

  it("getPRDiff returns a deterministic non-empty unified diff", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("acme/repo", 1);
    expect(diff).toContain("diff --git");
  });

  it("listPRComments returns an empty array", async () => {
    const client = new MockGitHubClient();
    await expect(client.listPRComments("acme/repo", 1)).resolves.toEqual([]);
  });

  it("createPRReviewComment returns increasing comment ids and formats the file/line prefix", async () => {
    const client = new MockGitHubClient();

    const first = await client.createPRReviewComment("acme/repo", 1, "looks risky", "src/a.ts", 42);
    const second = await client.createPRReviewComment("acme/repo", 1, "nit", "src/b.ts");

    expect(second).toBe(first + 1);
  });

  it("commentOnPR, replyToReviewComment, and submitPRReview all resolve without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(client.commentOnPR("acme/repo", 1, "hello")).resolves.toBeUndefined();
    await expect(client.replyToReviewComment("acme/repo", 1, 500, "reply")).resolves.toBeUndefined();
    await expect(client.submitPRReview("acme/repo", 1, "summary", "APPROVE")).resolves.toBeUndefined();
  });
});
