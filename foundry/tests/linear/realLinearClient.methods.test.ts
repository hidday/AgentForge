import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeClient() {
  const logger = makeLogger();
  const client = new RealLinearClient("test-key", logger as never);
  return { client, logger };
}

function setSdk(client: RealLinearClient, sdk: Record<string, unknown>) {
  (client as unknown as { sdk: Record<string, unknown> }).sdk = sdk;
}

describe("RealLinearClient.getIssue", () => {
  it("maps SDK issue fields, defaulting missing optional relations", async () => {
    const { client } = makeClient();
    setSdk(client, {
      issue: () =>
        Promise.resolve({
          id: "issue-1",
          identifier: "PRY-1",
          title: "Title",
          description: null,
          branchName: "ai/issue-1",
          priority: 2,
          url: "https://linear.app/x",
          state: Promise.resolve(null),
          project: Promise.resolve(null),
          cycle: Promise.resolve(null),
          team: Promise.resolve(null),
          labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
        }),
    });

    const issue = await client.getIssue("issue-1");

    expect(issue).toEqual({
      id: "issue-1",
      identifier: "PRY-1",
      title: "Title",
      description: "",
      branchName: "ai/issue-1",
      state: "Unknown",
      labels: ["bug"],
      priority: 2,
      url: "https://linear.app/x",
      project: undefined,
      team: undefined,
      cycle: undefined,
    });
  });

  it("maps present state/project/cycle/team names", async () => {
    const { client } = makeClient();
    setSdk(client, {
      issue: () =>
        Promise.resolve({
          id: "issue-1",
          identifier: "PRY-1",
          title: "Title",
          description: "desc",
          branchName: "ai/issue-1",
          priority: 1,
          url: "https://linear.app/x",
          state: Promise.resolve({ name: "In Progress" }),
          project: Promise.resolve({ name: "Project X" }),
          cycle: Promise.resolve({ name: "Cycle 3" }),
          team: Promise.resolve({ key: "PRY" }),
          labels: () => Promise.resolve({ nodes: [] }),
        }),
    });

    const issue = await client.getIssue("issue-1");

    expect(issue.state).toBe("In Progress");
    expect(issue.project).toBe("Project X");
    expect(issue.cycle).toBe("Cycle 3");
    expect(issue.team).toBe("PRY");
  });
});

describe("RealLinearClient.searchIssues", () => {
  function makeSdkIssue(overrides: Record<string, unknown> = {}) {
    return {
      id: "issue-1",
      identifier: "PRY-1",
      title: "Title",
      description: "desc",
      branchName: "ai/issue-1",
      priority: 0,
      url: "https://linear.app/x",
      labels: () => Promise.resolve({ nodes: [] }),
      project: Promise.resolve(null),
      cycle: Promise.resolve(null),
      team: Promise.resolve(null),
      ...overrides,
    };
  }

  it("builds a minimal filter and maps results when only state is given", async () => {
    const issuesMock = vi.fn().mockResolvedValue({ nodes: [makeSdkIssue()] });
    const { client } = makeClient();
    setSdk(client, { issues: issuesMock });

    const results = await client.searchIssues({ state: "Todo" });

    expect(issuesMock).toHaveBeenCalledWith({
      filter: { state: { name: { eq: "Todo" } } },
    });
    expect(results).toHaveLength(1);
    expect(results[0].state).toBe("Todo");
  });

  it("adds project/assignee/team filters when provided", async () => {
    const issuesMock = vi.fn().mockResolvedValue({ nodes: [] });
    const { client } = makeClient();
    setSdk(client, { issues: issuesMock });

    await client.searchIssues({
      state: "Todo",
      projectName: "Project X",
      assigneeMe: true,
      team: "PRY",
    });

    expect(issuesMock).toHaveBeenCalledWith({
      filter: {
        state: { name: { eq: "Todo" } },
        project: { name: { eq: "Project X" } },
        assignee: { isMe: { eq: true } },
        team: { or: [{ name: { eq: "PRY" } }, { key: { eq: "PRY" } }] },
      },
    });
  });

  it("returns an empty array when the SDK finds no matching nodes", async () => {
    const { client } = makeClient();
    setSdk(client, { issues: vi.fn().mockResolvedValue({ nodes: undefined }) });

    const results = await client.searchIssues({ state: "Todo" });

    expect(results).toEqual([]);
  });

  it("maps project/cycle/team names onto each result", async () => {
    const { client } = makeClient();
    setSdk(client, {
      issues: vi.fn().mockResolvedValue({
        nodes: [
          makeSdkIssue({
            project: Promise.resolve({ name: "Project X" }),
            cycle: Promise.resolve({ name: "Cycle 1" }),
            team: Promise.resolve({ key: "PRY" }),
          }),
        ],
      }),
    });

    const [result] = await client.searchIssues({ state: "Todo" });

    expect(result.project).toBe("Project X");
    expect(result.cycle).toBe("Cycle 1");
    expect(result.team).toBe("PRY");
  });
});

describe("RealLinearClient.postComment", () => {
  it("creates a comment via the SDK", async () => {
    const createComment = vi.fn().mockResolvedValue({});
    const { client } = makeClient();
    setSdk(client, { createComment });

    await client.postComment("issue-1", "hello world");

    expect(createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello world" });
  });
});

describe("RealLinearClient.updateIssueState", () => {
  it("does nothing when the issue has no team", async () => {
    const updateIssue = vi.fn();
    const { client, logger } = makeClient();
    setSdk(client, {
      issue: () => Promise.resolve({ team: Promise.resolve(null) }),
      updateIssue,
    });

    await client.updateIssueState("issue-1", "Done");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("does nothing when the workflow state name cannot be resolved", async () => {
    const updateIssue = vi.fn();
    const team = vi.fn().mockResolvedValue({ id: "team-1", states: () => Promise.resolve({ nodes: [] }) });
    const { client, logger } = makeClient();
    setSdk(client, {
      issue: () => Promise.resolve({ team: Promise.resolve({ id: "team-1" }) }),
      team,
      updateIssue,
    });

    await client.updateIssueState("issue-1", "Nonexistent State");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("resolves the state id from the team's workflow states and updates the issue", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const team = vi.fn().mockResolvedValue({
      states: () =>
        Promise.resolve({ nodes: [{ id: "state-done", name: "Done" }] }),
    });
    const { client, logger } = makeClient();
    setSdk(client, {
      issue: () => Promise.resolve({ team: Promise.resolve({ id: "team-1" }) }),
      team,
      updateIssue,
    });

    await client.updateIssueState("issue-1", "Done");

    expect(updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-done" });
    expect(logger.debug).toHaveBeenCalled();
  });

  it("caches resolved states per team across calls", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const team = vi.fn().mockResolvedValue({
      states: () => Promise.resolve({ nodes: [{ id: "state-done", name: "Done" }] }),
    });
    const { client } = makeClient();
    setSdk(client, {
      issue: () => Promise.resolve({ team: Promise.resolve({ id: "team-1" }) }),
      team,
      updateIssue,
    });

    await client.updateIssueState("issue-1", "Done");
    await client.updateIssueState("issue-1", "Done");

    expect(team).toHaveBeenCalledTimes(1);
  });
});

describe("RealLinearClient.addLabel", () => {
  it("adds a cached label id without duplicating an existing one", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "label-1" }] });
    const { client } = makeClient();
    setSdk(client, {
      issue: () =>
        Promise.resolve({ team: Promise.resolve({ id: "team-1" }), labelIds: [] }),
      issueLabels,
      updateIssue,
    });

    await client.addLabel("issue-1", "bug");

    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-1"] });
  });

  it("does not add a duplicate label id when already present", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "label-1" }] });
    const { client } = makeClient();
    setSdk(client, {
      issue: () =>
        Promise.resolve({ team: Promise.resolve({ id: "team-1" }), labelIds: ["label-1"] }),
      issueLabels,
      updateIssue,
    });

    await client.addLabel("issue-1", "bug");

    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("creates a new label when none exists, scoping it to the issue's team", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
    const createIssueLabel = vi
      .fn()
      .mockResolvedValue({ issueLabel: Promise.resolve({ id: "label-new" }) });
    const { client } = makeClient();
    setSdk(client, {
      issue: () =>
        Promise.resolve({ team: Promise.resolve({ id: "team-1" }), labelIds: [] }),
      issueLabels,
      createIssueLabel,
      updateIssue,
    });

    await client.addLabel("issue-1", "new-label");

    expect(createIssueLabel).toHaveBeenCalledWith({ name: "new-label", teamId: "team-1" });
    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-new"] });
  });

  it("throws when label creation does not return an issueLabel", async () => {
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
    const createIssueLabel = vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(null) });
    const { client } = makeClient();
    setSdk(client, {
      issue: () => Promise.resolve({ team: Promise.resolve(null), labelIds: [] }),
      issueLabels,
      createIssueLabel,
      updateIssue: vi.fn(),
    });

    await expect(client.addLabel("issue-1", "broken-label")).rejects.toThrow(
      /Failed to create label: broken-label/,
    );
  });
});

describe("RealLinearClient.removeLabel", () => {
  it("removes a label looked up by name when not yet cached", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const { client } = makeClient();
    setSdk(client, {
      issue: () =>
        Promise.resolve({
          labelIds: ["label-1", "label-2"],
          labels: () => Promise.resolve({ nodes: [{ id: "label-1", name: "bug" }] }),
        }),
      updateIssue,
    });

    await client.removeLabel("issue-1", "bug");

    expect(updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-2"] });
  });

  it("does nothing when the named label is not found on the issue", async () => {
    const updateIssue = vi.fn();
    const { client } = makeClient();
    setSdk(client, {
      issue: () =>
        Promise.resolve({
          labelIds: ["label-1"],
          labels: () => Promise.resolve({ nodes: [] }),
        }),
      updateIssue,
    });

    await client.removeLabel("issue-1", "nonexistent");

    expect(updateIssue).not.toHaveBeenCalled();
  });

  it("uses the cached label id on a subsequent call without re-fetching labels", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const labels = vi.fn().mockResolvedValue({ nodes: [{ id: "label-1", name: "bug" }] });
    const { client } = makeClient();
    setSdk(client, {
      issue: () => Promise.resolve({ labelIds: ["label-1", "label-2"], labels }),
      updateIssue,
    });

    await client.removeLabel("issue-1", "bug");
    await client.removeLabel("issue-1", "bug");

    expect(labels).toHaveBeenCalledTimes(1);
    expect(updateIssue).toHaveBeenCalledTimes(2);
  });
});

describe("RealLinearClient.listLabels", () => {
  it("returns label names and populates the label cache", async () => {
    const { client } = makeClient();
    setSdk(client, {
      issue: () =>
        Promise.resolve({
          labels: () =>
            Promise.resolve({
              nodes: [
                { id: "l1", name: "bug" },
                { id: "l2", name: "feature" },
              ],
            }),
        }),
    });

    const names = await client.listLabels("issue-1");

    expect(names).toEqual(["bug", "feature"]);
  });

  it("returns an empty array when the issue has no labels", async () => {
    const { client } = makeClient();
    setSdk(client, { issue: () => Promise.resolve({ labels: () => Promise.resolve({ nodes: [] }) }) });

    await expect(client.listLabels("issue-1")).resolves.toEqual([]);
  });
});
