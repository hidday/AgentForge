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

function makeFakeIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Issue title",
    description: "Issue description",
    branchName: "ai/issue-1",
    priority: 0,
    url: "https://linear.app/team/issue/PRY-1",
    labelIds: [] as string[],
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve(null),
    cycle: Promise.resolve(null),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [] as Array<{ id: string; name: string }> }),
    ...overrides,
  };
}

describe("RealLinearClient", () => {
  let client: RealLinearClient;
  let sdk: Record<string, ReturnType<typeof vi.fn>>;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    logger = makeLogger();
    client = new RealLinearClient("test-key", logger as never);
    sdk = {};
    (client as unknown as { sdk: typeof sdk }).sdk = sdk;
  });

  describe("getIssue", () => {
    it("maps the SDK issue, including resolved relations, into a LinearIssue", async () => {
      const issue = makeFakeIssue({
        labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
        state: Promise.resolve({ id: "s1", name: "In Progress" }),
        project: Promise.resolve({ id: "p1", name: "Alpha" }),
        cycle: Promise.resolve({ id: "c1", name: "Cycle 3" }),
        team: Promise.resolve({ id: "t1", key: "ENG" }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);

      const result = await client.getIssue("issue-1");

      expect(result).toEqual({
        id: "issue-1",
        identifier: "PRY-1",
        title: "Issue title",
        description: "Issue description",
        branchName: "ai/issue-1",
        state: "In Progress",
        labels: ["bug"],
        priority: 0,
        url: "https://linear.app/team/issue/PRY-1",
        project: "Alpha",
        team: "ENG",
        cycle: "Cycle 3",
      });
    });

    it("defaults missing state/description/relations to safe fallbacks", async () => {
      const issue = makeFakeIssue({
        description: null,
        state: Promise.resolve(null),
        project: Promise.resolve(null),
        cycle: Promise.resolve(null),
        team: Promise.resolve(null),
        labels: () => Promise.resolve(null),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);

      const result = await client.getIssue("issue-1");

      expect(result.state).toBe("Unknown");
      expect(result.description).toBe("");
      expect(result.labels).toEqual([]);
      expect(result.project).toBeUndefined();
      expect(result.team).toBeUndefined();
      expect(result.cycle).toBeUndefined();
    });
  });

  describe("getRelatedContext", () => {
    it("treats a null inverseRelations connection as having no blockers", async () => {
      const focus = makeFakeIssue({
        id: "focus-id",
        inverseRelations: () => Promise.resolve(null),
      });
      sdk.issue = vi.fn().mockResolvedValue(focus);

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.blockers).toEqual([]);
    });

    it("defaults a related issue's missing labels and state to safe fallbacks", async () => {
      const parent = makeFakeIssue({
        id: "parent-id",
        identifier: "PRY-100",
        labels: () => Promise.resolve(null),
        state: Promise.resolve(null),
      });
      const focus = makeFakeIssue({
        id: "focus-id",
        parent: Promise.resolve(parent),
        inverseRelations: () => Promise.resolve({ nodes: [] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(focus);

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.parent?.labels).toEqual([]);
      expect(ctx.parent?.state).toBe("Unknown");
    });

    it("logs a warning and filters out a blocker whose relation fails to hydrate", async () => {
      const blocker = makeFakeIssue({ id: "blocker-id", identifier: "PRY-101" });
      const failingRelation = {
        id: "rel-1",
        type: "blocks",
        issue: Promise.reject(new Error("hydrate failed")),
      };
      const okRelation = { id: "rel-2", type: "blocks", issue: Promise.resolve(blocker) };
      const focus = makeFakeIssue({
        id: "focus-id",
        inverseRelations: () => Promise.resolve({ nodes: [failingRelation, okRelation] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(focus);

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.blockers).toHaveLength(1);
      expect(ctx.blockers[0].id).toBe("blocker-id");
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ relationId: "rel-1", focusIssueId: "focus-id" }),
        "Failed to hydrate blocker issue from relation",
      );
    });
  });

  describe("searchIssues", () => {
    it("builds a GraphQL filter from projectName, assigneeMe and team, and maps results", async () => {
      const issue = makeFakeIssue({
        labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
        project: Promise.resolve({ id: "p1", name: "Alpha" }),
        cycle: Promise.resolve({ id: "c1", name: "Cycle 1" }),
        team: Promise.resolve({ id: "t1", key: "ENG" }),
      });
      sdk.issues = vi.fn().mockResolvedValue({ nodes: [issue] });

      const results = await client.searchIssues({
        state: "Todo",
        projectName: "Alpha",
        assigneeMe: true,
        team: "ENG",
      });

      expect(sdk.issues).toHaveBeenCalledWith({
        filter: {
          state: { name: { eq: "Todo" } },
          project: { name: { eq: "Alpha" } },
          assignee: { isMe: { eq: true } },
          team: { or: [{ name: { eq: "ENG" } }, { key: { eq: "ENG" } }] },
        },
      });
      expect(results).toEqual([
        {
          id: "issue-1",
          identifier: "PRY-1",
          title: "Issue title",
          description: "Issue description",
          branchName: "ai/issue-1",
          state: "Todo",
          labels: ["bug"],
          priority: 0,
          url: "https://linear.app/team/issue/PRY-1",
          project: "Alpha",
          team: "ENG",
          cycle: "Cycle 1",
        },
      ]);
    });

    it("omits optional filter fields and returns an empty list when there are no matches", async () => {
      sdk.issues = vi.fn().mockResolvedValue({ nodes: [] });

      const results = await client.searchIssues({ state: "Todo" });

      expect(sdk.issues).toHaveBeenCalledWith({
        filter: { state: { name: { eq: "Todo" } } },
      });
      expect(results).toEqual([]);
    });

    it("handles a null issues connection", async () => {
      sdk.issues = vi.fn().mockResolvedValue(null);

      const results = await client.searchIssues({ state: "Todo" });

      expect(results).toEqual([]);
    });

    it("defaults missing labels/project/cycle/team/description for a matched issue", async () => {
      const issue = makeFakeIssue({
        description: null,
        labels: () => Promise.resolve(null),
        project: Promise.resolve(null),
        cycle: Promise.resolve(null),
        team: Promise.resolve(null),
      });
      sdk.issues = vi.fn().mockResolvedValue({ nodes: [issue] });

      const [result] = await client.searchIssues({ state: "Todo" });

      expect(result.labels).toEqual([]);
      expect(result.project).toBeUndefined();
      expect(result.team).toBeUndefined();
      expect(result.cycle).toBeUndefined();
      expect(result.description).toBe("");
    });
  });

  describe("postComment", () => {
    it("creates a comment via the SDK", async () => {
      sdk.createComment = vi.fn().mockResolvedValue(undefined);

      await client.postComment("issue-1", "a comment");

      expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "a comment" });
    });
  });

  describe("updateIssueState", () => {
    it("resolves the state id for the issue's team and updates the issue", async () => {
      const issue = makeFakeIssue({ team: Promise.resolve({ id: "team-1", key: "ENG" }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.team = vi.fn().mockResolvedValue({
        states: () =>
          Promise.resolve({ nodes: [{ id: "state-done", name: "Done" }] }),
      });
      sdk.updateIssue = vi.fn().mockResolvedValue(undefined);

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-done" });
    });

    it("caches the resolved state map across calls for the same team", async () => {
      const issue = makeFakeIssue({ team: Promise.resolve({ id: "team-1", key: "ENG" }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "state-done", name: "Done" }] });
      sdk.team = vi.fn().mockResolvedValue({ states: statesFn });
      sdk.updateIssue = vi.fn().mockResolvedValue(undefined);

      await client.updateIssueState("issue-1", "Done");
      await client.updateIssueState("issue-1", "Done");

      expect(sdk.team).toHaveBeenCalledTimes(1);
    });

    it("warns and returns without updating when the issue has no team", async () => {
      const issue = makeFakeIssue({ team: Promise.resolve(null) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.updateIssue = vi.fn();

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        { issueId: "issue-1" },
        "Cannot update state: issue has no team",
      );
    });

    it("treats a null states connection as having no states", async () => {
      const issue = makeFakeIssue({ team: Promise.resolve({ id: "team-1", key: "ENG" }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.team = vi.fn().mockResolvedValue({ states: () => Promise.resolve(null) });
      sdk.updateIssue = vi.fn();

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        { issueId: "issue-1", stateName: "Done", teamId: "team-1" },
        "Could not find workflow state by name",
      );
    });

    it("warns and returns without updating when the state name is not found", async () => {
      const issue = makeFakeIssue({ team: Promise.resolve({ id: "team-1", key: "ENG" }) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.team = vi.fn().mockResolvedValue({ states: () => Promise.resolve({ nodes: [] }) });
      sdk.updateIssue = vi.fn();

      await client.updateIssueState("issue-1", "Nonexistent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        { issueId: "issue-1", stateName: "Nonexistent", teamId: "team-1" },
        "Could not find workflow state by name",
      );
    });
  });

  describe("addLabel", () => {
    it("creates a label when none exists, and adds it to the issue", async () => {
      const issue = makeFakeIssue({
        labelIds: [],
        team: Promise.resolve({ id: "team-1", key: "ENG" }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel = vi.fn().mockResolvedValue({
        issueLabel: Promise.resolve({ id: "label-new", name: "bug" }),
      });
      sdk.updateIssue = vi.fn().mockResolvedValue(undefined);

      await client.addLabel("issue-1", "bug");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "bug", teamId: "team-1" });
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-new"] });
    });

    it("reuses an existing label id and does not add a duplicate", async () => {
      const issue = makeFakeIssue({
        labelIds: ["label-existing"],
        team: Promise.resolve({ id: "team-1", key: "ENG" }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "label-existing", name: "bug" }] });
      sdk.updateIssue = vi.fn();

      await client.addLabel("issue-1", "bug");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("creates a label without a teamId when the issue has no team", async () => {
      const issue = makeFakeIssue({ labelIds: [], team: Promise.resolve(null) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel = vi.fn().mockResolvedValue({
        issueLabel: Promise.resolve({ id: "label-new", name: "bug" }),
      });
      sdk.updateIssue = vi.fn().mockResolvedValue(undefined);

      await client.addLabel("issue-1", "bug");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "bug" });
    });

    it("throws when label creation fails to return an issueLabel", async () => {
      const issue = makeFakeIssue({ labelIds: [], team: Promise.resolve(null) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel = vi.fn().mockResolvedValue({ issueLabel: Promise.resolve(undefined) });

      await expect(client.addLabel("issue-1", "bug")).rejects.toThrow(
        "Failed to create label: bug",
      );
    });

    it("uses a cached label id on a later call without re-querying the SDK", async () => {
      const issue = makeFakeIssue({ labelIds: [], team: Promise.resolve(null) });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.issueLabels = vi.fn().mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel = vi.fn().mockResolvedValue({
        issueLabel: Promise.resolve({ id: "label-new", name: "bug" }),
      });
      sdk.updateIssue = vi.fn().mockResolvedValue(undefined);

      await client.addLabel("issue-1", "bug");
      await client.addLabel("issue-1", "bug");

      expect(sdk.issueLabels).toHaveBeenCalledTimes(1);
    });
  });

  describe("removeLabel", () => {
    it("looks up and removes an uncached label by name", async () => {
      const issue = makeFakeIssue({
        labelIds: ["label-a", "label-b"],
        labels: () => Promise.resolve({ nodes: [{ id: "label-a", name: "bug" }] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.updateIssue = vi.fn().mockResolvedValue(undefined);

      await client.removeLabel("issue-1", "bug");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-b"] });
    });

    it("is a no-op when the label name does not match any label on the issue", async () => {
      const issue = makeFakeIssue({
        labelIds: ["label-a"],
        labels: () => Promise.resolve({ nodes: [{ id: "label-a", name: "bug" }] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.updateIssue = vi.fn();

      await client.removeLabel("issue-1", "nonexistent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("uses the cached label id on a subsequent call", async () => {
      const issue = makeFakeIssue({
        labelIds: ["label-a", "label-b"],
        labels: () => Promise.resolve({ nodes: [{ id: "label-a", name: "bug" }] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);
      sdk.updateIssue = vi.fn().mockResolvedValue(undefined);

      await client.removeLabel("issue-1", "bug");
      await client.removeLabel("issue-1", "bug");

      expect(sdk.updateIssue).toHaveBeenCalledTimes(2);
      expect(sdk.updateIssue).toHaveBeenLastCalledWith("issue-1", { labelIds: ["label-b"] });
    });
  });

  describe("listLabels", () => {
    it("returns label names and populates the label cache", async () => {
      const issue = makeFakeIssue({
        labelIds: ["label-a"],
        labels: () =>
          Promise.resolve({ nodes: [{ id: "label-a", name: "bug" }, { id: "label-b", name: "ui" }] }),
      });
      sdk.issue = vi.fn().mockResolvedValue(issue);

      const names = await client.listLabels("issue-1");

      expect(names).toEqual(["bug", "ui"]);
    });

    it("returns an empty array when the connection has no nodes", async () => {
      const issue = makeFakeIssue({ labels: () => Promise.resolve(null) });
      sdk.issue = vi.fn().mockResolvedValue(issue);

      expect(await client.listLabels("issue-1")).toEqual([]);
    });
  });
});
