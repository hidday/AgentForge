import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "LIN-1",
    title: "Test issue",
    description: "Test description",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 1,
    url: "https://linear.app/team/issue/LIN-1",
    project: "Backend",
    team: "LIN",
    cycle: "Sprint 1",
    ...overrides,
  };
}

describe("MockLinearClient core CRUD", () => {
  it("getIssue returns a deep copy of a seeded issue", async () => {
    const client = new MockLinearClient();
    const issue = makeIssue();
    client.seedIssue(issue);

    const result = await client.getIssue("issue-1");

    expect(result).toEqual(issue);
    result.title = "Mutated";
    expect((await client.getIssue("issue-1")).title).toBe("Test issue");
  });

  it("getIssue throws for an issue id that was never seeded", () => {
    const client = new MockLinearClient();

    expect(() => client.getIssue("nonexistent")).toThrow("Mock: Issue nonexistent not found");
  });

  it("searchIssues filters by state only", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));
    client.seedIssue(makeIssue({ id: "b", state: "Done" }));

    const results = await client.searchIssues({ state: "Todo" });

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("a");
  });

  it("searchIssues filters by projectName in addition to state", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo", project: "Backend" }));
    client.seedIssue(makeIssue({ id: "b", state: "Todo", project: "Frontend" }));

    const results = await client.searchIssues({ state: "Todo", projectName: "Frontend" });

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("b");
  });

  it("searchIssues returns an empty array when nothing matches", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "a", state: "Todo" }));

    const results = await client.searchIssues({ state: "Done" });

    expect(results).toEqual([]);
  });

  it("postComment records the comment and getPostedComments returns a copy", async () => {
    const client = new MockLinearClient();

    await client.postComment("issue-1", "hello world");
    const comments = client.getPostedComments();

    expect(comments).toEqual([{ issueId: "issue-1", body: "hello world" }]);

    comments.push({ issueId: "issue-2", body: "should not persist" });
    expect(client.getPostedComments()).toHaveLength(1);
  });

  it("updateIssueState mutates the seeded issue's state", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", state: "Todo" }));

    await client.updateIssueState("issue-1", "In Progress");

    expect((await client.getIssue("issue-1")).state).toBe("In Progress");
  });

  it("updateIssueState is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();

    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });

  it("addLabel appends a new label and does not duplicate an existing one", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["bug"] }));

    await client.addLabel("issue-1", "urgent");
    await client.addLabel("issue-1", "bug");

    expect(await client.listLabels("issue-1")).toEqual(["bug", "urgent"]);
  });

  it("addLabel is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();

    await expect(client.addLabel("missing", "urgent")).resolves.toBeUndefined();
  });

  it("removeLabel removes an existing label and no-ops for one not present", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["bug", "urgent"] }));

    await client.removeLabel("issue-1", "bug");
    await client.removeLabel("issue-1", "not-there");

    expect(await client.listLabels("issue-1")).toEqual(["urgent"]);
  });

  it("removeLabel is a no-op when the issue does not exist", async () => {
    const client = new MockLinearClient();

    await expect(client.removeLabel("missing", "bug")).resolves.toBeUndefined();
  });

  it("listLabels returns an empty array for an unseeded issue", async () => {
    const client = new MockLinearClient();

    expect(await client.listLabels("missing")).toEqual([]);
  });

  it("listLabels returns a copy that does not alias the stored labels array", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "issue-1", labels: ["bug"] }));

    const labels = await client.listLabels("issue-1");
    labels.push("mutated");

    expect(await client.listLabels("issue-1")).toEqual(["bug"]);
  });
});
