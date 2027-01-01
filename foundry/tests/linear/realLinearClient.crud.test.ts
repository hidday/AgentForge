import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function buildClient() {
  const client = new RealLinearClient("test-key", makeLogger() as never);
  return client;
}

function injectSdk(client: RealLinearClient, sdk: Record<string, unknown>): void {
  (client as unknown as { sdk: unknown }).sdk = sdk;
}

describe("RealLinearClient.getIssue", () => {
  it("maps SDK fields, defaulting null/absent relations to undefined/Unknown", async () => {
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({
        id: "i1",
        identifier: "PRY-1",
        title: "Title",
        description: null,
        branchName: "ai/i1",
        priority: 1,
        url: "https://linear.app/x",
        labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
        state: Promise.resolve(null),
        project: Promise.resolve(null),
        cycle: Promise.resolve(null),
        team: Promise.resolve(null),
      }),
    });

    const issue = await client.getIssue("i1");

    expect(issue).toEqual({
      id: "i1",
      identifier: "PRY-1",
      title: "Title",
      description: "",
      branchName: "ai/i1",
      state: "Unknown",
      labels: ["bug"],
      priority: 1,
      url: "https://linear.app/x",
      project: undefined,
      team: undefined,
      cycle: undefined,
    });
  });

  it("uses project/team/cycle/state names when present", async () => {
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({
        id: "i1",
        identifier: "PRY-1",
        title: "Title",
        description: "desc",
        branchName: "ai/i1",
        priority: 0,
        url: "https://linear.app/x",
        labels: () => Promise.resolve({ nodes: [] }),
        state: Promise.resolve({ id: "s1", name: "In Progress" }),
        project: Promise.resolve({ name: "Roadmap" }),
        cycle: Promise.resolve({ name: "Sprint 1" }),
        team: Promise.resolve({ id: "t1", key: "PRY" }),
      }),
    });

    const issue = await client.getIssue("i1");

    expect(issue.state).toBe("In Progress");
    expect(issue.project).toBe("Roadmap");
    expect(issue.team).toBe("PRY");
    expect(issue.cycle).toBe("Sprint 1");
  });
});

describe("RealLinearClient.searchIssues", () => {
  function makeSdkIssue(overrides: Record<string, unknown> = {}) {
    return {
      id: "i1",
      identifier: "PRY-1",
      title: "Title",
      description: "desc",
      branchName: "ai/i1",
      priority: 1,
      url: "https://linear.app/x",
      labels: () => Promise.resolve({ nodes: [] }),
      project: Promise.resolve(null),
      cycle: Promise.resolve(null),
      team: Promise.resolve(null),
      ...overrides,
    };
  }

  it("builds a GraphQL filter from the state only when no other filters are given", async () => {
    const issuesFn = vi.fn().mockResolvedValue({ nodes: [] });
    const client = buildClient();
    injectSdk(client, { issues: issuesFn });

    await client.searchIssues({ state: "Todo" });

    expect(issuesFn).toHaveBeenCalledWith({ filter: { state: { name: { eq: "Todo" } } } });
  });

  it("adds project, assignee, and team clauses when provided", async () => {
    const issuesFn = vi.fn().mockResolvedValue({ nodes: [] });
    const client = buildClient();
    injectSdk(client, { issues: issuesFn });

    await client.searchIssues({ state: "Todo", projectName: "Roadmap", assigneeMe: true, team: "Engineering" });

    expect(issuesFn).toHaveBeenCalledWith({
      filter: {
        state: { name: { eq: "Todo" } },
        project: { name: { eq: "Roadmap" } },
        assignee: { isMe: { eq: true } },
        team: { or: [{ name: { eq: "Engineering" } }, { key: { eq: "Engineering" } }] },
      },
    });
  });

  it("maps each returned node to a LinearIssue, using the requested state name", async () => {
    const client = buildClient();
    injectSdk(client, {
      issues: vi.fn().mockResolvedValue({ nodes: [makeSdkIssue({ id: "i1" }), makeSdkIssue({ id: "i2" })] }),
    });

    const results = await client.searchIssues({ state: "Todo" });

    expect(results).toHaveLength(2);
    expect(results[0]!.state).toBe("Todo");
    expect(results.map((r) => r.id)).toEqual(["i1", "i2"]);
  });

  it("returns an empty array when the connection has no nodes", async () => {
    const client = buildClient();
    injectSdk(client, { issues: vi.fn().mockResolvedValue({ nodes: undefined }) });

    const results = await client.searchIssues({ state: "Todo" });

    expect(results).toEqual([]);
  });
});

describe("RealLinearClient.postComment", () => {
  it("creates a comment via the SDK", async () => {
    const createComment = vi.fn().mockResolvedValue(undefined);
    const client = buildClient();
    injectSdk(client, { createComment });

    await client.postComment("i1", "hello");

    expect(createComment).toHaveBeenCalledWith({ issueId: "i1", body: "hello" });
  });
});

describe("RealLinearClient.updateIssueState", () => {
  it("resolves the team's workflow states and updates the issue's stateId", async () => {
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "t1" }) }),
      team: vi.fn().mockResolvedValue({
        states: () =>
          Promise.resolve({ nodes: [{ id: "s1", name: "Todo" }, { id: "s2", name: "Done" }] }),
      }),
      updateIssue,
    });

    await client.updateIssueState("i1", "Done");

    expect(updateIssue).toHaveBeenCalledWith("i1", { stateId: "s2" });
  });

  it("warns and does not update when the issue has no team", async () => {
    const updateIssue = vi.fn();
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve(null) }),
      updateIssue,
    });

    await client.updateIssueState("i1", "Done");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith({ issueId: "i1" }, "Cannot update state: issue has no team");
  });

  it("warns and does not update when the named state cannot be found", async () => {
    const updateIssue = vi.fn();
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "t1" }) }),
      team: vi.fn().mockResolvedValue({ states: () => Promise.resolve({ nodes: [{ id: "s1", name: "Todo" }] }) }),
      updateIssue,
    });

    await client.updateIssueState("i1", "NonExistentState");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "i1", stateName: "NonExistentState" }),
      "Could not find workflow state by name",
    );
  });

  it("caches resolved team states across calls (team() only called once)", async () => {
    const teamFn = vi.fn().mockResolvedValue({
      states: () => Promise.resolve({ nodes: [{ id: "s1", name: "Todo" }, { id: "s2", name: "Done" }] }),
    });
    const updateIssue = vi.fn();
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "t1" }) }),
      team: teamFn,
      updateIssue,
    });

    await client.updateIssueState("i1", "Todo");
    await client.updateIssueState("i1", "Done");

    expect(teamFn).toHaveBeenCalledTimes(1);
  });
});

describe("RealLinearClient.addLabel", () => {
  it("reuses an existing label found by name and updates labelIds", async () => {
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "t1" }), labelIds: ["existing"] }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-1" }] }),
      updateIssue,
    });

    await client.addLabel("i1", "bug");

    expect(updateIssue).toHaveBeenCalledWith("i1", { labelIds: ["existing", "label-1"] });
  });

  it("creates a new label when none exists by that name", async () => {
    const createIssueLabel = vi.fn().mockResolvedValue({ issueLabel: Promise.resolve({ id: "new-label" }) });
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "t1" }), labelIds: [] }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel,
      updateIssue,
    });

    await client.addLabel("i1", "new-label-name");

    expect(createIssueLabel).toHaveBeenCalledWith({ name: "new-label-name", teamId: "t1" });
    expect(updateIssue).toHaveBeenCalledWith("i1", { labelIds: ["new-label"] });
  });

  it("throws when label creation does not return an issueLabel", async () => {
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve(null), labelIds: [] }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel: vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(null) }),
    });

    await expect(client.addLabel("i1", "bad-label")).rejects.toThrow("Failed to create label: bad-label");
  });

  it("does not add a duplicate label id that is already present", async () => {
    const updateIssue = vi.fn();
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ team: Promise.resolve({ id: "t1" }), labelIds: ["label-1"] }),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-1" }] }),
      updateIssue,
    });

    await client.addLabel("i1", "bug");

    expect(updateIssue).not.toHaveBeenCalled();
  });
});

describe("RealLinearClient.removeLabel", () => {
  it("looks up the label by name and removes it from labelIds when not cached", async () => {
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({
        labelIds: ["label-1", "label-2"],
        labels: () => Promise.resolve({ nodes: [{ id: "label-1", name: "bug" }] }),
      }),
      updateIssue,
    });

    await client.removeLabel("i1", "bug");

    expect(updateIssue).toHaveBeenCalledWith("i1", { labelIds: ["label-2"] });
  });

  it("does nothing when the label name has no match", async () => {
    const updateIssue = vi.fn();
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({
        labelIds: ["label-1"],
        labels: () => Promise.resolve({ nodes: [] }),
      }),
      updateIssue,
    });

    await client.removeLabel("i1", "missing-label");

    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("uses the cached label id on a later call without re-fetching labels", async () => {
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const labelsFn = vi.fn().mockResolvedValue({ nodes: [{ id: "label-1", name: "bug" }] });
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({ labelIds: ["label-1", "label-2"], labels: labelsFn }),
      updateIssue,
    });

    await client.removeLabel("i1", "bug");
    await client.removeLabel("i1", "bug");

    expect(labelsFn).toHaveBeenCalledTimes(1);
    expect(updateIssue).toHaveBeenCalledTimes(2);
  });
});

describe("RealLinearClient.listLabels", () => {
  it("returns label names and populates the label cache", async () => {
    const client = buildClient();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue({
        labels: () =>
          Promise.resolve({ nodes: [{ id: "label-1", name: "bug" }, { id: "label-2", name: "api" }] }),
      }),
    });

    const names = await client.listLabels("i1");

    expect(names).toEqual(["bug", "api"]);
  });

  it("returns an empty array when the issue has no labels", async () => {
    const client = buildClient();
    injectSdk(client, { issue: vi.fn().mockResolvedValue({ labels: () => Promise.resolve({ nodes: [] }) }) });

    expect(await client.listLabels("i1")).toEqual([]);
  });
});
