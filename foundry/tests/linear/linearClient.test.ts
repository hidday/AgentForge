import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Fix bug",
    description: "Body",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

describe("MockLinearClient", () => {
  it("getIssue returns a deep clone of a seeded issue", async () => {
    const client = new MockLinearClient();
    const seeded = makeIssue();
    client.seedIssue(seeded);

    const issue = await client.getIssue("issue-1");
    expect(issue).toEqual(seeded);

    issue.labels.push("mutated");
    const second = await client.getIssue("issue-1");
    expect(second.labels).toEqual([]);
  });

  it("getIssue throws for an unseeded issue id", () => {
    const client = new MockLinearClient();
    expect(() => client.getIssue("missing")).toThrow(/not found/);
  });

  describe("searchIssues", () => {
    it("filters by state only", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
      client.seedIssue(makeIssue({ id: "b", state: "Done" }));

      const results = await client.searchIssues({ state: "Todo" });
      expect(results.map((i) => i.id)).toEqual(["a"]);
    });

    it("filters by state and project name together", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Alpha" }));
      client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Beta" }));

      const results = await client.searchIssues({ state: "Todo", projectName: "Alpha" });
      expect(results.map((i) => i.id)).toEqual(["a"]);
    });

    it("returns an empty array when nothing matches", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      const results = await client.searchIssues({ state: "Done" });
      expect(results).toEqual([]);
    });
  });

  it("postComment records comments and getPostedComments returns a copy", async () => {
    const client = new MockLinearClient();
    await client.postComment("issue-1", "hello");
    await client.postComment("issue-1", "world");

    const comments = client.getPostedComments();
    expect(comments).toEqual([
      { issueId: "issue-1", body: "hello" },
      { issueId: "issue-1", body: "world" },
    ]);

    comments.push({ issueId: "x", body: "y" });
    expect(client.getPostedComments()).toHaveLength(2);
  });

  describe("updateIssueState", () => {
    it("updates the state of a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

      await client.updateIssueState("a", "Done");

      const issue = await client.getIssue("a");
      expect(issue.state).toBe("Done");
    });

    it("is a no-op for an unseeded issue id", async () => {
      const client = new MockLinearClient();
      await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
    });
  });

  describe("addLabel", () => {
    it("adds a new label to a seeded issue", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["existing"] }));

      await client.addLabel("a", "new-label");

      const labels = await client.listLabels("a");
      expect(labels).toEqual(["existing", "new-label"]);
    });

    it("does not duplicate a label that is already present", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["dup"] }));

      await client.addLabel("a", "dup");

      const labels = await client.listLabels("a");
      expect(labels).toEqual(["dup"]);
    });

    it("is a no-op for an unseeded issue id", async () => {
      const client = new MockLinearClient();
      await expect(client.addLabel("missing", "x")).resolves.toBeUndefined();
    });
  });

  describe("removeLabel", () => {
    it("removes an existing label", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["keep", "drop"] }));

      await client.removeLabel("a", "drop");

      const labels = await client.listLabels("a");
      expect(labels).toEqual(["keep"]);
    });

    it("is a no-op when the label is not present", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["keep"] }));

      await client.removeLabel("a", "missing-label");

      const labels = await client.listLabels("a");
      expect(labels).toEqual(["keep"]);
    });

    it("is a no-op for an unseeded issue id", async () => {
      const client = new MockLinearClient();
      await expect(client.removeLabel("missing", "x")).resolves.toBeUndefined();
    });
  });

  describe("listLabels", () => {
    it("returns a copy of the labels array", async () => {
      const client = new MockLinearClient();
      client.seedIssue(makeIssue({ id: "a", labels: ["one"] }));

      const labels = await client.listLabels("a");
      labels.push("mutated");

      expect(await client.listLabels("a")).toEqual(["one"]);
    });

    it("returns an empty array for an unseeded issue id", async () => {
      const client = new MockLinearClient();
      await expect(client.listLabels("missing")).resolves.toEqual([]);
    });
  });
});
