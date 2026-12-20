import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "ENG-1",
    title: "Fix the thing",
    description: "desc",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 1,
    ...overrides,
  };
}

describe("MockLinearClient.getIssue", () => {
  it("returns a clone of the seeded issue", async () => {
    const client = new MockLinearClient();
    const issue = makeIssue();
    client.seedIssue(issue);

    const result = await client.getIssue("issue-1");

    expect(result).toEqual(issue);
    result.title = "mutated";
    expect((await client.getIssue("issue-1")).title).toBe("Fix the thing");
  });

  it("throws synchronously when the issue was not seeded", () => {
    const client = new MockLinearClient();
    expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
  });
});

describe("MockLinearClient.searchIssues", () => {
  it("filters by state", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
    client.seedIssue(makeIssue({ id: "b", state: "Done" }));

    const result = await client.searchIssues({ state: "Todo" });

    expect(result.map((i) => i.id)).toEqual(["a"]);
  });

  it("filters by projectName when provided, in addition to state", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Alpha" }));
    client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Beta" }));

    const result = await client.searchIssues({ state: "Todo", projectName: "Alpha" });

    expect(result.map((i) => i.id)).toEqual(["a"]);
  });

  it("returns an empty array when nothing matches", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

    expect(await client.searchIssues({ state: "Done" })).toEqual([]);
  });
});

describe("MockLinearClient.postComment / getPostedComments", () => {
  it("records posted comments and returns a defensive copy", async () => {
    const client = new MockLinearClient();
    await client.postComment("issue-1", "first");
    await client.postComment("issue-1", "second");

    const posted = client.getPostedComments();
    expect(posted).toEqual([
      { issueId: "issue-1", body: "first" },
      { issueId: "issue-1", body: "second" },
    ]);

    posted.push({ issueId: "x", body: "y" });
    expect(client.getPostedComments()).toHaveLength(2);
  });
});

describe("MockLinearClient.updateIssueState", () => {
  it("updates the state of an existing issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ state: "Todo" }));

    await client.updateIssueState("issue-1", "Done");

    expect((await client.getIssue("issue-1")).state).toBe("Done");
  });

  it("is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();
    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient.addLabel", () => {
  it("adds a label to an existing issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["bug"] }));

    await client.addLabel("issue-1", "urgent");

    expect(await client.listLabels("issue-1")).toEqual(["bug", "urgent"]);
  });

  it("does not add a duplicate label", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["bug"] }));

    await client.addLabel("issue-1", "bug");

    expect(await client.listLabels("issue-1")).toEqual(["bug"]);
  });

  it("is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();
    await expect(client.addLabel("missing", "bug")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient.removeLabel", () => {
  it("removes a label from an existing issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["bug", "urgent"] }));

    await client.removeLabel("issue-1", "bug");

    expect(await client.listLabels("issue-1")).toEqual(["urgent"]);
  });

  it("is a no-op when removing a label that is not present", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["bug"] }));

    await client.removeLabel("issue-1", "missing-label");

    expect(await client.listLabels("issue-1")).toEqual(["bug"]);
  });

  it("is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();
    await expect(client.removeLabel("missing", "bug")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient.listLabels", () => {
  it("returns an empty array for an issue that does not exist", async () => {
    const client = new MockLinearClient();
    expect(await client.listLabels("missing")).toEqual([]);
  });

  it("returns a defensive copy of the labels array", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["bug"] }));

    const labels = await client.listLabels("issue-1");
    labels.push("mutated");

    expect(await client.listLabels("issue-1")).toEqual(["bug"]);
  });
});
