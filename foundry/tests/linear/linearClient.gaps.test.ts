import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "ENG-1",
    title: "Some issue",
    description: "desc",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

describe("MockLinearClient.getIssue", () => {
  it("throws when the issue was never seeded", () => {
    const client = new MockLinearClient();
    expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
  });

  it("returns a clone of the seeded issue so mutating the result does not affect the store", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue());

    const first = await client.getIssue("issue-1");
    first.title = "Mutated";

    const second = await client.getIssue("issue-1");
    expect(second.title).toBe("Some issue");
  });
});

describe("MockLinearClient.searchIssues", () => {
  it("matches only issues with the requested state", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
    client.seedIssue(makeIssue({ id: "b", state: "Done" }));

    const results = await client.searchIssues({ state: "Todo" });

    expect(results.map((i) => i.id)).toEqual(["a"]);
  });

  it("filters by projectName when provided, excluding issues with no or mismatched project", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Alpha" }));
    client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Beta" }));
    client.seedIssue(makeIssue({ id: "c", state: "Todo" }));

    const results = await client.searchIssues({ state: "Todo", projectName: "Alpha" });

    expect(results.map((i) => i.id)).toEqual(["a"]);
  });

  it("returns no results when nothing matches the state filter", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

    const results = await client.searchIssues({ state: "Done" });

    expect(results).toEqual([]);
  });
});

describe("MockLinearClient.postComment / getPostedComments", () => {
  it("records posted comments and returns them via getPostedComments", async () => {
    const client = new MockLinearClient();

    await client.postComment("issue-1", "first");
    await client.postComment("issue-1", "second");

    expect(client.getPostedComments()).toEqual([
      { issueId: "issue-1", body: "first" },
      { issueId: "issue-1", body: "second" },
    ]);
  });

  it("returns a copy from getPostedComments so mutating it does not affect internal state", async () => {
    const client = new MockLinearClient();
    await client.postComment("issue-1", "first");

    const comments = client.getPostedComments();
    comments.push({ issueId: "issue-2", body: "injected" });

    expect(client.getPostedComments()).toEqual([{ issueId: "issue-1", body: "first" }]);
  });
});

describe("MockLinearClient.updateIssueState", () => {
  it("updates the state of an existing issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ state: "Todo" }));

    await client.updateIssueState("issue-1", "Done");

    const issue = await client.getIssue("issue-1");
    expect(issue.state).toBe("Done");
  });

  it("is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();

    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient.addLabel", () => {
  it("adds a new label to an existing issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["foo"] }));

    await client.addLabel("issue-1", "bar");

    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["foo", "bar"]);
  });

  it("does not duplicate a label that is already present", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["foo"] }));

    await client.addLabel("issue-1", "foo");

    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["foo"]);
  });

  it("is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();

    await expect(client.addLabel("missing", "foo")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient.removeLabel", () => {
  it("removes an existing label from an issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["foo", "bar"] }));

    await client.removeLabel("issue-1", "foo");

    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["bar"]);
  });

  it("is a no-op when the label is not present on the issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["bar"] }));

    await client.removeLabel("issue-1", "foo");

    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["bar"]);
  });

  it("is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();

    await expect(client.removeLabel("missing", "foo")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient.listLabels", () => {
  it("returns a copy of the issue's labels", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ labels: ["foo", "bar"] }));

    const labels = await client.listLabels("issue-1");

    expect(labels).toEqual(["foo", "bar"]);
  });

  it("returns an empty array when the issue does not exist", async () => {
    const client = new MockLinearClient();

    const labels = await client.listLabels("missing");

    expect(labels).toEqual([]);
  });
});
