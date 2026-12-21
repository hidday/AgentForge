import { describe, it, expect, beforeEach } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Title",
    description: "Description",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: ["ai:todo"],
    priority: 1,
    project: "Widgets",
    ...overrides,
  };
}

describe("MockLinearClient", () => {
  let client: MockLinearClient;

  beforeEach(() => {
    client = new MockLinearClient();
  });

  it("getIssue returns a clone of the seeded issue", async () => {
    client.seedIssue(makeIssue());
    const issue = await client.getIssue("issue-1");
    expect(issue).toEqual(makeIssue());
    issue.title = "Mutated";
    expect((await client.getIssue("issue-1")).title).toBe("Title");
  });

  it("getIssue throws synchronously for an unseeded id", () => {
    expect(() => client.getIssue("missing")).toThrow(/Mock: Issue missing not found/);
  });

  it("searchIssues filters by state", async () => {
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
    client.seedIssue(makeIssue({ id: "b", state: "Done" }));
    const result = await client.searchIssues({ state: "Todo" });
    expect(result.map((i) => i.id)).toEqual(["a"]);
  });

  it("searchIssues filters by projectName when provided", async () => {
    client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Widgets" }));
    client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Gadgets" }));
    const result = await client.searchIssues({ state: "Todo", projectName: "Widgets" });
    expect(result.map((i) => i.id)).toEqual(["a"]);
  });

  it("searchIssues returns an empty array when nothing matches", async () => {
    client.seedIssue(makeIssue({ id: "a", state: "Done" }));
    const result = await client.searchIssues({ state: "Todo" });
    expect(result).toEqual([]);
  });

  it("postComment records the comment and getPostedComments returns a copy", async () => {
    await client.postComment("issue-1", "Hello world");
    const comments = client.getPostedComments();
    expect(comments).toEqual([{ issueId: "issue-1", body: "Hello world" }]);
  });

  it("updateIssueState mutates the state of a known issue", async () => {
    client.seedIssue(makeIssue({ id: "issue-1", state: "Todo" }));
    await client.updateIssueState("issue-1", "In Progress");
    const issue = await client.getIssue("issue-1");
    expect(issue.state).toBe("In Progress");
  });

  it("updateIssueState is a no-op for an unknown issue", async () => {
    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });

  it("addLabel appends a new label without duplicating an existing one", async () => {
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["ai:todo"] }));
    await client.addLabel("issue-1", "priority:high");
    await client.addLabel("issue-1", "ai:todo");
    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["ai:todo", "priority:high"]);
  });

  it("addLabel is a no-op for an unknown issue", async () => {
    await expect(client.addLabel("missing", "foo")).resolves.toBeUndefined();
  });

  it("removeLabel removes an existing label", async () => {
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["ai:todo", "priority:high"] }));
    await client.removeLabel("issue-1", "ai:todo");
    const issue = await client.getIssue("issue-1");
    expect(issue.labels).toEqual(["priority:high"]);
  });

  it("removeLabel is a no-op for an unknown issue", async () => {
    await expect(client.removeLabel("missing", "foo")).resolves.toBeUndefined();
  });

  it("listLabels returns a copy of the issue's labels", async () => {
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["a", "b"] }));
    const labels = await client.listLabels("issue-1");
    expect(labels).toEqual(["a", "b"]);
  });

  it("listLabels returns an empty array for an unknown issue", async () => {
    await expect(client.listLabels("missing")).resolves.toEqual([]);
  });
});
