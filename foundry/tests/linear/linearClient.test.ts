import { describe, it, expect, beforeEach } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "ENG-1",
    title: "Fix the thing",
    description: "Some description",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 1,
    url: "https://linear.app/team/issue/ENG-1",
    project: "Backend",
    ...overrides,
  };
}

describe("MockLinearClient", () => {
  let client: MockLinearClient;

  beforeEach(() => {
    client = new MockLinearClient();
  });

  describe("getIssue", () => {
    it("returns a deep-cloned copy of a seeded issue", async () => {
      const issue = makeIssue();
      client.seedIssue(issue);

      const result = await client.getIssue("issue-1");

      expect(result).toEqual(issue);
      result.title = "Mutated";
      expect((await client.getIssue("issue-1")).title).toBe("Fix the thing");
    });

    it("throws for an unseeded issue id", () => {
      expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
    });
  });

  describe("searchIssues", () => {
    it("filters by state", async () => {
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
      client.seedIssue(makeIssue({ id: "b", state: "Done" }));

      const results = await client.searchIssues({ state: "Todo" });

      expect(results.map((r) => r.id)).toEqual(["a"]);
    });

    it("filters by state and projectName together", async () => {
      client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Backend" }));
      client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Frontend" }));

      const results = await client.searchIssues({ state: "Todo", projectName: "Frontend" });

      expect(results.map((r) => r.id)).toEqual(["b"]);
    });

    it("returns an empty array (boundary) when nothing matches", async () => {
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      const results = await client.searchIssues({ state: "Done" });

      expect(results).toEqual([]);
    });

    it("returns deep-cloned copies, not live references", async () => {
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      const [result] = await client.searchIssues({ state: "Todo" });
      result.title = "Mutated";

      const [second] = await client.searchIssues({ state: "Todo" });
      expect(second.title).toBe("Fix the thing");
    });
  });

  describe("postComment", () => {
    it("records the comment, retrievable via getPostedComments", async () => {
      await client.postComment("issue-1", "hello");
      await client.postComment("issue-2", "world");

      expect(client.getPostedComments()).toEqual([
        { issueId: "issue-1", body: "hello" },
        { issueId: "issue-2", body: "world" },
      ]);
    });

    it("getPostedComments returns a snapshot copy", async () => {
      await client.postComment("issue-1", "hello");
      const snapshot = client.getPostedComments();
      snapshot.push({ issueId: "fake", body: "fake" });

      expect(client.getPostedComments()).toEqual([{ issueId: "issue-1", body: "hello" }]);
    });
  });

  describe("updateIssueState", () => {
    it("updates the state of a seeded issue", async () => {
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      await client.updateIssueState("a", "In Progress");

      expect((await client.getIssue("a")).state).toBe("In Progress");
    });

    it("does nothing (boundary) for an unseeded issue id", async () => {
      await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
    });
  });

  describe("addLabel", () => {
    it("adds a label to a seeded issue", async () => {
      client.seedIssue(makeIssue({ id: "a", labels: ["bug"] }));

      await client.addLabel("a", "urgent");

      expect((await client.getIssue("a")).labels).toEqual(["bug", "urgent"]);
    });

    it("does not add a duplicate label", async () => {
      client.seedIssue(makeIssue({ id: "a", labels: ["bug"] }));

      await client.addLabel("a", "bug");

      expect((await client.getIssue("a")).labels).toEqual(["bug"]);
    });

    it("does nothing (boundary) for an unseeded issue id", async () => {
      await expect(client.addLabel("missing", "bug")).resolves.toBeUndefined();
    });
  });

  describe("removeLabel", () => {
    it("removes a label from a seeded issue", async () => {
      client.seedIssue(makeIssue({ id: "a", labels: ["bug", "urgent"] }));

      await client.removeLabel("a", "urgent");

      expect((await client.getIssue("a")).labels).toEqual(["bug"]);
    });

    it("is a no-op when the label is not present", async () => {
      client.seedIssue(makeIssue({ id: "a", labels: ["bug"] }));

      await client.removeLabel("a", "nonexistent");

      expect((await client.getIssue("a")).labels).toEqual(["bug"]);
    });

    it("does nothing (boundary) for an unseeded issue id", async () => {
      await expect(client.removeLabel("missing", "bug")).resolves.toBeUndefined();
    });
  });

  describe("listLabels", () => {
    it("returns the labels of a seeded issue", async () => {
      client.seedIssue(makeIssue({ id: "a", labels: ["bug", "urgent"] }));

      await expect(client.listLabels("a")).resolves.toEqual(["bug", "urgent"]);
    });

    it("returns an empty array (boundary) for an unseeded issue id", async () => {
      await expect(client.listLabels("missing")).resolves.toEqual([]);
    });

    it("returns a snapshot copy, not a live reference", async () => {
      client.seedIssue(makeIssue({ id: "a", labels: ["bug"] }));

      const labels = await client.listLabels("a");
      labels.push("fake");

      expect(await client.listLabels("a")).toEqual(["bug"]);
    });
  });
});
