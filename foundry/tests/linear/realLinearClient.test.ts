import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

interface FakeIssue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  branchName: string;
  priority: number;
  url: string;
  labelIds: string[];
  parent?: Promise<FakeIssue | null>;
  state: Promise<{ id: string; name: string } | null>;
  project: Promise<{ name: string } | null>;
  cycle: Promise<{ name: string } | null>;
  team: Promise<{ id: string; key: string } | null>;
  labels: () => Promise<{ nodes: Array<{ id: string; name: string }> }>;
  inverseRelations?: () => Promise<{
    nodes: Array<{ id: string; type: string; issue: Promise<FakeIssue> }>;
  }>;
}

function makeFakeIssue(overrides: Partial<FakeIssue> & { id: string }): FakeIssue {
  return {
    identifier: "PRY-1",
    title: "Issue title",
    description: "Issue description",
    branchName: "ai/issue-1",
    priority: 0,
    url: "https://linear.app/team/issue/PRY-1",
    labelIds: [],
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve(null),
    cycle: Promise.resolve(null),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [] }),
    ...overrides,
  };
}

function makeClient() {
  const logger = makeLogger();
  const client = new RealLinearClient("test-key", logger as never);
  const sdk = {
    issue: vi.fn(),
    issues: vi.fn(),
    createComment: vi.fn(),
    updateIssue: vi.fn(),
    team: vi.fn(),
    issueLabels: vi.fn(),
    createIssueLabel: vi.fn(),
  };
  (client as unknown as { sdk: typeof sdk }).sdk = sdk;
  return { client, sdk, logger };
}

describe("RealLinearClient.getIssue", () => {
  it("maps SDK fields to the LinearIssue shape, including project/team/cycle names", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
      project: Promise.resolve({ name: "Widgets" }),
      cycle: Promise.resolve({ name: "Cycle 4" }),
      team: Promise.resolve({ id: "t1", key: "PRY" }),
    });
    sdk.issue.mockResolvedValue(issue);

    const result = await client.getIssue("issue-1");

    expect(result).toEqual({
      id: "issue-1",
      identifier: "PRY-1",
      title: "Issue title",
      description: "Issue description",
      branchName: "ai/issue-1",
      state: "Todo",
      labels: ["bug"],
      priority: 0,
      url: "https://linear.app/team/issue/PRY-1",
      project: "Widgets",
      team: "PRY",
      cycle: "Cycle 4",
    });
  });

  it("defaults to an empty labels array when the labels connection is nullish", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", labels: () => Promise.resolve(undefined as never) });
    sdk.issue.mockResolvedValue(issue);

    const result = await client.getIssue("issue-1");

    expect(result.labels).toEqual([]);
  });

  it("defaults missing description to empty string and missing state to 'Unknown'", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      description: null,
      state: Promise.resolve(null),
      project: Promise.resolve(null),
      cycle: Promise.resolve(null),
      team: Promise.resolve(null),
    });
    sdk.issue.mockResolvedValue(issue);

    const result = await client.getIssue("issue-1");

    expect(result.description).toBe("");
    expect(result.state).toBe("Unknown");
    expect(result.project).toBeUndefined();
    expect(result.team).toBeUndefined();
    expect(result.cycle).toBeUndefined();
  });
});

describe("RealLinearClient.getRelatedContext blocker hydration failure", () => {
  it("logs a warning and drops a blocker whose relation.issue promise rejects", async () => {
    const { client, sdk, logger } = makeClient();
    const focus = makeFakeIssue({
      id: "focus-id",
      parent: Promise.resolve(null),
      inverseRelations: () =>
        Promise.resolve({
          nodes: [
            {
              id: "rel-1",
              type: "blocks",
              issue: Promise.reject(new Error("blocker fetch failed")),
            },
          ],
        }),
    });
    sdk.issue.mockResolvedValue(focus);

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.blockers).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ relationId: "rel-1", focusIssueId: "focus-id" }),
      "Failed to hydrate blocker issue from relation",
    );
  });
});

describe("RealLinearClient.searchIssues", () => {
  it("builds a state filter and maps each issue in the connection", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1" });
    sdk.issues.mockResolvedValue({ nodes: [issue] });

    const result = await client.searchIssues({ state: "Todo" });

    expect(sdk.issues).toHaveBeenCalledWith({ filter: { state: { name: { eq: "Todo" } } } });
    expect(result).toEqual([
      expect.objectContaining({ id: "issue-1", state: "Todo" }),
    ]);
  });

  it("includes project and cycle names when the issue has them", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      project: Promise.resolve({ name: "Widgets" }),
      cycle: Promise.resolve({ name: "Cycle 4" }),
    });
    sdk.issues.mockResolvedValue({ nodes: [issue] });

    const result = await client.searchIssues({ state: "Todo" });

    expect(result[0]).toEqual(
      expect.objectContaining({ project: "Widgets", cycle: "Cycle 4" }),
    );
  });

  it("adds project, assignee and team filters when provided", async () => {
    const { client, sdk } = makeClient();
    sdk.issues.mockResolvedValue({ nodes: [] });

    await client.searchIssues({
      state: "Todo",
      projectName: "Widgets",
      assigneeMe: true,
      team: "PRY",
    });

    expect(sdk.issues).toHaveBeenCalledWith({
      filter: {
        state: { name: { eq: "Todo" } },
        project: { name: { eq: "Widgets" } },
        assignee: { isMe: { eq: true } },
        team: { or: [{ name: { eq: "PRY" } }, { key: { eq: "PRY" } }] },
      },
    });
  });

  it("returns an empty array when the connection has no nodes", async () => {
    const { client, sdk } = makeClient();
    sdk.issues.mockResolvedValue({ nodes: undefined });
    await expect(client.searchIssues({ state: "Todo" })).resolves.toEqual([]);
  });

  it("defaults to empty labels and no team when an issue's connections are nullish", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      labels: () => Promise.resolve(undefined as never),
      team: Promise.resolve(null),
    });
    sdk.issues.mockResolvedValue({ nodes: [issue] });

    const result = await client.searchIssues({ state: "Todo" });

    expect(result[0]).toEqual(expect.objectContaining({ labels: [], team: undefined }));
  });

  it("treats a null description as an empty string", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", description: null });
    sdk.issues.mockResolvedValue({ nodes: [issue] });

    const result = await client.searchIssues({ state: "Todo" });

    expect(result[0].description).toBe("");
  });
});

describe("RealLinearClient.postComment", () => {
  it("calls the SDK createComment with issueId and body", async () => {
    const { client, sdk } = makeClient();
    sdk.createComment.mockResolvedValue({});
    await client.postComment("issue-1", "Hello");
    expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "Hello" });
  });
});

describe("RealLinearClient.updateIssueState", () => {
  it("resolves the state id by name and updates the issue", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    sdk.issue.mockResolvedValue(issue);
    sdk.team.mockResolvedValue({
      states: () =>
        Promise.resolve({ nodes: [{ id: "state-id-1", name: "In Progress" }] }),
    });
    sdk.updateIssue.mockResolvedValue({});

    await client.updateIssueState("issue-1", "In Progress");

    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-id-1" });
  });

  it("warns and skips when the issue has no team", async () => {
    const { client, sdk, logger } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", team: Promise.resolve(null) });
    sdk.issue.mockResolvedValue(issue);

    await client.updateIssueState("issue-1", "In Progress");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("warns and skips when the state name cannot be found for the team", async () => {
    const { client, sdk, logger } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    sdk.issue.mockResolvedValue(issue);
    sdk.team.mockResolvedValue({ states: () => Promise.resolve({ nodes: [] }) });

    await client.updateIssueState("issue-1", "Nonexistent");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("caches the team's state map across calls (only fetches states once)", async () => {
    const { client, sdk } = makeClient();
    const issue1 = makeFakeIssue({ id: "issue-1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    const issue2 = makeFakeIssue({ id: "issue-2", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    sdk.issue.mockResolvedValueOnce(issue1).mockResolvedValueOnce(issue2);
    const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "s1", name: "Done" }] });
    sdk.team.mockResolvedValue({ states: statesFn });

    await client.updateIssueState("issue-1", "Done");
    await client.updateIssueState("issue-2", "Done");

    expect(sdk.team).toHaveBeenCalledTimes(1);
  });
});

describe("RealLinearClient.addLabel", () => {
  it("adds a new label id to the issue's labelIds when resolved via cache miss (create path)", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      labelIds: ["existing-id"],
      team: Promise.resolve({ id: "team-1", key: "PRY" }),
    });
    sdk.issue.mockResolvedValue(issue);
    sdk.issueLabels.mockResolvedValue({ nodes: [] });
    sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve({ id: "new-label-id" }) });
    sdk.updateIssue.mockResolvedValue({});

    await client.addLabel("issue-1", "urgent");

    expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent", teamId: "team-1" });
    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", {
      labelIds: ["existing-id", "new-label-id"],
    });
  });

  it("reuses an existing label found by name instead of creating one", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", labelIds: [] });
    sdk.issue.mockResolvedValue(issue);
    sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "existing-label-id" }] });
    sdk.updateIssue.mockResolvedValue({});

    await client.addLabel("issue-1", "bug");

    expect(sdk.createIssueLabel).not.toHaveBeenCalled();
    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["existing-label-id"] });
  });

  it("does not duplicate a label id the issue already has", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", labelIds: ["label-x"] });
    sdk.issue.mockResolvedValue(issue);
    sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-x" }] });

    await client.addLabel("issue-1", "bug");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("throws when label creation succeeds but returns no issueLabel", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", labelIds: [] });
    sdk.issue.mockResolvedValue(issue);
    sdk.issueLabels.mockResolvedValue({ nodes: [] });
    sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve(null) });

    await expect(client.addLabel("issue-1", "urgent")).rejects.toThrow(
      /Failed to create label: urgent/,
    );
  });

  it("creates a team-less label when the issue has no team", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", labelIds: [], team: Promise.resolve(null) });
    sdk.issue.mockResolvedValue(issue);
    sdk.issueLabels.mockResolvedValue({ nodes: [] });
    sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve({ id: "new-id" }) });
    sdk.updateIssue.mockResolvedValue({});

    await client.addLabel("issue-1", "urgent");

    expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent" });
  });

  it("caches label resolution across calls (second add of the same label skips lookup)", async () => {
    const { client, sdk } = makeClient();
    const issue1 = makeFakeIssue({ id: "issue-1", labelIds: [] });
    const issue2 = makeFakeIssue({ id: "issue-2", labelIds: [] });
    sdk.issue.mockResolvedValueOnce(issue1).mockResolvedValueOnce(issue2);
    sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-x" }] });
    sdk.updateIssue.mockResolvedValue({});

    await client.addLabel("issue-1", "bug");
    await client.addLabel("issue-2", "bug");

    expect(sdk.issueLabels).toHaveBeenCalledTimes(1);
  });
});

describe("RealLinearClient.removeLabel", () => {
  it("removes a label by looking it up by name when not cached", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      labelIds: ["label-a", "label-b"],
      labels: () => Promise.resolve({ nodes: [{ id: "label-a", name: "bug" }] }),
    });
    sdk.issue.mockResolvedValue(issue);
    sdk.updateIssue.mockResolvedValue({});

    await client.removeLabel("issue-1", "bug");

    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-b"] });
  });

  it("is a no-op when the named label is not found on the issue", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      labelIds: ["label-a"],
      labels: () => Promise.resolve({ nodes: [] }),
    });
    sdk.issue.mockResolvedValue(issue);

    await client.removeLabel("issue-1", "missing-label");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("uses the cached label id on a subsequent removal without calling labels() again", async () => {
    const { client, sdk } = makeClient();
    const labelsFn = vi.fn().mockResolvedValue({ nodes: [{ id: "label-a", name: "bug" }] });
    const issue1 = makeFakeIssue({ id: "issue-1", labelIds: ["label-a"], labels: labelsFn });
    const issue2 = makeFakeIssue({ id: "issue-2", labelIds: ["label-a"], labels: labelsFn });
    sdk.issue.mockResolvedValueOnce(issue1).mockResolvedValueOnce(issue2);
    sdk.updateIssue.mockResolvedValue({});

    await client.removeLabel("issue-1", "bug");
    await client.removeLabel("issue-2", "bug");

    expect(labelsFn).toHaveBeenCalledTimes(1);
    expect(sdk.updateIssue).toHaveBeenLastCalledWith("issue-2", { labelIds: [] });
  });
});

describe("RealLinearClient.listLabels", () => {
  it("returns label names and populates the label id cache as a side effect", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }, { id: "l2", name: "urgent" }] }),
    });
    sdk.issue.mockResolvedValue(issue);

    const names = await client.listLabels("issue-1");

    expect(names).toEqual(["bug", "urgent"]);
  });

  it("returns an empty array when the issue has no labels", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({ id: "issue-1", labels: () => Promise.resolve({ nodes: [] }) });
    sdk.issue.mockResolvedValue(issue);

    await expect(client.listLabels("issue-1")).resolves.toEqual([]);
  });

  it("returns an empty array when the labels connection itself is nullish", async () => {
    const { client, sdk } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      labels: () => Promise.resolve(undefined as never),
    });
    sdk.issue.mockResolvedValue(issue);

    await expect(client.listLabels("issue-1")).resolves.toEqual([]);
  });
});

describe("RealLinearClient.updateIssueState with a nullish states connection", () => {
  it("finds no state id when the team's states() resolves without a nodes array", async () => {
    const { client, sdk, logger } = makeClient();
    const issue = makeFakeIssue({
      id: "issue-1",
      team: Promise.resolve({ id: "team-1", key: "PRY" }),
    });
    sdk.issue.mockResolvedValue(issue);
    sdk.team.mockResolvedValue({ states: () => Promise.resolve(undefined as never) });

    await client.updateIssueState("issue-1", "Done");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });
});
