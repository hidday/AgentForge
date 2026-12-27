import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "ENG-1",
    title: "Fix the bug",
    description: "Some description",
    branchName: "ai/eng-1-fix-the-bug",
    state: "Todo",
    labels: ["bug"],
    priority: 1,
    url: "https://linear.app/team/issue/ENG-1",
    project: "Platform",
    ...overrides,
  };
}

describe("MockLinearClient", () => {
  describe("getIssue", () => {
    it("returns a clone of the seeded issue", async () => {
      const client = new MockLinearClient();
      const issue = makeIssue();
      client.seedIssue(issue);

      const result = await client.getIssue("issue-1");

      expect(result).toEqual(issue);
      expect(result).not.toBe(issue);
    });

    it("throws when the issue was not seeded", () => {
      const client = new MockLinearClient();

      expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
    });
  });

  describe("searchIssues", () => {
    it("matches issues by state only", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
      client.seedIssue(makeIssue({ id: "b", state: "Done" }));

      const results = await client.searchIssues({ state: "Todo" });

      expect(results.map((i) => i.id)).toEqual(["a"]);
    });

    it("filters by projectName in addition to state", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Platform" }));
      client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Mobile" }));

      const results = await client.searchIssues({ state: "Todo", projectName: "Mobile" });

      expect(results.map((i) => i.id)).toEqual(["b"]);
    });

    it("returns an empty array when nothing matches", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      const results = await client.searchIssues({ state: "Done" });

      expect(results).toEqual([]);
    });

    it("returns clones so mutating results does not affect stored issues", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      const results = await client.searchIssues({ state: "Todo" });
      results[0].title = "mutated";

      const second = await client.getIssue("a");
      expect(second.title).toBe("Fix the bug");
    });
  });

  describe("postComment", () => {
    it("records posted comments and makes them retrievable", async () => {
      const client = new MockLinearClient();

      await client.postComment("issue-1", "hello");
      await client.postComment("issue-2", "world");

      expect(client.getPostedComments()).toEqual([
        { issueId: "issue-1", body: "hello" },
        { issueId: "issue-2", body: "world" },
      ]);
    });
  });

  describe("updateIssueState", () => {
    it("updates the state of a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      await client.updateIssueState("a", "Done");

      const updated = await client.getIssue("a");
      expect(updated.state).toBe("Done");
    });

    it("does nothing when the issue does not exist", async () => {
      const client = new MockLinearClient();

      await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
    });
  });

  describe("addLabel", () => {
    it("adds a new label to a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["bug"] }));

      await client.addLabel("a", "urgent");

      const labels = await client.listLabels("a");
      expect(labels).toEqual(["bug", "urgent"]);
    });

    it("does not duplicate a label that is already present", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["bug"] }));

      await client.addLabel("a", "bug");

      const labels = await client.listLabels("a");
      expect(labels).toEqual(["bug"]);
    });

    it("does nothing when the issue does not exist", async () => {
      const client = new MockLinearClient();

      await expect(client.addLabel("missing", "bug")).resolves.toBeUndefined();
    });
  });

  describe("removeLabel", () => {
    it("removes an existing label from a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["bug", "urgent"] }));

      await client.removeLabel("a", "urgent");

      const labels = await client.listLabels("a");
      expect(labels).toEqual(["bug"]);
    });

    it("is a no-op when the label is not present", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["bug"] }));

      await client.removeLabel("a", "nonexistent");

      const labels = await client.listLabels("a");
      expect(labels).toEqual(["bug"]);
    });

    it("does nothing when the issue does not exist", async () => {
      const client = new MockLinearClient();

      await expect(client.removeLabel("missing", "bug")).resolves.toBeUndefined();
    });
  });

  describe("listLabels", () => {
    it("returns a clone of the issue's labels", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["bug", "urgent"] }));

      const labels = await client.listLabels("a");
      labels.push("mutated");

      const second = await client.listLabels("a");
      expect(second).toEqual(["bug", "urgent"]);
    });

    it("returns an empty array when the issue does not exist", async () => {
      const client = new MockLinearClient();

      await expect(client.listLabels("missing")).resolves.toEqual([]);
    });
  });
});
