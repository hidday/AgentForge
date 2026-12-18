import { describe, it, expect, beforeEach } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    title: "Title",
    description: "",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: ["bug", "urgent"],
    priority: 0,
    ...overrides,
  };
}

describe("MockLinearClient label operations", () => {
  let client: MockLinearClient;

  beforeEach(() => {
    client = new MockLinearClient();
    client.seedIssue(makeIssue());
  });

  it("listLabels returns the seeded labels", async () => {
    await expect(client.listLabels("issue-1")).resolves.toEqual(["bug", "urgent"]);
  });

  it("listLabels returns an empty array for an unknown issue", async () => {
    await expect(client.listLabels("missing")).resolves.toEqual([]);
  });

  it("removeLabel filters out the named label", async () => {
    await client.removeLabel("issue-1", "bug");

    await expect(client.listLabels("issue-1")).resolves.toEqual(["urgent"]);
  });

  it("removeLabel is a no-op when the label is not present", async () => {
    await client.removeLabel("issue-1", "nonexistent");

    await expect(client.listLabels("issue-1")).resolves.toEqual(["bug", "urgent"]);
  });

  it("removeLabel is a no-op for an unknown issue", async () => {
    await expect(client.removeLabel("missing", "bug")).resolves.toBeUndefined();
  });

  it("updateIssueState mutates the state of a seeded issue", async () => {
    await client.updateIssueState("issue-1", "Done");

    const issue = await client.getIssue("issue-1");
    expect(issue.state).toBe("Done");
  });

  it("updateIssueState is a no-op for an unknown issue", async () => {
    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });

  it("addLabel appends a new label without duplicating an existing one", async () => {
    await client.addLabel("issue-1", "new-label");
    await client.addLabel("issue-1", "bug");

    await expect(client.listLabels("issue-1")).resolves.toEqual(["bug", "urgent", "new-label"]);
  });

  it("addLabel is a no-op for an unknown issue", async () => {
    await expect(client.addLabel("missing", "bug")).resolves.toBeUndefined();
  });

  it("postComment records the comment and getPostedComments returns a snapshot", async () => {
    await client.postComment("issue-1", "hello");
    await client.postComment("issue-1", "world");

    expect(client.getPostedComments()).toEqual([
      { issueId: "issue-1", body: "hello" },
      { issueId: "issue-1", body: "world" },
    ]);
  });

  it("searchIssues matches on state and optionally project", async () => {
    client.seedIssue(makeIssue({ id: "issue-2", state: "Todo", project: "Project X" }));
    client.seedIssue(makeIssue({ id: "issue-3", state: "Done" }));

    const allTodo = await client.searchIssues({ state: "Todo" });
    expect(allTodo.map((i) => i.id).sort()).toEqual(["issue-1", "issue-2"]);

    const projectTodo = await client.searchIssues({ state: "Todo", projectName: "Project X" });
    expect(projectTodo.map((i) => i.id)).toEqual(["issue-2"]);
  });

  it("searchIssues returns no matches when no issue has the requested state", async () => {
    await expect(client.searchIssues({ state: "Canceled" })).resolves.toEqual([]);
  });

  it("getIssue throws synchronously for an unseeded issue id", () => {
    expect(() => client.getIssue("missing")).toThrow(/Mock: Issue missing not found/);
  });

  it("getIssue returns a cloned copy, not a live reference to the seeded issue", async () => {
    const issue = await client.getIssue("issue-1");
    issue.title = "Mutated";

    const again = await client.getIssue("issue-1");
    expect(again.title).toBe("Title");
  });
});
