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
    priority: 1,
    ...overrides,
  };
}

describe("MockLinearClient.getIssue", () => {
  it("returns a copy of a seeded issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue());

    const issue = await client.getIssue("issue-1");

    expect(issue).toEqual(makeIssue());
  });

  it("throws for an issue id that was never seeded", () => {
    const client = new MockLinearClient();
    expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
  });

  it("returns a distinct top-level object on each call", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ title: "Original" }));

    const first = await client.getIssue("issue-1");
    first.title = "Mutated";

    const second = await client.getIssue("issue-1");
    expect(second.title).toBe("Original");
  });
});

describe("MockLinearClient.searchIssues", () => {
  it("matches issues by workflow state", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", state: "Todo" }));
    client.seedIssue(makeIssue({ id: "i2", state: "Done" }));

    const result = await client.searchIssues({ state: "Todo" });

    expect(result.map((i) => i.id)).toEqual(["i1"]);
  });

  it("further filters by project name when given", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", state: "Todo", project: "Roadmap" }));
    client.seedIssue(makeIssue({ id: "i2", state: "Todo", project: "Other" }));

    const result = await client.searchIssues({ state: "Todo", projectName: "Roadmap" });

    expect(result.map((i) => i.id)).toEqual(["i1"]);
  });

  it("returns an empty array when nothing matches", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ state: "Done" }));

    const result = await client.searchIssues({ state: "Todo" });

    expect(result).toEqual([]);
  });
});

describe("MockLinearClient.postComment / getPostedComments", () => {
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
    client.seedIssue(makeIssue());

    await client.updateIssueState("issue-1", "Done");

    expect((await client.getIssue("issue-1")).state).toBe("Done");
  });

  it("is a silent no-op for an unseeded issue", async () => {
    const client = new MockLinearClient();
    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient label management", () => {
  it("addLabel adds a new label without duplicating an existing one", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["a"] }));

    await client.addLabel("issue-1", "a");
    await client.addLabel("issue-1", "b");

    expect(await client.listLabels("issue-1")).toEqual(["a", "b"]);
  });

  it("removeLabel removes only the matching label", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["a", "b", "c"] }));

    await client.removeLabel("issue-1", "b");

    expect(await client.listLabels("issue-1")).toEqual(["a", "c"]);
  });

  it("listLabels returns an empty array for an unseeded issue", async () => {
    const client = new MockLinearClient();
    expect(await client.listLabels("missing")).toEqual([]);
  });

  it("addLabel and removeLabel are no-ops for an unseeded issue", async () => {
    const client = new MockLinearClient();
    await expect(client.addLabel("missing", "x")).resolves.toBeUndefined();
    await expect(client.removeLabel("missing", "x")).resolves.toBeUndefined();
  });
});
