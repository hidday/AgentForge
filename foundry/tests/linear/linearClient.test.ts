import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Sample issue",
    description: "Description",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 1,
    ...overrides,
  };
}

describe("MockLinearClient.getIssue", () => {
  it("returns a clone of a seeded issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue());

    const result = await client.getIssue("issue-1");

    expect(result).toEqual(makeIssue());
  });

  it("throws when the issue was never seeded", () => {
    const client = new MockLinearClient();

    expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
  });
});

describe("MockLinearClient.searchIssues", () => {
  it("filters by state and excludes non-matching issues", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
    client.seedIssue(makeIssue({ id: "b", state: "Done" }));

    const results = await client.searchIssues({ state: "Todo" });

    expect(results.map((i) => i.id)).toEqual(["a"]);
  });

  it("further filters by projectName when provided", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Backend" }));
    client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Frontend" }));

    const results = await client.searchIssues({ state: "Todo", projectName: "Backend" });

    expect(results.map((i) => i.id)).toEqual(["a"]);
  });

  it("returns clones, not references to the seeded issues", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

    const [result] = await client.searchIssues({ state: "Todo" });
    result.title = "Mutated";

    const [again] = await client.searchIssues({ state: "Todo" });
    expect(again.title).toBe("Sample issue");
  });
});

describe("MockLinearClient.postComment", () => {
  it("records posted comments and exposes them via getPostedComments", async () => {
    const client = new MockLinearClient();

    await client.postComment("issue-1", "hello");
    await client.postComment("issue-1", "world");

    expect(client.getPostedComments()).toEqual([
      { issueId: "issue-1", body: "hello" },
      { issueId: "issue-1", body: "world" },
    ]);
  });
});

describe("MockLinearClient.updateIssueState", () => {
  it("updates the state of a seeded issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

    await client.updateIssueState("a", "Done");

    const result = await client.getIssue("a");
    expect(result.state).toBe("Done");
  });

  it("is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();

    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient.addLabel / removeLabel / listLabels", () => {
  it("adds a label only once even when called twice", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", labels: [] }));

    await client.addLabel("a", "bug");
    await client.addLabel("a", "bug");

    expect(await client.listLabels("a")).toEqual(["bug"]);
  });

  it("is a no-op adding a label to a nonexistent issue", async () => {
    const client = new MockLinearClient();

    await expect(client.addLabel("missing", "bug")).resolves.toBeUndefined();
  });

  it("removes a label from a seeded issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", labels: ["bug", "urgent"] }));

    await client.removeLabel("a", "bug");

    expect(await client.listLabels("a")).toEqual(["urgent"]);
  });

  it("is a no-op removing a label from a nonexistent issue", async () => {
    const client = new MockLinearClient();

    await expect(client.removeLabel("missing", "bug")).resolves.toBeUndefined();
  });

  it("returns an empty array of labels for a nonexistent issue", async () => {
    const client = new MockLinearClient();

    expect(await client.listLabels("missing")).toEqual([]);
  });
});
