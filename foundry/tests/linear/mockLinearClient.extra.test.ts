import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    title: "Focus issue",
    description: "desc",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

describe("MockLinearClient", () => {
  describe("getIssue", () => {
    it("returns a cloned copy of a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue());

      const issue = await client.getIssue("issue-1");
      expect(issue).toEqual(makeIssue());

      issue.title = "Mutated";
      const again = await client.getIssue("issue-1");
      expect(again.title).toBe("Focus issue");
    });

    it("throws when the issue was not seeded", () => {
      const client = new MockLinearClient();
      expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
    });
  });

  describe("searchIssues", () => {
    it("filters by state", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
      client.seedIssue(makeIssue({ id: "b", state: "Done" }));

      const results = await client.searchIssues({ state: "Todo" });
      expect(results).toHaveLength(1);
      expect(results[0].id).toBe("a");
    });

    it("additionally filters by projectName when provided", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "web" }));
      client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "infra" }));

      const results = await client.searchIssues({ state: "Todo", projectName: "web" });
      expect(results).toHaveLength(1);
      expect(results[0].id).toBe("a");
    });

    it("returns an empty array when nothing matches", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      const results = await client.searchIssues({ state: "Done" });
      expect(results).toEqual([]);
    });
  });

  it("postComment records issueId and body, retrievable via getPostedComments", async () => {
    const client = new MockLinearClient();
    await client.postComment("issue-1", "hello world");
    await client.postComment("issue-2", "second");

    expect(client.getPostedComments()).toEqual([
      { issueId: "issue-1", body: "hello world" },
      { issueId: "issue-2", body: "second" },
    ]);
  });

  describe("updateIssueState", () => {
    it("updates the state of a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ state: "Todo" }));

      await client.updateIssueState("issue-1", "Done");

      const issue = await client.getIssue("issue-1");
      expect(issue.state).toBe("Done");
    });

    it("is a no-op for an unseeded issue (no throw)", async () => {
      const client = new MockLinearClient();
      await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
    });
  });

  describe("addLabel", () => {
    it("adds a new label to a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ labels: ["existing"] }));

      await client.addLabel("issue-1", "new-label");

      const labels = await client.listLabels("issue-1");
      expect(labels).toEqual(["existing", "new-label"]);
    });

    it("does not duplicate a label that is already present", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ labels: ["existing"] }));

      await client.addLabel("issue-1", "existing");

      const labels = await client.listLabels("issue-1");
      expect(labels).toEqual(["existing"]);
    });

    it("is a no-op for an unseeded issue (no throw)", async () => {
      const client = new MockLinearClient();
      await expect(client.addLabel("missing", "x")).resolves.toBeUndefined();
    });
  });

  describe("removeLabel", () => {
    it("removes an existing label", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ labels: ["a", "b"] }));

      await client.removeLabel("issue-1", "a");

      const labels = await client.listLabels("issue-1");
      expect(labels).toEqual(["b"]);
    });

    it("is a no-op when the label is not present", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ labels: ["b"] }));

      await client.removeLabel("issue-1", "a");

      const labels = await client.listLabels("issue-1");
      expect(labels).toEqual(["b"]);
    });

    it("is a no-op for an unseeded issue (no throw)", async () => {
      const client = new MockLinearClient();
      await expect(client.removeLabel("missing", "x")).resolves.toBeUndefined();
    });
  });

  describe("listLabels", () => {
    it("returns a cloned labels array for a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ labels: ["a"] }));

      const labels = await client.listLabels("issue-1");
      labels.push("mutated");

      const again = await client.listLabels("issue-1");
      expect(again).toEqual(["a"]);
    });

    it("returns an empty array for an unseeded issue", async () => {
      const client = new MockLinearClient();
      expect(await client.listLabels("missing")).toEqual([]);
    });
  });
});
