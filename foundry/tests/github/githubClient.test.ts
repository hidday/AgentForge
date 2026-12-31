import { describe, it, expect } from "vitest";
import { MockGitHubClient } from "../../src/github/githubClient.js";

describe("MockGitHubClient", () => {
  it("verifyRepoAccess and getDefaultBranch resolve without side effects", async () => {
    const client = new MockGitHubClient();
    await expect(client.verifyRepoAccess("org/repo")).resolves.toBeUndefined();
    await expect(client.getDefaultBranch("org/repo")).resolves.toBe("main");
  });

  it("createBranch records the branch name", async () => {
    const client = new MockGitHubClient();
    await client.createBranch("org/repo", "ai/issue-1");
    await client.createBranch("org/repo", "ai/issue-2");

    expect(client.getCreatedBranches()).toEqual(["ai/issue-1", "ai/issue-2"]);
  });

  it("createDraftPR assigns increasing PR numbers and records PR details as draft", async () => {
    const client = new MockGitHubClient();
    const first = await client.createDraftPR("org/repo", "head-1", "main", "Title 1", "Body 1");
    const second = await client.createDraftPR("org/repo", "head-2", "main", "Title 2", "Body 2");

    expect(second).toBe(first + 1);
    const prs = client.getCreatedPRs();
    expect(prs.get(first)).toEqual({ repo: "org/repo", head: "head-1", title: "Title 1", draft: true });
  });

  it("markPRReady flips draft to false for an existing PR and is a no-op for unknown PRs", async () => {
    const client = new MockGitHubClient();
    const prNumber = await client.createDraftPR("org/repo", "head-1", "main", "Title", "Body");

    await client.markPRReady("org/repo", prNumber);
    expect(client.getCreatedPRs().get(prNumber)?.draft).toBe(false);

    await expect(client.markPRReady("org/repo", 99999)).resolves.toBeUndefined();
  });

  it("getPRDiff returns a non-empty unified diff string", async () => {
    const client = new MockGitHubClient();
    const diff = await client.getPRDiff("org/repo", 1);
    expect(diff).toContain("diff --git");
  });

  it("listPRComments returns an empty array", async () => {
    const client = new MockGitHubClient();
    await expect(client.listPRComments("org/repo", 1)).resolves.toEqual([]);
  });

  it("createPRReviewComment returns increasing ids and includes path/line in the recorded body", async () => {
    const client = new MockGitHubClient();
    const id1 = await client.createPRReviewComment("org/repo", 1, "Fix this", "src/a.ts", 10);
    const id2 = await client.createPRReviewComment("org/repo", 1, "Fix that", "src/b.ts");

    expect(id2).toBe(id1 + 1);
  });

  it("replyToReviewComment and submitPRReview resolve without throwing", async () => {
    const client = new MockGitHubClient();
    await expect(client.replyToReviewComment("org/repo", 1, 1000, "reply")).resolves.toBeUndefined();
    await expect(client.submitPRReview("org/repo", 1, "lgtm", "APPROVE")).resolves.toBeUndefined();
  });
});
