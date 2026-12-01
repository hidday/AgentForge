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

interface FakeSdk {
  issue: (id: string) => Promise<unknown>;
  issues?: (args: unknown) => Promise<unknown>;
  createComment?: (args: unknown) => Promise<unknown>;
  updateIssue?: (id: string, data: unknown) => Promise<unknown>;
  team?: (id: string) => Promise<unknown>;
  issueLabels?: (args: unknown) => Promise<unknown>;
  createIssueLabel?: (args: unknown) => Promise<unknown>;
}

function buildClient(sdk: FakeSdk, logger = makeLogger()) {
  const client = new RealLinearClient("test-key", logger as never);
  (client as unknown as { sdk: FakeSdk }).sdk = sdk;
  return { client, logger };
}

function makeFullIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "issue-1",
    identifier: "LIN-1",
    title: "Full issue",
    description: "Some description",
    branchName: "ai/lin-1",
    priority: 2,
    url: "https://linear.app/team/issue/LIN-1",
    labelIds: ["label-a"],
    labels: () => Promise.resolve({ nodes: [{ id: "label-a", name: "bug" }] }),
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve({ name: "Backend" }),
    cycle: Promise.resolve({ name: "Sprint 1" }),
    team: Promise.resolve({ id: "team-1", key: "LIN" }),
    inverseRelations: () => Promise.resolve({ nodes: [] }),
    parent: Promise.resolve(null),
    ...overrides,
  };
}

describe("RealLinearClient.getIssue", () => {
  it("maps all SDK fields onto a LinearIssue, including related team/project/cycle names", async () => {
    const issue = makeFullIssue();
    const { client } = buildClient({ issue: () => Promise.resolve(issue) });

    const result = await client.getIssue("issue-1");

    expect(result).toEqual({
      id: "issue-1",
      identifier: "LIN-1",
      title: "Full issue",
      description: "Some description",
      branchName: "ai/lin-1",
      state: "Todo",
      labels: ["bug"],
      priority: 2,
      url: "https://linear.app/team/issue/LIN-1",
      project: "Backend",
      team: "LIN",
      cycle: "Sprint 1",
    });
  });

  it("falls back to defaults when description, state, project, cycle, team are missing", async () => {
    const issue = makeFullIssue({
      description: null,
      state: Promise.resolve(null),
      project: Promise.resolve(null),
      cycle: Promise.resolve(null),
      team: Promise.resolve(null),
      labels: () => Promise.resolve({ nodes: [] }),
    });
    const { client } = buildClient({ issue: () => Promise.resolve(issue) });

    const result = await client.getIssue("issue-1");

    expect(result.description).toBe("");
    expect(result.state).toBe("Unknown");
    expect(result.project).toBeUndefined();
    expect(result.cycle).toBeUndefined();
    expect(result.team).toBeUndefined();
    expect(result.labels).toEqual([]);
  });

  it("handles a labels connection with null nodes", async () => {
    const issue = makeFullIssue({ labels: () => Promise.resolve({ nodes: null }) });
    const { client } = buildClient({ issue: () => Promise.resolve(issue) });

    const result = await client.getIssue("issue-1");

    expect(result.labels).toEqual([]);
  });
});

describe("RealLinearClient.searchIssues", () => {
  it("builds a base filter from state only when no optional filters are set", async () => {
    let capturedFilter: unknown;
    const issuesFn = vi.fn().mockImplementation((args: { filter: unknown }) => {
      capturedFilter = args.filter;
      return Promise.resolve({ nodes: [] });
    });
    const { client } = buildClient({ issue: () => Promise.reject(new Error("unused")), issues: issuesFn });

    await client.searchIssues({ state: "Todo" });

    expect(capturedFilter).toEqual({ state: { name: { eq: "Todo" } } });
  });

  it("adds project, assignee, and team clauses when provided", async () => {
    let capturedFilter: unknown;
    const issuesFn = vi.fn().mockImplementation((args: { filter: unknown }) => {
      capturedFilter = args.filter;
      return Promise.resolve({ nodes: [] });
    });
    const { client } = buildClient({ issue: () => Promise.reject(new Error("unused")), issues: issuesFn });

    await client.searchIssues({
      state: "Todo",
      projectName: "Backend",
      assigneeMe: true,
      team: "LIN",
    });

    expect(capturedFilter).toEqual({
      state: { name: { eq: "Todo" } },
      project: { name: { eq: "Backend" } },
      assignee: { isMe: { eq: true } },
      team: { or: [{ name: { eq: "LIN" } }, { key: { eq: "LIN" } }] },
    });
  });

  it("maps matching issues to LinearIssue, forcing state to the filter's stateName", async () => {
    const node = makeFullIssue({ id: "a", identifier: "LIN-5" });
    const { client, logger } = buildClient({
      issue: () => Promise.reject(new Error("unused")),
      issues: () => Promise.resolve({ nodes: [node] }),
    });

    const results = await client.searchIssues({ state: "Todo" });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: "a", identifier: "LIN-5", state: "Todo" });
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ count: 1 }),
      "Searched Linear issues",
    );
  });

  it("returns an empty array when the issues connection has no nodes", async () => {
    const { client } = buildClient({
      issue: () => Promise.reject(new Error("unused")),
      issues: () => Promise.resolve({ nodes: undefined }),
    });

    const results = await client.searchIssues({ state: "Todo" });

    expect(results).toEqual([]);
  });
});

describe("RealLinearClient.postComment", () => {
  it("delegates to sdk.createComment and logs", async () => {
    const createComment = vi.fn().mockResolvedValue({});
    const { client, logger } = buildClient({
      issue: () => Promise.reject(new Error("unused")),
      createComment,
    });

    await client.postComment("issue-1", "hello");

    expect(createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello" });
    expect(logger.debug).toHaveBeenCalled();
  });
});

describe("RealLinearClient.updateIssueState", () => {
  it("warns and returns without updating when the issue has no team", async () => {
    const updateIssue = vi.fn();
    const issue = makeFullIssue({ team: Promise.resolve(null) });
    const { client, logger } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
    });

    await client.updateIssueState("issue-1", "Done");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      { issueId: "issue-1" },
      "Cannot update state: issue has no team",
    );
  });

  it("warns and returns without updating when the target state name is not found", async () => {
    const updateIssue = vi.fn();
    const issue = makeFullIssue();
    const team = vi.fn().mockResolvedValue({
      id: "team-1",
      states: () => Promise.resolve({ nodes: [{ id: "s1", name: "Todo" }] }),
    });
    const { client, logger } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      team,
    });

    await client.updateIssueState("issue-1", "Nonexistent State");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "issue-1", stateName: "Nonexistent State" }),
      "Could not find workflow state by name",
    );
  });

  it("resolves the state id and calls updateIssue when the state is found", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issue = makeFullIssue();
    const team = vi.fn().mockResolvedValue({
      id: "team-1",
      states: () => Promise.resolve({ nodes: [{ id: "s2", name: "Done" }] }),
    });
    const { client, logger } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      team,
    });

    await client.updateIssueState("issue-1", "Done");

    expect(updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "s2" });
    expect(logger.debug).toHaveBeenCalledWith(
      { issueId: "issue-1", stateName: "Done", stateId: "s2" },
      "Updated Linear issue state",
    );
  });

  it("caches the resolved state map across calls for the same team (sdk.team called once)", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issue = makeFullIssue();
    const team = vi.fn().mockResolvedValue({
      id: "team-1",
      states: () => Promise.resolve({ nodes: [{ id: "s2", name: "Done" }] }),
    });
    const { client } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      team,
    });

    await client.updateIssueState("issue-1", "Done");
    await client.updateIssueState("issue-1", "Done");

    expect(team).toHaveBeenCalledTimes(1);
  });

  it("handles a states connection with null nodes", async () => {
    const updateIssue = vi.fn();
    const issue = makeFullIssue();
    const team = vi.fn().mockResolvedValue({ id: "team-1", states: () => Promise.resolve({ nodes: null }) });
    const { client, logger } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      team,
    });

    await client.updateIssueState("issue-1", "Done");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe("RealLinearClient.addLabel", () => {
  it("creates a new label (not cached, not existing) and adds it to the issue", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issue = makeFullIssue({ labelIds: [] });
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
    const createIssueLabel = vi.fn().mockResolvedValue({
      issueLabel: Promise.resolve({ id: "new-label-id", name: "urgent" }),
    });
    const { client, logger } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      issueLabels,
      createIssueLabel,
    });

    await client.addLabel("issue-1", "urgent");

    expect(createIssueLabel).toHaveBeenCalledWith({ name: "urgent", teamId: "team-1" });
    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["new-label-id"] });
    expect(logger.info).toHaveBeenCalledWith(
      { labelName: "urgent", labelId: "new-label-id" },
      "Created new Linear label",
    );
  });

  it("creates a label with no teamId when the issue has no team", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issue = makeFullIssue({ labelIds: [], team: Promise.resolve(null) });
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
    const createIssueLabel = vi.fn().mockResolvedValue({
      issueLabel: Promise.resolve({ id: "new-label-id", name: "urgent" }),
    });
    const { client } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      issueLabels,
      createIssueLabel,
    });

    await client.addLabel("issue-1", "urgent");

    expect(createIssueLabel).toHaveBeenCalledWith({ name: "urgent" });
  });

  it("reuses an existing label found via issueLabels instead of creating one", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issue = makeFullIssue({ labelIds: [] });
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "existing-id", name: "urgent" }] });
    const createIssueLabel = vi.fn();
    const { client } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      issueLabels,
      createIssueLabel,
    });

    await client.addLabel("issue-1", "urgent");

    expect(createIssueLabel).not.toHaveBeenCalled();
    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["existing-id"] });
  });

  it("does not call updateIssue when the label id is already on the issue", async () => {
    const updateIssue = vi.fn();
    const issue = makeFullIssue({ labelIds: ["existing-id"] });
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "existing-id", name: "urgent" }] });
    const { client } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      issueLabels,
    });

    await client.addLabel("issue-1", "urgent");

    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("throws when label creation returns no issueLabel", async () => {
    const issue = makeFullIssue({ labelIds: [] });
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
    const createIssueLabel = vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(undefined) });
    const { client } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue: vi.fn(),
      issueLabels,
      createIssueLabel,
    });

    await expect(client.addLabel("issue-1", "urgent")).rejects.toThrow(
      "Failed to create label: urgent",
    );
  });

  it("uses the label cache on a second call instead of re-querying issueLabels", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issue = makeFullIssue({ labelIds: [] });
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "existing-id", name: "urgent" }] });
    const { client } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
      issueLabels,
    });

    await client.addLabel("issue-1", "urgent");
    await client.addLabel("issue-1", "urgent");

    expect(issueLabels).toHaveBeenCalledTimes(1);
  });
});

describe("RealLinearClient.removeLabel", () => {
  it("looks up the label id via listLabels-style lookup when not cached, and removes it", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issue = makeFullIssue({ labelIds: ["label-a", "label-b"] });
    const { client, logger } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
    });

    await client.removeLabel("issue-1", "bug");

    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-b"] });
    expect(logger.debug).toHaveBeenCalledWith(
      { issueId: "issue-1", labelName: "bug" },
      "Removed label from Linear issue",
    );
  });

  it("is a no-op when the label name does not match any label on the issue", async () => {
    const updateIssue = vi.fn();
    const issue = makeFullIssue({ labelIds: ["label-a"] });
    const { client } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
    });

    await client.removeLabel("issue-1", "nonexistent-label");

    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("uses the cached label id on a subsequent call instead of re-fetching labels()", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    let labelsCallCount = 0;
    const issue = makeFullIssue({
      labelIds: ["label-a"],
      labels: () => {
        labelsCallCount++;
        return Promise.resolve({ nodes: [{ id: "label-a", name: "bug" }] });
      },
    });
    const { client } = buildClient({
      issue: () => Promise.resolve(issue),
      updateIssue,
    });

    await client.removeLabel("issue-1", "bug");
    await client.removeLabel("issue-1", "bug");

    expect(labelsCallCount).toBe(1);
    expect(updateIssue).toHaveBeenCalledTimes(2);
  });
});

describe("RealLinearClient.getRelatedContext field fallbacks", () => {
  it("falls back to an empty labels array and 'Unknown' state for a related issue missing both", async () => {
    const parent = makeFullIssue({
      id: "parent-id",
      labels: () => Promise.resolve({ nodes: null }),
      state: Promise.resolve(null),
    });
    const focus = makeFullIssue({
      id: "focus-id",
      parent: Promise.resolve(parent),
      inverseRelations: () => Promise.resolve({ nodes: [] }),
    });
    const { client } = buildClient({
      issue: (id: string) => Promise.resolve(id === "focus-id" ? focus : parent),
    });

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.parent?.labels).toEqual([]);
    expect(ctx.parent?.state).toBe("Unknown");
  });
});

describe("RealLinearClient.searchIssues field fallbacks", () => {
  it("falls back to undefined project/team/cycle and empty labels when those are absent", async () => {
    const node = makeFullIssue({
      id: "a",
      labels: () => Promise.resolve({ nodes: null }),
      project: Promise.resolve(null),
      cycle: Promise.resolve(null),
      team: Promise.resolve(null),
    });
    const { client } = buildClient({
      issue: () => Promise.reject(new Error("unused")),
      issues: () => Promise.resolve({ nodes: [node] }),
    });

    const results = await client.searchIssues({ state: "Todo" });

    expect(results[0]).toMatchObject({
      labels: [],
      project: undefined,
      team: undefined,
      cycle: undefined,
    });
  });

  it("falls back to an empty string when a matched issue's description is null", async () => {
    const node = makeFullIssue({ id: "a", description: null });
    const { client } = buildClient({
      issue: () => Promise.reject(new Error("unused")),
      issues: () => Promise.resolve({ nodes: [node] }),
    });

    const results = await client.searchIssues({ state: "Todo" });

    expect(results[0].description).toBe("");
  });
});

describe("RealLinearClient.getRelatedContext error handling", () => {
  it("treats an inverseRelations connection with no nodes field as having no blockers", async () => {
    const focus = makeFullIssue({
      id: "focus-id",
      parent: Promise.resolve(null),
      inverseRelations: () => Promise.resolve({ nodes: undefined }),
    });
    const { client } = buildClient({ issue: () => Promise.resolve(focus) });

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.blockers).toEqual([]);
  });

  it("logs a warning and skips a blocker relation whose issue fails to hydrate", async () => {
    const goodBlocker = makeFullIssue({ id: "blocker-good" });
    const focus = makeFullIssue({
      id: "focus-id",
      parent: Promise.resolve(null),
      inverseRelations: () =>
        Promise.resolve({
          nodes: [
            { id: "rel-bad", type: "blocks", issue: Promise.reject(new Error("hydrate failed")) },
            { id: "rel-good", type: "blocks", issue: Promise.resolve(goodBlocker) },
          ],
        }),
    });
    const { client, logger } = buildClient({
      issue: (id: string) => (id === "focus-id" ? Promise.resolve(focus) : Promise.resolve(goodBlocker)),
    });

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.blockers).toHaveLength(1);
    expect(ctx.blockers[0].id).toBe("blocker-good");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ relationId: "rel-bad", focusIssueId: "focus-id" }),
      "Failed to hydrate blocker issue from relation",
    );
  });
});

describe("RealLinearClient.listLabels", () => {
  it("returns label names and populates the label cache", async () => {
    const issue = makeFullIssue({
      labels: () => Promise.resolve({ nodes: [{ id: "label-a", name: "bug" }] }),
    });
    const { client } = buildClient({ issue: () => Promise.resolve(issue) });

    const names = await client.listLabels("issue-1");

    expect(names).toEqual(["bug"]);
  });

  it("returns an empty array when the labels connection has no nodes", async () => {
    const issue = makeFullIssue({ labels: () => Promise.resolve({ nodes: undefined }) });
    const { client } = buildClient({ issue: () => Promise.resolve(issue) });

    expect(await client.listLabels("issue-1")).toEqual([]);
  });
});
