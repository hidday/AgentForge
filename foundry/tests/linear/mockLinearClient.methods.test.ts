import { describe, it, expect } from "vitest";
import { MockLinearClient, type LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> & { id: string }): LinearIssue {
  return {
    title: "Issue",
    description: "",
    branchName: "ai/issue",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

describe("MockLinearClient.getIssue", () => {
  it("returns a clone of the seeded issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", title: "Fix bug" }));

    const issue = await client.getIssue("i1");

    expect(issue.title).toBe("Fix bug");
  });

  it("throws synchronously when the issue was never seeded", () => {
    const client = new MockLinearClient();
    expect(() => client.getIssue("missing")).toThrow("Mock: Issue missing not found");
  });
});

describe("MockLinearClient.searchIssues", () => {
  it("filters by workflow state", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", state: "Todo" }));
    client.seedIssue(makeIssue({ id: "i2", state: "Done" }));

    const results = await client.searchIssues({ state: "Todo" });

    expect(results.map((i) => i.id)).toEqual(["i1"]);
  });

  it("further filters by projectName when provided", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", state: "Todo", project: "Alpha" }));
    client.seedIssue(makeIssue({ id: "i2", state: "Todo", project: "Beta" }));

    const results = await client.searchIssues({ state: "Todo", projectName: "Alpha" });

    expect(results.map((i) => i.id)).toEqual(["i1"]);
  });

  it("returns clones, not live references to the seeded issues", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", state: "Todo" }));

    const [result] = await client.searchIssues({ state: "Todo" });
    result.title = "Mutated";

    const issue = await client.getIssue("i1");
    expect(issue.title).not.toBe("Mutated");
  });
});

describe("MockLinearClient.postComment / getPostedComments", () => {
  it("records posted comments in order", async () => {
    const client = new MockLinearClient();
    await client.postComment("i1", "first");
    await client.postComment("i1", "second");

    expect(client.getPostedComments()).toEqual([
      { issueId: "i1", body: "first" },
      { issueId: "i1", body: "second" },
    ]);
  });
});

describe("MockLinearClient.updateIssueState", () => {
  it("updates the state of a seeded issue", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", state: "Todo" }));

    await client.updateIssueState("i1", "Done");

    expect((await client.getIssue("i1")).state).toBe("Done");
  });

  it("is a no-op for an issue that was never seeded", async () => {
    const client = new MockLinearClient();
    await expect(client.updateIssueState("missing", "Done")).resolves.toBeUndefined();
  });
});

describe("MockLinearClient.addLabel / removeLabel / listLabels", () => {
  it("adds a label and avoids duplicates", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", labels: ["existing"] }));

    await client.addLabel("i1", "new-label");
    await client.addLabel("i1", "new-label");

    expect(await client.listLabels("i1")).toEqual(["existing", "new-label"]);
  });

  it("removes a label", async () => {
    const client = new MockLinearClient();
    client.seedIssue(makeIssue({ id: "i1", labels: ["a", "b"] }));

    await client.removeLabel("i1", "a");

    expect(await client.listLabels("i1")).toEqual(["b"]);
  });

  it("addLabel/removeLabel are no-ops for an unseeded issue", async () => {
    const client = new MockLinearClient();
    await expect(client.addLabel("missing", "x")).resolves.toBeUndefined();
    await expect(client.removeLabel("missing", "x")).resolves.toBeUndefined();
  });

  it("listLabels returns an empty array for an unseeded issue", async () => {
    const client = new MockLinearClient();
    expect(await client.listLabels("missing")).toEqual([]);
  });
});
