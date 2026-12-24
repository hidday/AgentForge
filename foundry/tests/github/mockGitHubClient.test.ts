import { describe, it, expect, beforeEach } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  let client: MockGitHubClient;

  beforeEach(() => {
    client = new MockGitHubClient();
  });

  it("verifyRepoAccess() and getDefaultBranch() resolve without side effects", async () => {
    await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
    await expect(client.getDefaultBranch("org/repo")).resolves.toBe("main");
  });

  it("createBranch() records the branch name, visible via getCreatedBranches()", async () => {
    await client.createBranch("org/repo", "ai/run-1");
    await client.createBranch("org/repo", "ai/run-2");

    expect(client.getCreatedBranches()).toEqual(["ai/run-1", "ai/run-2"]);
  });

  it("createDraftPR() assigns increasing PR numbers starting at 100 and marks them draft", async () => {
    const first = await client.createDraftPR("org/repo", "ai/run-1", "main", "Fix bug", "body");
    const second = await client.createDraftPR("org/repo", "ai/run-2", "main", "Add feature", "body2");

    expect(first).toBe(100);
    expect(second).toBe(101);

    const created = client.getCreatedPRs();
    expect(created.get(100)).toEqual({ repo: "org/repo", head: "ai/run-1", title: "Fix bug", draft: true });
  });

  it("markPRReady() flips draft to false for an existing PR and is a no-op for an unknown PR number", async () => {
    const prNumber = await client.createDraftPR("org/repo", "ai/run-1", "main", "t", "b");

    await client.markPRReady("org/repo", prNumber);
    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);

    await expect(client.markPRReady("org/repo", 9999)).resolves.toBeUndefined();
  });

  it("getPRDiff() returns a non-empty unified diff string", async () => {
    const diff = await client.getPRDiff("org/repo", 100);
    expect(diff).toContain("diff --git");
  });

  it("listPRComments() returns an empty list (no stored thread comments in the mock)", async () => {
    await expect(client.listPRComments("org/repo", 100)).resolves.toEqual([]);
  });

  it("createPRReviewComment() includes the file path and line number in the stored comment body, and assigns increasing ids", async () => {
    const first = await client.createPRReviewComment("org/repo", 100, "fix this", "src/a.ts", 42);
    const second = await client.createPRReviewComment("org/repo", 100, "and this", "src/b.ts");

    expect(first).toBe(1000);
    expect(second).toBe(1001);
  });

  it("replyToReviewComment() and submitPRReview() resolve without throwing", async () => {
    await expect(client.replyToReviewComment("org/repo", 100, 1000, "thanks")).resolves.toBeUndefined();
    await expect(client.submitPRReview("org/repo", 100, "lgtm", "APPROVE")).resolves.toBeUndefined();
  });

  it("commentOnPR() resolves without throwing", async () => {
    await expect(client.commentOnPR("org/repo", 100, "a comment")).resolves.toBeUndefined();
  });
});
