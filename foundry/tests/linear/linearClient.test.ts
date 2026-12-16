import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "ENG-1",
    title: "Fix the bug",
    description: "Details",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 1,
    url: "https://linear.app/team/issue/ENG-1",
    project: "Core",
    team: "ENG",
    cycle: "Cycle 1",
    ...overrides,
  };
}

describe("MockLinearClient", () => {
  it("getIssue returns a cloned copy of a seeded issue", async () => {
    const client = new MockLinearClient();
    const issue = makeIssue();
    client.seedIssue(issue);

    const result = await client.getIssue("issue-1");

    expect(result).toEqual(issue);
    expect(result).not.toBe(issue);
  });

  it("getIssue throws synchronously for an issue that was never seeded", () => {
    const client = new MockLinearClient();
    expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
  });

  it("searchIssues filters by state only when no project is specified", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
    client.seedIssue(makeIssue({ id: "b", state: "Done" }));

    const results = await client.searchIssues({ state: "Todo" });

    expect(results.map((r) => r.id)).toEqual(["a"]);
  });

  it("searchIssues filters by both state and projectName", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Core" }));
    client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Other" }));

    const results = await client.searchIssues({ state: "Todo", projectName: "Core" });

    expect(results.map((r) => r.id)).toEqual(["a"]);
  });

  it("searchIssues returns an empty array when nothing matches", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

    const results = await client.searchIssues({ state: "Done" });

    expect(results).toEqual([]);
  });

  it("postComment records the comment and getPostedComments returns a snapshot", async () => {
    const client = new MockLinearClient();
    await client.postComment("issue-1", "hello world");

    expect(client.getPostedComments()).toEqual([{ issueId: "issue-1", body: "hello world" }]);
  });

  it("getPostedComments returns a copy, not a live reference", async () => {
    const client = new MockLinearClient();
    await client.postComment("issue-1", "first");
    const snapshot = client.getPostedComments();
    await client.postComment("issue-1", "second");

    expect(snapshot).toEqual([{ issueId: "issue-1", body: "first" }]);
  });

  it("updateIssueState mutates the state of an existing issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", state: "Todo" }));

    await client.updateIssueState("issue-1", "In Progress");

    const issue = await client.getIssue("issue-1");
    expect(issue.state).toBe("In Progress");
  });

  it("updateIssueState is a no-op for an issue that does not exist", async () => {
    const client = new MockLinearClient();
    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });

  it("addLabel appends a new label to an existing issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["foo"] }));

    await client.addLabel("issue-1", "bar");

    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["foo", "bar"]);
  });

  it("addLabel does not duplicate a label that is already present", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["foo"] }));

    await client.addLabel("issue-1", "foo");

    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["foo"]);
  });

  it("addLabel is a no-op for an issue that does not exist", async () => {
    const client = new MockLinearClient();
    await expect(client.addLabel("missing", "foo")).resolves.toBeUndefined();
  });

  it("removeLabel removes an existing label from an issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["foo", "bar"] }));

    await client.removeLabel("issue-1", "foo");

    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["bar"]);
  });

  it("removeLabel is a no-op when the label is not present", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["bar"] }));

    await client.removeLabel("issue-1", "foo");

    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["bar"]);
  });

  it("removeLabel is a no-op for an issue that does not exist", async () => {
    const client = new MockLinearClient();
    await expect(client.removeLabel("missing", "foo")).resolves.toBeUndefined();
  });

  it("listLabels returns a copy of an existing issue's labels", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["foo", "bar"] }));

    const labels = await client.listLabels("issue-1");

    expect(labels).toEqual(["foo", "bar"]);
  });

  it("listLabels returns an empty array for an issue that does not exist", async () => {
    const client = new MockLinearClient();
    await expect(client.listLabels("missing")).resolves.toEqual([]);
  });
});
