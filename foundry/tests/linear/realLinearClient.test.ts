import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeFakeIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Issue title",
    description: "desc",
    branchName: "ai/issue-1",
    priority: 1,
    url: "https://linear.app/team/issue/PRY-1",
    labelIds: ["label-existing"],
    state: Promise.resolve({ id: "s1", name: "Todo" }),
    project: Promise.resolve(null),
    cycle: Promise.resolve(null),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [{ id: "label-existing", name: "bug" }] }),
    inverseRelations: () => Promise.resolve({ nodes: [] }),
    parent: Promise.resolve(null),
    ...overrides,
  };
}

function injectSdk(client: RealLinearClient, sdk: Record<string, unknown>) {
  (client as unknown as { sdk: Record<string, unknown> }).sdk = sdk;
}

describe("RealLinearClient.getIssue", () => {
  it("maps an SDK issue to the LinearIssue shape, resolving state/project/cycle/team", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({
      project: Promise.resolve({ name: "Alpha" }),
      cycle: Promise.resolve({ name: "Cycle 3" }),
    });
    injectSdk(client, { issue: vi.fn().mockResolvedValue(issue) });

    const result = await client.getIssue("issue-1");

    expect(result).toEqual({
      id: "issue-1",
      identifier: "PRY-1",
      title: "Issue title",
      description: "desc",
      branchName: "ai/issue-1",
      state: "Todo",
      labels: ["bug"],
      priority: 1,
      url: "https://linear.app/team/issue/PRY-1",
      project: "Alpha",
      team: "PRY",
      cycle: "Cycle 3",
    });
  });

  it("falls back to defaults when description/state/project/cycle/team are missing", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({
      description: null,
      state: Promise.resolve(null),
      project: Promise.resolve(null),
      cycle: Promise.resolve(null),
      team: Promise.resolve(null),
      labels: () => Promise.resolve(null),
    });
    injectSdk(client, { issue: vi.fn().mockResolvedValue(issue) });

    const result = await client.getIssue("issue-1");

    expect(result.description).toBe("");
    expect(result.state).toBe("Unknown");
    expect(result.labels).toEqual([]);
    expect(result.project).toBeUndefined();
    expect(result.cycle).toBeUndefined();
    expect(result.team).toBeUndefined();
  });
});

describe("RealLinearClient.getRelatedContext -- blocker hydration failure", () => {
  it("logs a warning and skips a blocker relation whose issue fails to hydrate", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const goodBlocker = makeFakeIssue({ id: "good-blocker" });
    const focus = makeFakeIssue({
      id: "focus-id",
      inverseRelations: () =>
        Promise.resolve({
          nodes: [
            {
              id: "rel-bad",
              type: "blocks",
              issue: Promise.reject(new Error("deleted issue")),
            },
            { id: "rel-good", type: "blocks", issue: Promise.resolve(goodBlocker) },
          ],
        }),
    });
    injectSdk(client, {
      issue: vi.fn().mockImplementation((id: string) =>
        Promise.resolve(id === "focus-id" ? focus : goodBlocker),
      ),
    });

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.blockers).toHaveLength(1);
    expect(ctx.blockers[0].id).toBe("good-blocker");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ relationId: "rel-bad", focusIssueId: "focus-id" }),
      "Failed to hydrate blocker issue from relation",
    );
  });
});

describe("RealLinearClient.searchIssues", () => {
  it("builds a GraphQL filter from projectName/assigneeMe/team and maps results", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const issue = makeFakeIssue({ project: Promise.resolve({ name: "Alpha" }) });
    const issuesFn = vi.fn().mockResolvedValue({ nodes: [issue] });
    injectSdk(client, { issues: issuesFn });

    const result = await client.searchIssues({
      state: "Todo",
      projectName: "Alpha",
      assigneeMe: true,
      team: "PRY",
    });

    expect(result).toHaveLength(1);
    expect(result[0].project).toBe("Alpha");
    const [{ filter }] = issuesFn.mock.calls[0]!;
    expect(filter).toEqual({
      state: { name: { eq: "Todo" } },
      project: { name: { eq: "Alpha" } },
      assignee: { isMe: { eq: true } },
      team: { or: [{ name: { eq: "PRY" } }, { key: { eq: "PRY" } }] },
    });
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ count: 1 }),
      "Searched Linear issues",
    );
  });

  it("builds a minimal filter and returns an empty list when there are no matches", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issuesFn = vi.fn().mockResolvedValue({ nodes: [] });
    injectSdk(client, { issues: issuesFn });

    const result = await client.searchIssues({ state: "Done" });

    expect(result).toEqual([]);
    const [{ filter }] = issuesFn.mock.calls[0]!;
    expect(filter).toEqual({ state: { name: { eq: "Done" } } });
  });

  it("handles a null issues connection", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    injectSdk(client, { issues: vi.fn().mockResolvedValue(null) });

    expect(await client.searchIssues({ state: "Done" })).toEqual([]);
  });
});

describe("RealLinearClient.postComment", () => {
  it("creates a comment via the SDK", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const createComment = vi.fn().mockResolvedValue(undefined);
    injectSdk(client, { createComment });

    await client.postComment("issue-1", "hello");

    expect(createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello" });
    expect(logger.debug).toHaveBeenCalledWith({ issueId: "issue-1" }, "Posted comment to Linear issue");
  });
});

describe("RealLinearClient.updateIssueState", () => {
  it("resolves the team's workflow state by name and updates the issue", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "state-done", name: "Done" }] });
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue(issue),
      team: vi.fn().mockResolvedValue({ states: statesFn }),
      updateIssue,
    });

    await client.updateIssueState("issue-1", "Done");

    expect(updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-done" });
  });

  it("caches resolved workflow states per team across calls", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "state-done", name: "Done" }] });
    const teamFn = vi.fn().mockResolvedValue({ states: statesFn });
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue(issue),
      team: teamFn,
      updateIssue: vi.fn().mockResolvedValue(undefined),
    });

    await client.updateIssueState("issue-1", "Done");
    await client.updateIssueState("issue-1", "Done");

    expect(teamFn).toHaveBeenCalledTimes(1);
  });

  it("logs a warning and does nothing when the issue has no team", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const issue = makeFakeIssue({ team: Promise.resolve(null) });
    const updateIssue = vi.fn();
    injectSdk(client, { issue: vi.fn().mockResolvedValue(issue), updateIssue });

    await client.updateIssueState("issue-1", "Done");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith({ issueId: "issue-1" }, "Cannot update state: issue has no team");
  });

  it("logs a warning and does nothing when the named state cannot be found", async () => {
    const logger = makeLogger();
    const client = new RealLinearClient("key", logger as never);
    const issue = makeFakeIssue({ team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    const updateIssue = vi.fn();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue(issue),
      team: vi.fn().mockResolvedValue({ states: () => Promise.resolve({ nodes: [] }) }),
      updateIssue,
    });

    await client.updateIssueState("issue-1", "NonexistentState");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "issue-1", stateName: "NonexistentState" }),
      "Could not find workflow state by name",
    );
  });
});

describe("RealLinearClient.addLabel", () => {
  it("reuses an existing label by name and appends it to the issue's labelIds", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ labelIds: ["existing-id"] });
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "found-id", name: "urgent" }] });
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue(issue),
      issueLabels,
      updateIssue,
    });

    await client.addLabel("issue-1", "urgent");

    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["existing-id", "found-id"] });
  });

  it("creates a new label when none exists, scoped to the issue's team", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ labelIds: [], team: Promise.resolve({ id: "team-1", key: "PRY" }) });
    const createIssueLabel = vi.fn().mockResolvedValue({ issueLabel: Promise.resolve({ id: "new-id" }) });
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue(issue),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel,
      updateIssue,
    });

    await client.addLabel("issue-1", "new-label");

    expect(createIssueLabel).toHaveBeenCalledWith({ name: "new-label", teamId: "team-1" });
    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["new-id"] });
  });

  it("throws when label creation does not return a created label", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ team: Promise.resolve(null) });
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue(issue),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [] }),
      createIssueLabel: vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(null) }),
    });

    await expect(client.addLabel("issue-1", "new-label")).rejects.toThrow(
      "Failed to create label: new-label",
    );
  });

  it("does not duplicate a label already present on the issue", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ labelIds: ["found-id"] });
    const updateIssue = vi.fn();
    injectSdk(client, {
      issue: vi.fn().mockResolvedValue(issue),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "found-id", name: "urgent" }] }),
      updateIssue,
    });

    await client.addLabel("issue-1", "urgent");

    expect(updateIssue).not.toHaveBeenCalled();
  });
});

describe("RealLinearClient.removeLabel", () => {
  it("removes a label by resolving its id from the issue's labels when not cached", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({
      labelIds: ["bug-id", "urgent-id"],
      labels: () =>
        Promise.resolve({
          nodes: [
            { id: "bug-id", name: "bug" },
            { id: "urgent-id", name: "urgent" },
          ],
        }),
    });
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    injectSdk(client, { issue: vi.fn().mockResolvedValue(issue), updateIssue });

    await client.removeLabel("issue-1", "urgent");

    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["bug-id"] });
  });

  it("is a no-op when the named label is not found on the issue", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ labels: () => Promise.resolve({ nodes: [] }) });
    const updateIssue = vi.fn();
    injectSdk(client, { issue: vi.fn().mockResolvedValue(issue), updateIssue });

    await client.removeLabel("issue-1", "missing");

    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("uses the cached label id on a subsequent call instead of re-fetching labels", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const labelsFn = vi
      .fn()
      .mockResolvedValue({ nodes: [{ id: "urgent-id", name: "urgent" }] });
    const issue = makeFakeIssue({ labelIds: ["urgent-id"], labels: labelsFn });
    const updateIssue = vi.fn().mockResolvedValue(undefined);
    injectSdk(client, { issue: vi.fn().mockResolvedValue(issue), updateIssue });

    await client.removeLabel("issue-1", "urgent");
    await client.removeLabel("issue-1", "urgent");

    expect(labelsFn).toHaveBeenCalledTimes(1);
    expect(updateIssue).toHaveBeenCalledTimes(2);
  });
});

describe("RealLinearClient.listLabels", () => {
  it("returns label names and populates the label cache", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({
      labels: () =>
        Promise.resolve({
          nodes: [
            { id: "bug-id", name: "bug" },
            { id: "urgent-id", name: "urgent" },
          ],
        }),
    });
    injectSdk(client, { issue: vi.fn().mockResolvedValue(issue) });

    const names = await client.listLabels("issue-1");

    expect(names).toEqual(["bug", "urgent"]);
  });

  it("handles a null labels connection", async () => {
    const client = new RealLinearClient("key", makeLogger() as never);
    const issue = makeFakeIssue({ labels: () => Promise.resolve(null) });
    injectSdk(client, { issue: vi.fn().mockResolvedValue(issue) });

    expect(await client.listLabels("issue-1")).toEqual([]);
  });
});
