import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    title: "Issue",
    description: "",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

describe("MockLinearClient", () => {
  it("getIssue throws for an unseeded issue and returns a clone for a seeded one", async () => {
    const client = new MockLinearClient();
    expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");

    client.seedIssue(makeIssue({ id: "issue-1", title: "Original" }));
    const fetched = await client.getIssue("issue-1");
    fetched.title = "Mutated";
    const fetchedAgain = await client.getIssue("issue-1");
    expect(fetchedAgain.title).toBe("Original");
  });

  it("searchIssues filters by state and optionally by project name", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Core" }));
    client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Other" }));
    client.seedIssue(makeIssue({ id: "c", state: "Done", project: "Core" }));

    const byState = await client.searchIssues({ state: "Todo" });
    expect(byState.map((i) => i.id).sort()).toEqual(["a", "b"]);

    const byProject = await client.searchIssues({ state: "Todo", projectName: "Core" });
    expect(byProject.map((i) => i.id)).toEqual(["a"]);
  });

  it("postComment records the comment and getPostedComments returns a snapshot copy", async () => {
    const client = new MockLinearClient();
    await client.postComment("issue-1", "hello");
    const comments = client.getPostedComments();
    expect(comments).toEqual([{ issueId: "issue-1", body: "hello" }]);

    comments.push({ issueId: "x", body: "mutated" });
    expect(client.getPostedComments()).toHaveLength(1);
  });

  it("updateIssueState updates the state of a seeded issue and is a no-op otherwise", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", state: "Todo" }));

    await client.updateIssueState("issue-1", "In Progress");
    const issue = await client.getIssue("issue-1");
    expect(issue.state).toBe("In Progress");

    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });

  it("addLabel adds a new label without duplicating an existing one", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["bug"] }));

    await client.addLabel("issue-1", "urgent");
    await client.addLabel("issue-1", "bug");

    const labels = await client.listLabels("issue-1");
    expect(labels.sort()).toEqual(["bug", "urgent"]);
  });

  it("addLabel on a missing issue is a no-op", async () => {
    const client = new MockLinearClient();
    await expect(client.addLabel("missing", "urgent")).resolves.toBeUndefined();
  });

  it("removeLabel removes an existing label and is a no-op for a missing issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["bug", "urgent"] }));

    await client.removeLabel("issue-1", "bug");
    expect(await client.listLabels("issue-1")).toEqual(["urgent"]);

    await expect(client.removeLabel("missing", "urgent")).resolves.toBeUndefined();
  });

  it("listLabels returns an empty array for a missing issue", async () => {
    const client = new MockLinearClient();
    await expect(client.listLabels("missing")).resolves.toEqual([]);
  });
});
