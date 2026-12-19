import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> & { id: string }): LinearIssue {
  return {
    title: "Issue title",
    description: "Issue description",
    branchName: "ai/issue",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

describe("MockLinearClient", () => {
  describe("getIssue", () => {
    it("resolves with the seeded issue's data", async () => {
      const client = new MockLinearClient();
      const issue = makeIssue({ id: "issue-1", labels: ["bug"] });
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
    it("filters by state and excludes issues in other states", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "1", state: "Todo" }));
      client.seedIssue(makeIssue({ id: "2", state: "Done" }));

      const results = await client.searchIssues({ state: "Todo" });

      expect(results.map((i) => i.id)).toEqual(["1"]);
    });

    it("filters by projectName when provided", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "1", state: "Todo", project: "Alpha" }));
      client.seedIssue(makeIssue({ id: "2", state: "Todo", project: "Beta" }));

      const results = await client.searchIssues({ state: "Todo", projectName: "Alpha" });

      expect(results.map((i) => i.id)).toEqual(["1"]);
    });

    it("returns all matching-state issues when projectName is not provided", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "1", state: "Todo", project: "Alpha" }));
      client.seedIssue(makeIssue({ id: "2", state: "Todo", project: "Beta" }));

      const results = await client.searchIssues({ state: "Todo" });

      expect(results.map((i) => i.id).sort()).toEqual(["1", "2"]);
    });
  });

  describe("postComment", () => {
    it("records posted comments and getPostedComments returns a copy", async () => {
      const client = new MockLinearClient();

      await client.postComment("issue-1", "hello");
      const comments = client.getPostedComments();
      comments.push({ issueId: "mutated", body: "mutated" });

      expect(client.getPostedComments()).toEqual([{ issueId: "issue-1", body: "hello" }]);
    });
  });

  describe("updateIssueState", () => {
    it("updates the state of a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "issue-1", state: "Todo" }));

      await client.updateIssueState("issue-1", "Done");

      const issue = await client.getIssue("issue-1");
      expect(issue.state).toBe("Done");
    });

    it("is a no-op when the issue does not exist", async () => {
      const client = new MockLinearClient();

      await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
    });
  });

  describe("addLabel", () => {
    it("adds a new label to a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "issue-1", labels: ["existing"] }));

      await client.addLabel("issue-1", "new-label");

      const labels = await client.listLabels("issue-1");
      expect(labels).toEqual(["existing", "new-label"]);
    });

    it("does not duplicate a label that is already present", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "issue-1", labels: ["existing"] }));

      await client.addLabel("issue-1", "existing");

      const labels = await client.listLabels("issue-1");
      expect(labels).toEqual(["existing"]);
    });

    it("is a no-op when the issue does not exist", async () => {
      const client = new MockLinearClient();

      await expect(client.addLabel("missing", "label")).resolves.toBeUndefined();
    });
  });

  describe("removeLabel", () => {
    it("removes an existing label from a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "issue-1", labels: ["a", "b"] }));

      await client.removeLabel("issue-1", "a");

      const labels = await client.listLabels("issue-1");
      expect(labels).toEqual(["b"]);
    });

    it("is a no-op when the label is not present", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "issue-1", labels: ["a"] }));

      await client.removeLabel("issue-1", "missing-label");

      const labels = await client.listLabels("issue-1");
      expect(labels).toEqual(["a"]);
    });

    it("is a no-op when the issue does not exist", async () => {
      const client = new MockLinearClient();

      await expect(client.removeLabel("missing", "label")).resolves.toBeUndefined();
    });
  });

  describe("listLabels", () => {
    it("returns a copy of the issue's labels", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "issue-1", labels: ["a"] }));

      const labels = await client.listLabels("issue-1");
      labels.push("mutated");

      expect(await client.listLabels("issue-1")).toEqual(["a"]);
    });

    it("returns an empty array when the issue does not exist", async () => {
      const client = new MockLinearClient();

      expect(await client.listLabels("missing")).toEqual([]);
    });
  });
});
