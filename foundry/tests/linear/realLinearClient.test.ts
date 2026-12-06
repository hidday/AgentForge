import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

type FakeSdk = {
  issue: ReturnType<typeof vi.fn>;
  issues: ReturnType<typeof vi.fn>;
  createComment: ReturnType<typeof vi.fn>;
  updateIssue: ReturnType<typeof vi.fn>;
  team: ReturnType<typeof vi.fn>;
  issueLabels: ReturnType<typeof vi.fn>;
  createIssueLabel: ReturnType<typeof vi.fn>;
};

function makeFakeSdk(overrides: Partial<FakeSdk> = {}): FakeSdk {
  return {
    issue: vi.fn(),
    issues: vi.fn(),
    createComment: vi.fn().mockResolvedValue({}),
    updateIssue: vi.fn().mockResolvedValue({}),
    team: vi.fn(),
    issueLabels: vi.fn(),
    createIssueLabel: vi.fn(),
    ...overrides,
  };
}

function makeClient(sdk: FakeSdk, logger = makeLogger()) {
  const client = new RealLinearClient("test-key", logger as never);
  (client as unknown as { sdk: FakeSdk }).sdk = sdk;
  return { client, logger };
}

describe("RealLinearClient.getIssue", () => {
  it("maps the SDK issue into a LinearIssue, defaulting a null description", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        id: "id-1",
        identifier: "PRY-1",
        title: "Title",
        description: null,
        branchName: "ai/pry-1",
        priority: 2,
        url: "https://linear.app/team/issue/PRY-1",
        labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
        state: Promise.resolve({ id: "s1", name: "Todo" }),
        project: Promise.resolve({ name: "Platform" }),
        cycle: Promise.resolve({ name: "Sprint 1" }),
        team: Promise.resolve({ id: "t1", key: "PRY" }),
      }),
    });
    const { client } = makeClient(sdk);

    const issue = await client.getIssue("id-1");

    expect(issue).toEqual({
      id: "id-1",
      identifier: "PRY-1",
      title: "Title",
      description: "",
      branchName: "ai/pry-1",
      state: "Todo",
      labels: ["bug"],
      priority: 2,
      url: "https://linear.app/team/issue/PRY-1",
      project: "Platform",
      team: "PRY",
      cycle: "Sprint 1",
    });
  });

  it("defaults labels to an empty array when the labels connection has no nodes", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        id: "id-3",
        identifier: "PRY-3",
        title: "Title 3",
        description: "desc",
        branchName: "ai/pry-3",
        priority: 0,
        url: "https://linear.app/team/issue/PRY-3",
        labels: () => Promise.resolve(undefined),
        state: Promise.resolve({ name: "Todo" }),
        project: Promise.resolve(null),
        cycle: Promise.resolve(null),
        team: Promise.resolve(null),
      }),
    });
    const { client } = makeClient(sdk);

    const issue = await client.getIssue("id-3");

    expect(issue.labels).toEqual([]);
  });

  it("defaults state/project/team/cycle when their relations are absent", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        id: "id-2",
        identifier: "PRY-2",
        title: "Title 2",
        description: "desc",
        branchName: "ai/pry-2",
        priority: 0,
        url: "https://linear.app/team/issue/PRY-2",
        labels: () => Promise.resolve({ nodes: [] }),
        state: Promise.resolve(null),
        project: Promise.resolve(null),
        cycle: Promise.resolve(null),
        team: Promise.resolve(null),
      }),
    });
    const { client } = makeClient(sdk);

    const issue = await client.getIssue("id-2");

    expect(issue.state).toBe("Unknown");
    expect(issue.project).toBeUndefined();
    expect(issue.team).toBeUndefined();
    expect(issue.cycle).toBeUndefined();
    expect(issue.labels).toEqual([]);
  });
});

describe("RealLinearClient.getRelatedContext blocker hydration failure", () => {
  it("logs a warning and drops a blocker whose relation.issue rejects", async () => {
    const goodBlocker = {
      id: "blocker-ok",
      identifier: "PRY-101",
      title: "Good blocker",
      description: "desc",
      labels: () => Promise.resolve({ nodes: [] }),
      state: Promise.resolve({ name: "Todo" }),
      priority: 0,
      url: "https://linear.app/team/issue/PRY-101",
    };
    const focusIssue = {
      id: "focus-id",
      parent: Promise.resolve(null),
      inverseRelations: () =>
        Promise.resolve({
          nodes: [
            { id: "rel-bad", type: "blocks", issue: Promise.reject(new Error("fetch failed")) },
            { id: "rel-good", type: "blocks", issue: Promise.resolve(goodBlocker) },
          ],
        }),
    };
    const sdk = makeFakeSdk({ issue: vi.fn().mockResolvedValue(focusIssue) });
    const { client, logger } = makeClient(sdk);

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.blockers).toHaveLength(1);
    expect(ctx.blockers[0].id).toBe("blocker-ok");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ relationId: "rel-bad", focusIssueId: "focus-id" }),
      "Failed to hydrate blocker issue from relation",
    );
  });
});

describe("RealLinearClient.getRelatedContext missing connection fallbacks", () => {
  it("treats a missing inverseRelations nodes list and missing parent/blocker labels/state as empty defaults", async () => {
    const parent = {
      id: "parent-id",
      identifier: "PRY-100",
      title: "Parent",
      description: "desc",
      priority: 0,
      url: "https://linear.app/team/issue/PRY-100",
      labels: () => Promise.resolve(undefined),
      state: Promise.resolve(null),
    };
    const focusIssue = {
      id: "focus-id",
      parent: Promise.resolve(parent),
      // inverseRelations resolves without a `nodes` property at all.
      inverseRelations: () => Promise.resolve(undefined),
    };
    const sdk = makeFakeSdk({ issue: vi.fn().mockResolvedValue(focusIssue) });
    const { client } = makeClient(sdk);

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.blockers).toEqual([]);
    expect(ctx.parent).toEqual({
      id: "parent-id",
      identifier: "PRY-100",
      title: "Parent",
      description: "desc",
      state: "Unknown",
      labels: [],
      priority: 0,
      url: "https://linear.app/team/issue/PRY-100",
    });
  });
});

describe("RealLinearClient.searchIssues", () => {
  it("builds a GraphQL filter from projectName, assigneeMe and team, and maps results", async () => {
    const sdk = makeFakeSdk({
      issues: vi.fn().mockResolvedValue({
        nodes: [
          {
            id: "id-1",
            identifier: "PRY-1",
            title: "Issue 1",
            description: "desc",
            branchName: "ai/pry-1",
            priority: 1,
            url: "https://linear.app/team/issue/PRY-1",
            labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
            project: Promise.resolve({ name: "Platform" }),
            cycle: Promise.resolve({ name: "Sprint 1" }),
            team: Promise.resolve({ id: "t1", key: "PRY" }),
          },
        ],
      }),
    });
    const { client, logger } = makeClient(sdk);

    const results = await client.searchIssues({
      projectName: "Platform",
      assigneeMe: true,
      team: "PRY",
      state: "Todo",
    });

    expect(sdk.issues).toHaveBeenCalledWith({
      filter: {
        state: { name: { eq: "Todo" } },
        project: { name: { eq: "Platform" } },
        assignee: { isMe: { eq: true } },
        team: { or: [{ name: { eq: "PRY" } }, { key: { eq: "PRY" } }] },
      },
    });
    expect(results).toEqual([
      {
        id: "id-1",
        identifier: "PRY-1",
        title: "Issue 1",
        description: "desc",
        branchName: "ai/pry-1",
        state: "Todo",
        labels: ["bug"],
        priority: 1,
        url: "https://linear.app/team/issue/PRY-1",
        project: "Platform",
        team: "PRY",
        cycle: "Sprint 1",
      },
    ]);
    expect(logger.info).toHaveBeenCalled();
  });

  it("omits optional filter fields when not provided and returns an empty list for no matches", async () => {
    const sdk = makeFakeSdk({ issues: vi.fn().mockResolvedValue({ nodes: [] }) });
    const { client } = makeClient(sdk);

    const results = await client.searchIssues({ state: "Todo" });

    expect(sdk.issues).toHaveBeenCalledWith({ filter: { state: { name: { eq: "Todo" } } } });
    expect(results).toEqual([]);
  });

  it("returns an empty list when the issues connection itself has no nodes property", async () => {
    const sdk = makeFakeSdk({ issues: vi.fn().mockResolvedValue(undefined) });
    const { client } = makeClient(sdk);

    await expect(client.searchIssues({ state: "Todo" })).resolves.toEqual([]);
  });

  it("defaults a result issue's labels to an empty array when its labels connection has no nodes", async () => {
    const sdk = makeFakeSdk({
      issues: vi.fn().mockResolvedValue({
        nodes: [
          {
            id: "id-3",
            identifier: "PRY-3",
            title: "Issue 3",
            description: "desc",
            branchName: "ai/pry-3",
            priority: 0,
            url: "https://linear.app/team/issue/PRY-3",
            labels: () => Promise.resolve(undefined),
            project: Promise.resolve(null),
            cycle: Promise.resolve(null),
            team: Promise.resolve(null),
          },
        ],
      }),
    });
    const { client } = makeClient(sdk);

    const results = await client.searchIssues({ state: "Todo" });

    expect(results[0].labels).toEqual([]);
  });

  it("handles a missing nodes array and a missing team on a result issue", async () => {
    const sdk = makeFakeSdk({
      issues: vi.fn().mockResolvedValue({
        nodes: [
          {
            id: "id-2",
            identifier: "PRY-2",
            title: "Issue 2",
            description: null,
            branchName: "ai/pry-2",
            priority: 0,
            url: "https://linear.app/team/issue/PRY-2",
            labels: () => Promise.resolve({ nodes: [] }),
            project: Promise.resolve(null),
            cycle: Promise.resolve(null),
            team: Promise.resolve(null),
          },
        ],
      }),
    });
    const { client } = makeClient(sdk);

    const results = await client.searchIssues({ state: "Todo" });

    expect(results[0].team).toBeUndefined();
    expect(results[0].project).toBeUndefined();
    expect(results[0].description).toBe("");
  });
});

describe("RealLinearClient.postComment", () => {
  it("creates a comment via the SDK", async () => {
    const sdk = makeFakeSdk();
    const { client } = makeClient(sdk);

    await client.postComment("id-1", "hello");

    expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "id-1", body: "hello" });
  });
});

describe("RealLinearClient.updateIssueState", () => {
  it("warns and does not update when the issue has no team", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve(null) }),
    });
    const { client, logger } = makeClient(sdk);

    await client.updateIssueState("id-1", "In Progress");

    expect(logger.warn).toHaveBeenCalledWith(
      { issueId: "id-1" },
      "Cannot update state: issue has no team",
    );
    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("warns and does not update when the state name cannot be resolved", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "team-1" }) }),
      team: vi.fn().mockResolvedValue({
        states: () => Promise.resolve({ nodes: [{ id: "s1", name: "Todo" }] }),
      }),
    });
    const { client, logger } = makeClient(sdk);

    await client.updateIssueState("id-1", "Nonexistent State");

    expect(logger.warn).toHaveBeenCalledWith(
      { issueId: "id-1", stateName: "Nonexistent State", teamId: "team-1" },
      "Could not find workflow state by name",
    );
    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("resolves the state id and updates the issue", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "team-1" }) }),
      team: vi.fn().mockResolvedValue({
        states: () =>
          Promise.resolve({
            nodes: [
              { id: "s1", name: "Todo" },
              { id: "s2", name: "In Progress" },
            ],
          }),
      }),
    });
    const { client } = makeClient(sdk);

    await client.updateIssueState("id-1", "In Progress");

    expect(sdk.updateIssue).toHaveBeenCalledWith("id-1", { stateId: "s2" });
  });

  it("caches the resolved state map per team across calls", async () => {
    const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "s1", name: "Todo" }] });
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "team-1" }) }),
      team: vi.fn().mockResolvedValue({ states: statesFn }),
    });
    const { client } = makeClient(sdk);

    await client.updateIssueState("id-1", "Todo");
    await client.updateIssueState("id-1", "Todo");

    expect(sdk.team).toHaveBeenCalledTimes(1);
  });
});

describe("RealLinearClient.addLabel", () => {
  it("creates and attaches a new label when none exists yet", async () => {
    const createdIssueLabel = { issueLabel: Promise.resolve({ id: "label-new" }) };
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        team: Promise.resolve({ id: "team-1" }),
        labelIds: [],
      }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel: vi.fn().mockResolvedValue(createdIssueLabel),
    });
    const { client, logger } = makeClient(sdk);

    await client.addLabel("id-1", "ai:todo");

    expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "ai:todo", teamId: "team-1" });
    expect(sdk.updateIssue).toHaveBeenCalledWith("id-1", { labelIds: ["label-new"] });
    expect(logger.info).toHaveBeenCalledWith(
      { labelName: "ai:todo", labelId: "label-new" },
      "Created new Linear label",
    );
  });

  it("reuses an existing label found via issueLabels and does not create a new one", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        team: Promise.resolve({ id: "team-1" }),
        labelIds: [],
      }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-existing" }] }),
    });
    const { client } = makeClient(sdk);

    await client.addLabel("id-1", "ai:todo");

    expect(sdk.createIssueLabel).not.toHaveBeenCalled();
    expect(sdk.updateIssue).toHaveBeenCalledWith("id-1", { labelIds: ["label-existing"] });
  });

  it("does not re-add a label the issue already has", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        team: Promise.resolve({ id: "team-1" }),
        labelIds: ["label-existing"],
      }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-existing" }] }),
    });
    const { client } = makeClient(sdk);

    await client.addLabel("id-1", "ai:todo");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("caches a resolved label id across repeated calls", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        team: Promise.resolve({ id: "team-1" }),
        labelIds: [],
      }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-existing" }] }),
    });
    const { client } = makeClient(sdk);

    await client.addLabel("id-1", "ai:todo");
    await client.addLabel("id-2", "ai:todo");

    expect(sdk.issueLabels).toHaveBeenCalledTimes(1);
  });

  it("creates a label without a teamId when the issue has no team", async () => {
    const createdIssueLabel = { issueLabel: Promise.resolve({ id: "label-new" }) };
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve(null), labelIds: [] }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel: vi.fn().mockResolvedValue(createdIssueLabel),
    });
    const { client } = makeClient(sdk);

    await client.addLabel("id-1", "ai:todo");

    expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "ai:todo" });
  });

  it("throws when label creation does not return an issueLabel", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "team-1" }), labelIds: [] }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel: vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(null) }),
    });
    const { client } = makeClient(sdk);

    await expect(client.addLabel("id-1", "ai:todo")).rejects.toThrow(
      "Failed to create label: ai:todo",
    );
  });
});

describe("RealLinearClient.removeLabel", () => {
  it("looks up the label id via the issue's labels when not cached, and removes it", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        labelIds: ["label-1", "label-2"],
        labels: () =>
          Promise.resolve({ nodes: [{ id: "label-1", name: "ai:todo" }] }),
      }),
    });
    const { client } = makeClient(sdk);

    await client.removeLabel("id-1", "ai:todo");

    expect(sdk.updateIssue).toHaveBeenCalledWith("id-1", { labelIds: ["label-2"] });
  });

  it("does nothing when the label is not found on the issue", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        labelIds: ["label-2"],
        labels: () => Promise.resolve({ nodes: [] }),
      }),
    });
    const { client } = makeClient(sdk);

    await client.removeLabel("id-1", "ai:missing");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("uses the cached label id on a subsequent call and skips re-fetching labels", async () => {
    const labelsFn = vi.fn().mockResolvedValue({ nodes: [{ id: "label-1", name: "ai:todo" }] });
    const sdk = makeFakeSdk({
      issue: vi
        .fn()
        .mockResolvedValueOnce({ labelIds: ["label-1", "label-2"], labels: labelsFn })
        .mockResolvedValueOnce({ labelIds: ["label-1", "label-3"], labels: labelsFn }),
    });
    const { client } = makeClient(sdk);

    await client.removeLabel("id-1", "ai:todo");
    await client.removeLabel("id-2", "ai:todo");

    expect(labelsFn).toHaveBeenCalledTimes(1);
    expect(sdk.updateIssue).toHaveBeenLastCalledWith("id-2", { labelIds: ["label-3"] });
  });
});

describe("RealLinearClient.listLabels", () => {
  it("returns label names and populates the label cache", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({
        labels: () =>
          Promise.resolve({
            nodes: [
              { id: "l1", name: "bug" },
              { id: "l2", name: "ai:todo" },
            ],
          }),
      }),
    });
    const { client } = makeClient(sdk);

    const names = await client.listLabels("id-1");

    expect(names).toEqual(["bug", "ai:todo"]);

    // The cache populated by listLabels should let removeLabel skip re-fetching.
    const issueForRemove = vi.fn().mockResolvedValue({ labelIds: ["l2"] });
    (client as unknown as { sdk: FakeSdk }).sdk.issue = issueForRemove;
    await client.removeLabel("id-1", "ai:todo");
    expect(sdk.updateIssue).toHaveBeenCalledWith("id-1", { labelIds: [] });
  });

  it("returns an empty array when the issue has no labels", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ labels: () => Promise.resolve({ nodes: [] }) }),
    });
    const { client } = makeClient(sdk);

    await expect(client.listLabels("id-1")).resolves.toEqual([]);
  });

  it("returns an empty array and skips caching when the labels connection has no nodes property", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ labels: () => Promise.resolve(undefined) }),
    });
    const { client } = makeClient(sdk);

    await expect(client.listLabels("id-1")).resolves.toEqual([]);
  });
});

describe("RealLinearClient.resolveStateId fallback", () => {
  it("resolves to undefined when the team's states connection has no nodes property", async () => {
    const sdk = makeFakeSdk({
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "team-1" }) }),
      team: vi.fn().mockResolvedValue({ states: () => Promise.resolve(undefined) }),
    });
    const { client, logger } = makeClient(sdk);

    await client.updateIssueState("id-1", "Todo");

    expect(logger.warn).toHaveBeenCalledWith(
      { issueId: "id-1", stateName: "Todo", teamId: "team-1" },
      "Could not find workflow state by name",
    );
    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });
});
