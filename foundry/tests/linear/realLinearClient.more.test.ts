import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

interface FakeIssue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  branchName: string;
  priority: number;
  url: string;
  labelIds: string[];
  parent: Promise<FakeIssue | null>;
  state: Promise<{ id: string; name: string } | null>;
  project: Promise<{ name: string } | null>;
  cycle: Promise<{ name: string } | null>;
  team: Promise<{ id: string; key: string } | null>;
  labels: () => Promise<{ nodes: Array<{ id: string; name: string }> } | null>;
  inverseRelations: () => Promise<{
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
    parent: Promise.resolve(null),
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve(null),
    cycle: Promise.resolve(null),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [] }),
    inverseRelations: () => Promise.resolve({ nodes: [] }),
    ...overrides,
  };
}

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

function injectFakeSdk(client: RealLinearClient, sdk: Record<string, unknown>) {
  (client as unknown as { sdk: Record<string, unknown> }).sdk = sdk;
}

describe("RealLinearClient.getIssue", () => {
  it("maps an SDK issue to a LinearIssue, falling back for missing project/cycle/state", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const issue = makeFakeIssue({
      id: "i1",
      identifier: "PRY-1",
      state: Promise.resolve(null),
      project: Promise.resolve(null),
      cycle: Promise.resolve(null),
      team: Promise.resolve(null),
      labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
    });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue) });

    const result = await client.getIssue("i1");

    expect(result).toEqual({
      id: "i1",
      identifier: "PRY-1",
      title: "Issue title",
      description: "Issue description",
      branchName: "ai/issue-1",
      state: "Unknown",
      labels: ["bug"],
      priority: 0,
      url: "https://linear.app/team/issue/PRY-1",
      project: undefined,
      team: undefined,
      cycle: undefined,
    });
  });

  it("includes project, team, and cycle names when present", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({
      id: "i2",
      project: Promise.resolve({ name: "Backend" }),
      cycle: Promise.resolve({ name: "Sprint 1" }),
      team: Promise.resolve({ id: "t1", key: "ENG" }),
    });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue) });

    const result = await client.getIssue("i2");

    expect(result.project).toBe("Backend");
    expect(result.cycle).toBe("Sprint 1");
    expect(result.team).toBe("ENG");
  });

  it("treats a missing labels connection as no labels", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ id: "i3", labels: () => Promise.resolve(null) });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue) });

    const result = await client.getIssue("i3");

    expect(result.labels).toEqual([]);
  });
});

describe("RealLinearClient.getRelatedContext error handling", () => {
  it("logs a warning and skips a blocker relation whose issue fails to hydrate", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const healthyBlocker = makeFakeIssue({ id: "blocker-ok", identifier: "PRY-9" });
    const focus = makeFakeIssue({
      id: "focus",
      parent: Promise.resolve(null),
      inverseRelations: () =>
        Promise.resolve({
          nodes: [
            { id: "rel-bad", type: "blocks", issue: Promise.reject(new Error("fetch failed")) },
            { id: "rel-ok", type: "blocks", issue: Promise.resolve(healthyBlocker) },
          ],
        }),
    });
    injectFakeSdk(client, {
      issue: (id: string) => Promise.resolve(id === "focus" ? focus : healthyBlocker),
    });

    const ctx = await client.getRelatedContext("focus");

    expect(ctx.blockers).toHaveLength(1);
    expect(ctx.blockers[0].id).toBe("blocker-ok");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ relationId: "rel-bad", focusIssueId: "focus" }),
      "Failed to hydrate blocker issue from relation",
    );
  });
});

describe("RealLinearClient.searchIssues", () => {
  it("builds a GraphQL filter from projectName, assigneeMe, and team, and maps results", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({
      id: "r1",
      project: Promise.resolve({ name: "Platform" }),
      team: Promise.resolve({ id: "t1", key: "PLT" }),
      labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "urgent" }] }),
    });
    const issuesFn = vi.fn().mockResolvedValue({ nodes: [issue] });
    injectFakeSdk(client, { issues: issuesFn });

    const results = await client.searchIssues({
      state: "Todo",
      projectName: "Platform",
      assigneeMe: true,
      team: "PLT",
    });

    expect(results).toEqual([
      {
        id: "r1",
        identifier: "PRY-1",
        title: "Issue title",
        description: "Issue description",
        branchName: "ai/issue-1",
        state: "Todo",
        labels: ["urgent"],
        priority: 0,
        url: "https://linear.app/team/issue/PRY-1",
        project: "Platform",
        team: "PLT",
        cycle: undefined,
      },
    ]);
    expect(issuesFn).toHaveBeenCalledWith({
      filter: {
        state: { name: { eq: "Todo" } },
        project: { name: { eq: "Platform" } },
        assignee: { isMe: { eq: true } },
        team: { or: [{ name: { eq: "PLT" } }, { key: { eq: "PLT" } }] },
      },
    });
  });

  it("omits optional filter keys when not provided and handles an empty result set", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issuesFn = vi.fn().mockResolvedValue({ nodes: [] });
    injectFakeSdk(client, { issues: issuesFn });

    const results = await client.searchIssues({ state: "Done" });

    expect(results).toEqual([]);
    expect(issuesFn).toHaveBeenCalledWith({ filter: { state: { name: { eq: "Done" } } } });
  });

  it("treats a missing nodes connection as an empty result", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    injectFakeSdk(client, { issues: vi.fn().mockResolvedValue(null) });

    const results = await client.searchIssues({ state: "Done" });

    expect(results).toEqual([]);
  });
});

describe("RealLinearClient.postComment", () => {
  it("creates a comment via the SDK", async () => {
    const createComment = vi.fn().mockResolvedValue(undefined);
    const client = new RealLinearClient("key", makeLogger() as never);
    injectFakeSdk(client, { createComment });

    await client.postComment("issue-1", "hello");

    expect(createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello" });
  });
});

describe("RealLinearClient.updateIssueState", () => {
  it("does nothing and warns when the issue has no team", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const updateIssue = vi.fn();
    const issue = makeFakeIssue({ id: "i1", team: Promise.resolve(null) });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue), updateIssue });

    await client.updateIssueState("i1", "Done");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "i1" }),
      "Cannot update state: issue has no team",
    );
  });

  it("does nothing and warns when the target state name cannot be resolved", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const updateIssue = vi.fn();
    const issue = makeFakeIssue({ id: "i1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    const team = { states: () => Promise.resolve({ nodes: [{ id: "s1", name: "Todo" }] }) };
    injectFakeSdk(client, {
      issue: () => Promise.resolve(issue),
      team: () => Promise.resolve(team),
      updateIssue,
    });

    await client.updateIssueState("i1", "Nonexistent State");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "i1", stateName: "Nonexistent State", teamId: "team-1" }),
      "Could not find workflow state by name",
    );
  });

  it("resolves the state id from the team's workflow states and updates the issue", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const issue = makeFakeIssue({ id: "i1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "state-done", name: "Done" }] });
    const teamFn = vi.fn().mockResolvedValue({ states: statesFn });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue), team: teamFn, updateIssue });

    await client.updateIssueState("i1", "Done");

    expect(updateIssue).toHaveBeenCalledWith("i1", { stateId: "state-done" });
  });

  it("caches workflow states per team so repeated calls don't re-fetch", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const issue = makeFakeIssue({ id: "i1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "state-done", name: "Done" }] });
    const teamFn = vi.fn().mockResolvedValue({ states: statesFn });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue), team: teamFn, updateIssue });

    await client.updateIssueState("i1", "Done");
    await client.updateIssueState("i1", "Done");

    expect(teamFn).toHaveBeenCalledTimes(1);
  });
});

describe("RealLinearClient.addLabel", () => {
  it("reuses an existing label and appends its id when not already present", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const issue = makeFakeIssue({ id: "i1", labelIds: ["existing-id"] });
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "new-label-id" }] });
    injectFakeSdk(client, {
      issue: () => Promise.resolve(issue),
      issueLabels,
      updateIssue,
    });

    await client.addLabel("i1", "bug");

    expect(updateIssue).toHaveBeenCalledWith("i1", { labelIds: ["existing-id", "new-label-id"] });
  });

  it("creates a new label via the SDK when none exists for the name", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const issue = makeFakeIssue({
      id: "i1",
      labelIds: [],
      team: Promise.resolve({ id: "team-1", key: "PRY" }),
    });
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
    const createIssueLabel = vi
      .fn()
      .mockResolvedValue({ issueLabel: Promise.resolve({ id: "created-id" }) });
    injectFakeSdk(client, {
      issue: () => Promise.resolve(issue),
      issueLabels,
      createIssueLabel,
      updateIssue,
    });

    await client.addLabel("i1", "new-label");

    expect(createIssueLabel).toHaveBeenCalledWith({ name: "new-label", teamId: "team-1" });
    expect(updateIssue).toHaveBeenCalledWith("i1", { labelIds: ["created-id"] });
  });

  it("throws when label creation does not return a created label", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ id: "i1", labelIds: [], team: Promise.resolve(null) });
    injectFakeSdk(client, {
      issue: () => Promise.resolve(issue),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel: vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(undefined) }),
      updateIssue: vi.fn(),
    });

    await expect(client.addLabel("i1", "ghost")).rejects.toThrow("Failed to create label: ghost");
  });

  it("does not duplicate a label id already present on the issue", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const issue = makeFakeIssue({ id: "i1", labelIds: ["dup-id"] });
    injectFakeSdk(client, {
      issue: () => Promise.resolve(issue),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "dup-id" }] }),
      updateIssue,
    });

    await client.addLabel("i1", "dup");

    expect(updateIssue).not.toHaveBeenCalled();
  });
});

describe("RealLinearClient.removeLabel", () => {
  it("returns early without updating when the label name is not found on the issue", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const updateIssue = vi.fn();
    const issue = makeFakeIssue({ id: "i1", labelIds: ["a"] });
    injectFakeSdk(client, {
      issue: () => Promise.resolve(issue),
      updateIssue,
    });
    issue.labels = () => Promise.resolve({ nodes: [{ id: "a", name: "unrelated" }] });

    await client.removeLabel("i1", "missing");

    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("removes a label by looking it up via the SDK when not cached, and caches it", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const issue = makeFakeIssue({
      id: "i1",
      labelIds: ["a", "b"],
      labels: () => Promise.resolve({ nodes: [{ id: "a", name: "bug" }] }),
    });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue), updateIssue });

    await client.removeLabel("i1", "bug");

    expect(updateIssue).toHaveBeenCalledWith("i1", { labelIds: ["b"] });
  });

  it("removes a label using the cache without re-querying the SDK", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const labelsFn = vi.fn().mockResolvedValue({ nodes: [{ id: "a", name: "bug" }] });
    const issue = makeFakeIssue({ id: "i1", labelIds: ["a", "b"], labels: labelsFn });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue), updateIssue });

    await client.removeLabel("i1", "bug");
    await client.removeLabel("i1", "bug");

    expect(labelsFn).toHaveBeenCalledTimes(1);
    expect(updateIssue).toHaveBeenCalledTimes(2);
  });
});

describe("RealLinearClient.listLabels", () => {
  it("returns label names and populates the label cache for later lookups", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({
      id: "i1",
      labels: () =>
        Promise.resolve({
          nodes: [
            { id: "l1", name: "bug" },
            { id: "l2", name: "urgent" },
          ],
        }),
    });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue) });

    const names = await client.listLabels("i1");

    expect(names).toEqual(["bug", "urgent"]);
  });

  it("returns an empty array when the issue has no labels connection", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ id: "i1", labels: () => Promise.resolve(null) });
    injectFakeSdk(client, { issue: () => Promise.resolve(issue) });

    const names = await client.listLabels("i1");

    expect(names).toEqual([]);
  });
});
