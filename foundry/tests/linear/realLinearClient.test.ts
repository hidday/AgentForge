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

function makeSdkIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Title",
    description: "Description",
    branchName: "ai/issue-1",
    priority: 1,
    url: "https://linear.app/team/issue/PRY-1",
    labelIds: [],
    state: Promise.resolve({ id: "s1", name: "Todo" }),
    project: Promise.resolve(null),
    cycle: Promise.resolve(null),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [] }),
    ...overrides,
  };
}

describe("RealLinearClient", () => {
  let client: RealLinearClient;
  let sdk: Record<string, unknown>;

  beforeEach(() => {
    client = new RealLinearClient("test-key", makeLogger() as never);
    sdk = {};
    (client as unknown as { sdk: Record<string, unknown> }).sdk = sdk;
  });

  describe("getIssue", () => {
    it("maps an SDK issue to a LinearIssue with resolved relations", async () => {
      const issue = makeSdkIssue({
        project: Promise.resolve({ name: "Alpha" }),
        cycle: Promise.resolve({ name: "Cycle 1" }),
        labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);

      const result = await client.getIssue("issue-1");

      expect(result).toEqual({
        id: "issue-1",
        identifier: "PRY-1",
        title: "Title",
        description: "Description",
        branchName: "ai/issue-1",
        state: "Todo",
        labels: ["bug"],
        priority: 1,
        url: "https://linear.app/team/issue/PRY-1",
        project: "Alpha",
        team: "PRY",
        cycle: "Cycle 1",
      });
    });

    it("defaults missing state/description/relations", async () => {
      const issue = makeSdkIssue({
        description: null,
        state: Promise.resolve(null),
        team: Promise.resolve(null),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);

      const result = await client.getIssue("issue-1");

      expect(result.description).toBe("");
      expect(result.state).toBe("Unknown");
      expect(result.team).toBeUndefined();
      expect(result.project).toBeUndefined();
      expect(result.cycle).toBeUndefined();
    });
  });

  describe("searchIssues", () => {
    it("builds a GraphQL filter from all provided fields and maps results", async () => {
      const issue = makeSdkIssue({ id: "found-1" });
      sdk.issues = vi.fn().mockResolvedValue({ nodes: [issue] });

      const results = await client.searchIssues({
        state: "Todo",
        projectName: "Alpha",
        assigneeMe: true,
        team: "PRY",
      });

      expect(sdk.issues).toHaveBeenCalledWith({
        filter: {
          state: { name: { eq: "Todo" } },
          project: { name: { eq: "Alpha" } },
          assignee: { isMe: { eq: true } },
          team: { or: [{ name: { eq: "PRY" } }, { key: { eq: "PRY" } }] },
        },
      });
      expect(results).toHaveLength(1);
      expect(results[0].id).toBe("found-1");
      expect(results[0].state).toBe("Todo");
    });

    it("returns an empty array when the SDK returns no nodes", async () => {
      sdk.issues = vi.fn().mockResolvedValue({ nodes: [] });

      const results = await client.searchIssues({ state: "Todo" });

      expect(results).toEqual([]);
    });

    it("handles a missing nodes connection gracefully", async () => {
      sdk.issues = vi.fn().mockResolvedValue(undefined);

      const results = await client.searchIssues({ state: "Todo" });

      expect(results).toEqual([]);
    });
  });

  it("postComment delegates to sdk.createComment", async () => {
    sdk.createComment = vi.fn().mockResolvedValue({});

    await client.postComment("issue-1", "a comment");

    expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "a comment" });
  });

  describe("updateIssueState", () => {
    it("resolves the state id for the issue's team and updates the issue", async () => {
      const issue = makeSdkIssue({ team: Promise.resolve({ id: "team-1" }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.team = vi.fn().mockResolvedValue({
        states: () =>
          Promise.resolve({ nodes: [{ id: "state-done", name: "Done" }] }),
      });
      sdk.updateIssue = vi.fn().mockResolvedValue({});

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-done" });
    });

    it("caches resolved team states across calls", async () => {
      const issue = makeSdkIssue({ team: Promise.resolve({ id: "team-1" }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "state-done", name: "Done" }] });
      sdk.team = vi.fn().mockResolvedValue({ states: statesFn });
      sdk.updateIssue = vi.fn().mockResolvedValue({});

      await client.updateIssueState("issue-1", "Done");
      await client.updateIssueState("issue-1", "Done");

      expect(sdk.team).toHaveBeenCalledTimes(1);
    });

    it("warns and returns without updating when the issue has no team", async () => {
      const issue = makeSdkIssue({ team: Promise.resolve(null) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.updateIssue = vi.fn();

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("warns and returns when the named state cannot be resolved", async () => {
      const issue = makeSdkIssue({ team: Promise.resolve({ id: "team-1" }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.team = vi.fn().mockResolvedValue({ states: () => Promise.resolve({ nodes: [] }) });
      sdk.updateIssue = vi.fn();

      await client.updateIssueState("issue-1", "NoSuchState");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });
  });

  describe("addLabel", () => {
    it("creates a new label and adds it when no cached or existing label is found", async () => {
      const issue = makeSdkIssue({ labelIds: ["existing-id"], team: Promise.resolve({ id: "team-1" }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel = vi.fn().mockResolvedValue({
        issueLabel: Promise.resolve({ id: "new-label-id" }),
      });
      sdk.updateIssue = vi.fn().mockResolvedValue({});

      await client.addLabel("issue-1", "fresh");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "fresh", teamId: "team-1" });
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", {
        labelIds: ["existing-id", "new-label-id"],
      });
    });

    it("reuses an existing label by name instead of creating one", async () => {
      const issue = makeSdkIssue({ labelIds: [] });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "label-x" }] });
      sdk.createIssueLabel = vi.fn();
      sdk.updateIssue = vi.fn().mockResolvedValue({});

      await client.addLabel("issue-1", "existing-name");

      expect(sdk.createIssueLabel).not.toHaveBeenCalled();
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-x"] });
    });

    it("does not add a duplicate labelId when already present", async () => {
      const issue = makeSdkIssue({ labelIds: ["label-x"] });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "label-x" }] });
      sdk.updateIssue = vi.fn();

      await client.addLabel("issue-1", "existing-name");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("throws when label creation does not return an issueLabel", async () => {
      const issue = makeSdkIssue({ labelIds: [] });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel = vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(null) });

      await expect(client.addLabel("issue-1", "fresh")).rejects.toThrow(/Failed to create label/);
    });
  });

  describe("removeLabel", () => {
    it("resolves the label id via the issue's labels when not cached", async () => {
      const issue = makeSdkIssue({
        labelIds: ["label-x", "label-y"],
        labels: () => Promise.resolve({ nodes: [{ id: "label-x", name: "bug" }] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.updateIssue = vi.fn().mockResolvedValue({});

      await client.removeLabel("issue-1", "bug");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-y"] });
    });

    it("is a no-op when the label name is not found on the issue", async () => {
      const issue = makeSdkIssue({ labelIds: [], labels: () => Promise.resolve({ nodes: [] }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.updateIssue = vi.fn();

      await client.removeLabel("issue-1", "missing");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("uses the cached label id on a second call instead of re-fetching labels", async () => {
      const labelsFn = vi
        .fn()
        .mockResolvedValue({ nodes: [{ id: "label-x", name: "bug" }] });
      const issue = makeSdkIssue({ labelIds: ["label-x"], labels: labelsFn });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.updateIssue = vi.fn().mockResolvedValue({});

      await client.removeLabel("issue-1", "bug");
      await client.removeLabel("issue-1", "bug");

      expect(labelsFn).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenCalledTimes(2);
    });
  });

  describe("listLabels", () => {
    it("returns label names and populates the label cache", async () => {
      const issue = makeSdkIssue({
        labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }, { id: "l2", name: "urgent" }] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);

      const names = await client.listLabels("issue-1");

      expect(names).toEqual(["bug", "urgent"]);
    });

    it("returns an empty array when the issue has no labels connection", async () => {
      const issue = makeSdkIssue({ labels: () => Promise.resolve(undefined) });
      sdk.issue = vi.fn().mockResolvedValue(issue);

      await expect(client.listLabels("issue-1")).resolves.toEqual([]);
    });
  });
});
