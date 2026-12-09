import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeSdkIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Title",
    description: "Desc",
    branchName: "ai/issue-1",
    priority: 1,
    url: "https://linear.app/team/issue/PRY-1",
    labelIds: ["label-bug"],
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve({ name: "Core" }),
    cycle: Promise.resolve({ name: "Sprint 1" }),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [{ id: "label-bug", name: "bug" }] }),
    ...overrides,
  };
}

function makeClientWithSdk(sdk: Record<string, unknown>) {
  const client = new RealLinearClient("test-key", makeLogger() as never);
  (client as unknown as { sdk: unknown }).sdk = sdk;
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RealLinearClient.getRelatedContext blocker hydration failure", () => {
  it("logs a warning and omits a blocker relation whose issue fails to hydrate", async () => {
    const logger = makeLogger();
    const goodBlocker = makeSdkIssue({ id: "blocker-good", identifier: "PRY-2" });
    const focus = makeSdkIssue({
      id: "focus-id",
      parent: Promise.resolve(null),
      inverseRelations: () =>
        Promise.resolve({
          nodes: [
            { id: "rel-bad", type: "blocks", issue: Promise.reject(new Error("deleted")) },
            { id: "rel-good", type: "blocks", issue: Promise.resolve(goodBlocker) },
          ],
        }),
    });
    const sdk = {
      issue: vi.fn().mockResolvedValue(focus),
    };
    const client = new RealLinearClient("test-key", logger as never);
    (client as unknown as { sdk: unknown }).sdk = sdk;

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.blockers).toHaveLength(1);
    expect(ctx.blockers[0].id).toBe("blocker-good");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ relationId: "rel-bad", focusIssueId: "focus-id" }),
      "Failed to hydrate blocker issue from relation",
    );
  });
});

describe("RealLinearClient", () => {
  it("getIssue maps the SDK issue into a LinearIssue, defaulting missing state", async () => {
    const sdkIssue = makeSdkIssue({ state: Promise.resolve(null) });
    const sdk = { issue: vi.fn().mockResolvedValue(sdkIssue) };
    const client = makeClientWithSdk(sdk);

    const issue = await client.getIssue("issue-1");

    expect(issue).toEqual({
      id: "issue-1",
      identifier: "PRY-1",
      title: "Title",
      description: "Desc",
      branchName: "ai/issue-1",
      state: "Unknown",
      labels: ["bug"],
      priority: 1,
      url: "https://linear.app/team/issue/PRY-1",
      project: "Core",
      team: "PRY",
      cycle: "Sprint 1",
    });
  });

  it("getIssue defaults description to empty string when null", async () => {
    const sdkIssue = makeSdkIssue({ description: null });
    const sdk = { issue: vi.fn().mockResolvedValue(sdkIssue) };
    const client = makeClientWithSdk(sdk);

    const issue = await client.getIssue("issue-1");
    expect(issue.description).toBe("");
  });

  it("searchIssues builds a GraphQL filter including project, assignee and team when provided", async () => {
    const sdkIssue = makeSdkIssue();
    const sdk = {
      issues: vi.fn().mockResolvedValue({ nodes: [sdkIssue] }),
    };
    const client = makeClientWithSdk(sdk);

    const results = await client.searchIssues({
      state: "Todo",
      projectName: "Core",
      assigneeMe: true,
      team: "PRY",
    });

    expect(sdk.issues).toHaveBeenCalledWith({
      filter: {
        state: { name: { eq: "Todo" } },
        project: { name: { eq: "Core" } },
        assignee: { isMe: { eq: true } },
        team: { or: [{ name: { eq: "PRY" } }, { key: { eq: "PRY" } }] },
      },
    });
    expect(results).toEqual([
      expect.objectContaining({ id: "issue-1", state: "Todo", project: "Core", team: "PRY" }),
    ]);
  });

  it("searchIssues returns an empty array when the SDK returns no nodes", async () => {
    const sdk = { issues: vi.fn().mockResolvedValue({ nodes: [] }) };
    const client = makeClientWithSdk(sdk);

    const results = await client.searchIssues({ state: "Todo" });
    expect(results).toEqual([]);
  });

  it("postComment delegates to the SDK with issueId and body", async () => {
    const sdk = { createComment: vi.fn().mockResolvedValue({}) };
    const client = makeClientWithSdk(sdk);

    await client.postComment("issue-1", "hello");
    expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello" });
  });

  it("updateIssueState is a no-op (with warn) when the issue has no team", async () => {
    const sdkIssue = makeSdkIssue({ team: Promise.resolve(null) });
    const sdk = { issue: vi.fn().mockResolvedValue(sdkIssue), updateIssue: vi.fn() };
    const client = makeClientWithSdk(sdk);

    await client.updateIssueState("issue-1", "Done");
    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("updateIssueState is a no-op (with warn) when the state name cannot be resolved", async () => {
    const sdkIssue = makeSdkIssue();
    const team = { id: "team-1", key: "PRY", states: () => Promise.resolve({ nodes: [] }) };
    const sdk = {
      issue: vi.fn().mockResolvedValue({ ...sdkIssue, team: Promise.resolve(team) }),
      team: vi.fn().mockResolvedValue(team),
      updateIssue: vi.fn(),
    };
    const client = makeClientWithSdk(sdk);

    await client.updateIssueState("issue-1", "Nonexistent State");
    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("updateIssueState resolves the state id by name and updates the issue, caching per-team state maps", async () => {
    const sdkIssue = makeSdkIssue();
    const team = {
      id: "team-1",
      key: "PRY",
      states: vi.fn().mockResolvedValue({
        nodes: [
          { id: "state-todo", name: "Todo" },
          { id: "state-done", name: "Done" },
        ],
      }),
    };
    const sdk = {
      issue: vi.fn().mockResolvedValue({ ...sdkIssue, team: Promise.resolve(team) }),
      team: vi.fn().mockResolvedValue(team),
      updateIssue: vi.fn().mockResolvedValue({}),
    };
    const client = makeClientWithSdk(sdk);

    await client.updateIssueState("issue-1", "Done");
    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-done" });

    // Second call for the same team should use the cached state map, not re-fetch states.
    await client.updateIssueState("issue-1", "Todo");
    expect(team.states).toHaveBeenCalledTimes(1);
    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-todo" });
  });

  it("addLabel creates a new label when none exists, and adds it to the issue's labelIds", async () => {
    const sdkIssue = makeSdkIssue({ labelIds: [] });
    const team = { id: "team-1" };
    const createdLabel = { id: "label-new" };
    const sdk = {
      issue: vi.fn().mockResolvedValue({ ...sdkIssue, team: Promise.resolve(team) }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel: vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(createdLabel) }),
      updateIssue: vi.fn().mockResolvedValue({}),
    };
    const client = makeClientWithSdk(sdk);

    await client.addLabel("issue-1", "urgent");

    expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent", teamId: "team-1" });
    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-new"] });
  });

  it("addLabel reuses an existing label (by name) rather than creating a duplicate", async () => {
    const sdkIssue = makeSdkIssue({ labelIds: [] });
    const sdk = {
      issue: vi.fn().mockResolvedValue({ ...sdkIssue, team: Promise.resolve(null) }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-existing" }] }),
      createIssueLabel: vi.fn(),
      updateIssue: vi.fn().mockResolvedValue({}),
    };
    const client = makeClientWithSdk(sdk);

    await client.addLabel("issue-1", "urgent");

    expect(sdk.createIssueLabel).not.toHaveBeenCalled();
    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-existing"] });
  });

  it("addLabel does not re-add a label already present on the issue", async () => {
    const sdkIssue = makeSdkIssue({ labelIds: ["label-existing"] });
    const sdk = {
      issue: vi.fn().mockResolvedValue({ ...sdkIssue, team: Promise.resolve(null) }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-existing" }] }),
      createIssueLabel: vi.fn(),
      updateIssue: vi.fn(),
    };
    const client = makeClientWithSdk(sdk);

    await client.addLabel("issue-1", "urgent");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("addLabel throws if label creation returns no issueLabel", async () => {
    const sdkIssue = makeSdkIssue({ labelIds: [] });
    const sdk = {
      issue: vi.fn().mockResolvedValue({ ...sdkIssue, team: Promise.resolve(null) }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel: vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(null) }),
      updateIssue: vi.fn(),
    };
    const client = makeClientWithSdk(sdk);

    await expect(client.addLabel("issue-1", "urgent")).rejects.toThrow(
      "Failed to create label: urgent",
    );
  });

  it("removeLabel looks up the label id from the issue's current labels when not cached, and removes it", async () => {
    const sdkIssue = makeSdkIssue({
      labelIds: ["label-bug", "label-urgent"],
      labels: () =>
        Promise.resolve({
          nodes: [
            { id: "label-bug", name: "bug" },
            { id: "label-urgent", name: "urgent" },
          ],
        }),
    });
    const sdk = {
      issue: vi.fn().mockResolvedValue(sdkIssue),
      updateIssue: vi.fn().mockResolvedValue({}),
    };
    const client = makeClientWithSdk(sdk);

    await client.removeLabel("issue-1", "urgent");

    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-bug"] });
  });

  it("removeLabel is a no-op when the label name is not found on the issue", async () => {
    const sdkIssue = makeSdkIssue({ labelIds: ["label-bug"], labels: () => Promise.resolve({ nodes: [{ id: "label-bug", name: "bug" }] }) });
    const sdk = { issue: vi.fn().mockResolvedValue(sdkIssue), updateIssue: vi.fn() };
    const client = makeClientWithSdk(sdk);

    await client.removeLabel("issue-1", "nonexistent");
    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });

  it("removeLabel uses the cached label id on a subsequent call instead of re-fetching labels", async () => {
    const sdkIssue = makeSdkIssue({
      labelIds: ["label-bug"],
      labels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-bug", name: "bug" }] }),
    });
    const sdk = {
      issue: vi.fn().mockResolvedValue(sdkIssue),
      updateIssue: vi.fn().mockResolvedValue({}),
    };
    const client = makeClientWithSdk(sdk);

    // First call populates the label cache via listLabels.
    await client.listLabels("issue-1");
    await client.removeLabel("issue-1", "bug");

    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: [] });
  });

  it("listLabels returns label names and populates the label cache for later lookups", async () => {
    const sdkIssue = makeSdkIssue({
      labels: () =>
        Promise.resolve({
          nodes: [
            { id: "label-bug", name: "bug" },
            { id: "label-urgent", name: "urgent" },
          ],
        }),
    });
    const sdk = { issue: vi.fn().mockResolvedValue(sdkIssue) };
    const client = makeClientWithSdk(sdk);

    const names = await client.listLabels("issue-1");
    expect(names.sort()).toEqual(["bug", "urgent"]);
  });
});
