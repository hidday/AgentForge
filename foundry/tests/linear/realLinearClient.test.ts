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
  inverseRelations: () => Promise<{ nodes: unknown[] }>;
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

describe("RealLinearClient", () => {
  let client: RealLinearClient;
  let logger: ReturnType<typeof makeLogger>;
  let sdk: {
    issue: ReturnType<typeof vi.fn>;
    issues: ReturnType<typeof vi.fn>;
    createComment: ReturnType<typeof vi.fn>;
    updateIssue: ReturnType<typeof vi.fn>;
    team: ReturnType<typeof vi.fn>;
    issueLabels: ReturnType<typeof vi.fn>;
    createIssueLabel: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    logger = makeLogger();
    client = new RealLinearClient("test-key", logger as never);
    sdk = {
      issue: vi.fn(),
      issues: vi.fn(),
      createComment: vi.fn().mockResolvedValue({}),
      updateIssue: vi.fn().mockResolvedValue({}),
      team: vi.fn(),
      issueLabels: vi.fn(),
      createIssueLabel: vi.fn(),
    };
    (client as unknown as { sdk: typeof sdk }).sdk = sdk;
  });

  describe("getIssue", () => {
    it("maps all fields, including project/cycle/team, on success", async () => {
      const fake = makeFakeIssue({
        id: "focus-id",
        identifier: "PRY-1",
        title: "Issue title",
        description: "Issue description",
        priority: 3,
        labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
        state: Promise.resolve({ id: "s1", name: "In Progress" }),
        project: Promise.resolve({ name: "Backend" }),
        cycle: Promise.resolve({ name: "Sprint 1" }),
        team: Promise.resolve({ id: "t1", key: "PRY" }),
      });
      sdk.issue.mockResolvedValue(fake);

      const issue = await client.getIssue("focus-id");

      expect(issue).toEqual({
        id: "focus-id",
        identifier: "PRY-1",
        title: "Issue title",
        description: "Issue description",
        branchName: "ai/issue-1",
        state: "In Progress",
        labels: ["bug"],
        priority: 3,
        url: "https://linear.app/team/issue/PRY-1",
        project: "Backend",
        team: "PRY",
        cycle: "Sprint 1",
      });
    });

    it("defaults description to empty string, state to 'Unknown', and omits project/cycle/team when absent", async () => {
      const fake = makeFakeIssue({
        id: "focus-id",
        description: null,
        state: Promise.resolve(null),
        project: Promise.resolve(null),
        cycle: Promise.resolve(null),
        team: Promise.resolve(null),
        labels: () => Promise.resolve(null),
      });
      sdk.issue.mockResolvedValue(fake);

      const issue = await client.getIssue("focus-id");

      expect(issue.description).toBe("");
      expect(issue.state).toBe("Unknown");
      expect(issue.labels).toEqual([]);
      expect(issue.project).toBeUndefined();
      expect(issue.cycle).toBeUndefined();
      expect(issue.team).toBeUndefined();
    });
  });

  describe("getRelatedContext error handling", () => {
    it("skips a blocker relation whose issue fails to hydrate, logging a warning instead of throwing", async () => {
      const goodBlocker = makeFakeIssue({ id: "blocker-good", identifier: "PRY-1" });
      const focus = makeFakeIssue({
        id: "focus-id",
        parent: Promise.resolve(null),
        inverseRelations: () =>
          Promise.resolve({
            nodes: [
              { id: "rel-bad", type: "blocks", issue: Promise.reject(new Error("fetch failed")) },
              { id: "rel-good", type: "blocks", issue: Promise.resolve(goodBlocker) },
            ],
          }),
      });
      sdk.issue.mockResolvedValue(focus);

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.blockers).toHaveLength(1);
      expect(ctx.blockers[0].id).toBe("blocker-good");
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe("searchIssues", () => {
    it("builds a filter from state alone when no other filters are given", async () => {
      sdk.issues.mockResolvedValue({ nodes: [] });

      await client.searchIssues({ state: "Todo" });

      expect(sdk.issues).toHaveBeenCalledWith({
        filter: { state: { name: { eq: "Todo" } } },
      });
    });

    it("adds project, assignee and team clauses when provided", async () => {
      sdk.issues.mockResolvedValue({ nodes: [] });

      await client.searchIssues({
        state: "Todo",
        projectName: "Backend",
        assigneeMe: true,
        team: "PRY",
      });

      expect(sdk.issues).toHaveBeenCalledWith({
        filter: {
          state: { name: { eq: "Todo" } },
          project: { name: { eq: "Backend" } },
          assignee: { isMe: { eq: true } },
          team: { or: [{ name: { eq: "PRY" } }, { key: { eq: "PRY" } }] },
        },
      });
    });

    it("maps each result issue, using the filter's state name directly (not the fetched state)", async () => {
      const fake = makeFakeIssue({
        id: "a",
        identifier: "PRY-1",
        labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
        project: Promise.resolve({ name: "Backend" }),
        cycle: Promise.resolve({ name: "Sprint 1" }),
        team: Promise.resolve({ id: "t1", key: "PRY" }),
      });
      sdk.issues.mockResolvedValue({ nodes: [fake] });

      const results = await client.searchIssues({ state: "Todo" });

      expect(results).toEqual([
        {
          id: "a",
          identifier: "PRY-1",
          title: "Issue title",
          description: "Issue description",
          branchName: "ai/issue-1",
          state: "Todo",
          labels: ["bug"],
          priority: 0,
          url: "https://linear.app/team/issue/PRY-1",
          project: "Backend",
          team: "PRY",
          cycle: "Sprint 1",
        },
      ]);
    });

    it("returns an empty array (boundary) when the SDK returns no nodes", async () => {
      sdk.issues.mockResolvedValue({ nodes: [] });

      await expect(client.searchIssues({ state: "Todo" })).resolves.toEqual([]);
    });

    it("defaults project/team/cycle to undefined when absent on a result issue", async () => {
      const fake = makeFakeIssue({
        id: "a",
        project: Promise.resolve(null),
        cycle: Promise.resolve(null),
        team: Promise.resolve(null),
      });
      sdk.issues.mockResolvedValue({ nodes: [fake] });

      const [result] = await client.searchIssues({ state: "Todo" });

      expect(result.project).toBeUndefined();
      expect(result.team).toBeUndefined();
      expect(result.cycle).toBeUndefined();
    });

    it("returns an empty array (boundary) when the SDK's connection is null", async () => {
      sdk.issues.mockResolvedValue(null);

      await expect(client.searchIssues({ state: "Todo" })).resolves.toEqual([]);
    });
  });

  describe("postComment", () => {
    it("posts a comment via the SDK", async () => {
      await client.postComment("issue-1", "hello");

      expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello" });
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe("updateIssueState", () => {
    it("resolves the state id from the team's workflow states and updates the issue", async () => {
      const fake = makeFakeIssue({ id: "issue-1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
      sdk.issue.mockResolvedValue(fake);
      sdk.team.mockResolvedValue({
        states: () =>
          Promise.resolve({
            nodes: [
              { id: "state-todo", name: "Todo" },
              { id: "state-done", name: "Done" },
            ],
          }),
      });

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-done" });
    });

    it("caches the team's state map so a second call does not re-fetch the team", async () => {
      const fake = makeFakeIssue({ id: "issue-1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
      sdk.issue.mockResolvedValue(fake);
      sdk.team.mockResolvedValue({
        states: () => Promise.resolve({ nodes: [{ id: "state-done", name: "Done" }] }),
      });

      await client.updateIssueState("issue-1", "Done");
      await client.updateIssueState("issue-1", "Done");

      expect(sdk.team).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenCalledTimes(2);
    });

    it("warns and does not update when the issue has no team", async () => {
      const fake = makeFakeIssue({ id: "issue-1", team: Promise.resolve(null) });
      sdk.issue.mockResolvedValue(fake);

      await client.updateIssueState("issue-1", "Done");

      expect(logger.warn).toHaveBeenCalled();
      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("warns and does not update when the state name cannot be resolved", async () => {
      const fake = makeFakeIssue({ id: "issue-1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
      sdk.issue.mockResolvedValue(fake);
      sdk.team.mockResolvedValue({
        states: () => Promise.resolve({ nodes: [{ id: "state-todo", name: "Todo" }] }),
      });

      await client.updateIssueState("issue-1", "Nonexistent State");

      expect(logger.warn).toHaveBeenCalled();
      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("treats a null workflow-states connection as empty (boundary), warning instead of throwing", async () => {
      const fake = makeFakeIssue({ id: "issue-1", team: Promise.resolve({ id: "team-1", key: "PRY" }) });
      sdk.issue.mockResolvedValue(fake);
      sdk.team.mockResolvedValue({ states: () => Promise.resolve(null) });

      await client.updateIssueState("issue-1", "Done");

      expect(logger.warn).toHaveBeenCalled();
      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });
  });

  describe("addLabel", () => {
    it("creates a new label (via the team) when none exists and adds it to the issue", async () => {
      const fake = makeFakeIssue({ id: "issue-1", labelIds: ["existing-id"] });
      sdk.issue.mockResolvedValue(fake);
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({
        issueLabel: Promise.resolve({ id: "new-label-id", name: "urgent" }),
      });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent", teamId: "team-1" });
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", {
        labelIds: ["existing-id", "new-label-id"],
      });
    });

    it("reuses an existing label found via issueLabels instead of creating a new one", async () => {
      const fake = makeFakeIssue({ id: "issue-1", labelIds: [] });
      sdk.issue.mockResolvedValue(fake);
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "found-id", name: "urgent" }] });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).not.toHaveBeenCalled();
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["found-id"] });
    });

    it("does not call updateIssue when the issue already has the label", async () => {
      const fake = makeFakeIssue({ id: "issue-1", labelIds: ["label-id"] });
      sdk.issue.mockResolvedValue(fake);
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-id", name: "urgent" }] });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("uses the label cache on a second call for the same label name, skipping issueLabels", async () => {
      const fake = makeFakeIssue({ id: "issue-1", labelIds: [] });
      sdk.issue.mockResolvedValue(fake);
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "found-id", name: "urgent" }] });

      await client.addLabel("issue-1", "urgent");
      await client.addLabel("issue-1", "urgent");

      expect(sdk.issueLabels).toHaveBeenCalledTimes(1);
    });

    it("throws when label creation succeeds but returns no issueLabel", async () => {
      const fake = makeFakeIssue({ id: "issue-1", labelIds: [], team: Promise.resolve(null) });
      sdk.issue.mockResolvedValue(fake);
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve(undefined) });

      await expect(client.addLabel("issue-1", "urgent")).rejects.toThrow(
        "Failed to create label: urgent",
      );
    });

    it("creates a label without a teamId when the issue has no team", async () => {
      const fake = makeFakeIssue({ id: "issue-1", labelIds: [], team: Promise.resolve(null) });
      sdk.issue.mockResolvedValue(fake);
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({
        issueLabel: Promise.resolve({ id: "new-label-id", name: "urgent" }),
      });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent" });
    });
  });

  describe("removeLabel", () => {
    it("removes a label found via the issue's labels() when not cached", async () => {
      const fake = makeFakeIssue({
        id: "issue-1",
        labelIds: ["label-id", "other-id"],
        labels: () => Promise.resolve({ nodes: [{ id: "label-id", name: "urgent" }] }),
      });
      sdk.issue.mockResolvedValue(fake);

      await client.removeLabel("issue-1", "urgent");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["other-id"] });
    });

    it("is a no-op (boundary) when the label is not found on the issue", async () => {
      const fake = makeFakeIssue({
        id: "issue-1",
        labelIds: ["other-id"],
        labels: () => Promise.resolve({ nodes: [] }),
      });
      sdk.issue.mockResolvedValue(fake);

      await client.removeLabel("issue-1", "nonexistent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("uses the cached label id on a subsequent call, skipping labels()", async () => {
      const labelsFn = vi.fn().mockResolvedValue({ nodes: [{ id: "label-id", name: "urgent" }] });
      const fake = makeFakeIssue({ id: "issue-1", labelIds: ["label-id"], labels: labelsFn });
      sdk.issue.mockResolvedValue(fake);

      await client.removeLabel("issue-1", "urgent");
      await client.removeLabel("issue-1", "urgent");

      expect(labelsFn).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenCalledTimes(2);
    });
  });

  describe("listLabels", () => {
    it("returns label names and populates the label cache as a side effect", async () => {
      const fake = makeFakeIssue({
        id: "issue-1",
        labelIds: ["label-id"],
        labels: () => Promise.resolve({ nodes: [{ id: "label-id", name: "urgent" }] }),
      });
      sdk.issue.mockResolvedValue(fake);

      const names = await client.listLabels("issue-1");

      expect(names).toEqual(["urgent"]);

      // Exercise the cache populated above via removeLabel, which should now
      // skip calling labels() entirely.
      const labelsFn = vi.fn();
      sdk.issue.mockResolvedValue({ ...fake, labels: labelsFn });
      await client.removeLabel("issue-1", "urgent");
      expect(labelsFn).not.toHaveBeenCalled();
    });

    it("returns an empty array (boundary) when the issue has no labels", async () => {
      const fake = makeFakeIssue({ id: "issue-1", labels: () => Promise.resolve({ nodes: [] }) });
      sdk.issue.mockResolvedValue(fake);

      await expect(client.listLabels("issue-1")).resolves.toEqual([]);
    });

    it("returns an empty array (boundary) when the labels connection is null", async () => {
      const fake = makeFakeIssue({ id: "issue-1", labels: () => Promise.resolve(null) });
      sdk.issue.mockResolvedValue(fake);

      await expect(client.listLabels("issue-1")).resolves.toEqual([]);
    });
  });
});
