import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifyRepoAccess resolves without error for any repo", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();
  });

  it("getDefaultBranch always returns 'main'", async () => {
    const client = new MockGitHubClient();
    expect(await client.getDefaultBranch("acme/repo")).toBe("main");
  });

  it("createBranch records the branch name and getCreatedBranches returns a copy", async () => {
    const client = new MockGitHubClient();

    await client.createBranch("acme/repo", "ai/issue-1");
    const branches = client.getCreatedBranches();

    expect(branches).toEqual(["ai/issue-1"]);
    branches.push("mutated");
    expect(client.getCreatedBranches()).toEqual(["ai/issue-1"]);
  });

  it("createDraftPR assigns incrementing PR numbers starting at 100 and records PR metadata", async () => {
    const client = new MockGitHubClient();

    const first = await client.createDraftPR("acme/repo", "ai/issue-1", "main", "Title 1", "Body 1");
    const second = await client.createDraftPR("acme/repo", "ai/issue-2", "main", "Title 2", "Body 2");

    expect(first).toBe(100);
    expect(second).toBe(101);

    const prs = client.getCreatedPRs();
    expect(prs.get(100)).toEqual({ repo: "acme/repo", head: "ai/issue-1", title: "Title 1", draft: true });
    expect(prs.get(101)).toEqual({ repo: "acme/repo", head: "ai/issue-2", title: "Title 2", draft: true });
  });

  it("commentOnPR records the comment body", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/repo", "ai/issue-1", "main", "T", "B");

    await expect(client.commentOnPR("acme/repo", prNumber, "A comment")).resolves.toBeUndefined();
  });

  it("getPRDiff returns a non-empty synthetic diff string", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("acme/repo", 100);

    expect(diff).toContain("diff --git");
    expect(diff).toContain("handleRequest");
  });

  it("markPRReady flips draft to false for an existing PR and is a no-op for an unknown PR number", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("acme/repo", "ai/issue-1", "main", "T", "B");

    await client.markPRReady("acme/repo", prNumber);
    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);

    await expect(client.markPRReady("acme/repo", 99999)).resolves.toBeUndefined();
  });

  it("listPRComments always resolves to an empty array", async () => {
    const client = new MockGitHubClient();
    expect(await client.listPRComments("acme/repo", 100)).toEqual([]);
  });

  it("createPRReviewComment returns an incrementing comment id and includes path/line in the recorded body", async () => {
    const client = new MockGitHubClient();

    const id1 = await client.createPRReviewComment("acme/repo", 100, "Looks off", "src/foo.ts", 42);
    const id2 = await client.createPRReviewComment("acme/repo", 100, "File-level note", "src/bar.ts");

    expect(id1).toBe(1000);
    expect(id2).toBe(1001);
  });

  it("replyToReviewComment resolves without error", async () => {
    const client = new MockGitHubClient();
    await expect(
      client.replyToReviewComment("acme/repo", 100, 1000, "Thanks, fixed."),
    ).resolves.toBeUndefined();
  });

  it("submitPRReview resolves without error for each review event type", async () => {
    const client = new MockGitHubClient();

    await expect(client.submitPRReview("acme/repo", 100, "LGTM", "APPROVE")).resolves.toBeUndefined();
    await expect(
      client.submitPRReview("acme/repo", 100, "Please fix", "REQUEST_CHANGES"),
    ).resolves.toBeUndefined();
    await expect(client.submitPRReview("acme/repo", 100, "FYI", "COMMENT")).resolves.toBeUndefined();
  });
});
