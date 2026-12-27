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
  state: Promise<{ id: string; name: string } | null>;
  project: Promise<{ name: string } | null>;
  cycle: Promise<{ name: string } | null>;
  team: Promise<{ id: string; key: string } | null>;
  labels: () => Promise<{ nodes: Array<{ id: string; name: string }> } | undefined>;
  parent?: Promise<FakeIssue | null>;
  inverseRelations?: () => Promise<{
    nodes?: Array<{ id: string; type: string; issue: Promise<FakeIssue> }>;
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
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve({ name: "Platform" }),
    cycle: Promise.resolve({ name: "Sprint 1" }),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [{ id: "label-bug", name: "bug" }] }),
    parent: Promise.resolve(null),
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

function makeFakeSdk() {
  return {
    issue: vi.fn(),
    issues: vi.fn(),
    createComment: vi.fn(),
    updateIssue: vi.fn(),
    team: vi.fn(),
    issueLabels: vi.fn(),
    createIssueLabel: vi.fn(),
  };
}

type FakeSdk = ReturnType<typeof makeFakeSdk>;

function makeClient(): { client: RealLinearClient; sdk: FakeSdk; logger: ReturnType<typeof makeLogger> } {
  const logger = makeLogger();
  const client = new RealLinearClient("test-key", logger as never);
  const sdk = makeFakeSdk();
  (client as unknown as { sdk: FakeSdk }).sdk = sdk;
  return { client, sdk, logger };
}

describe("RealLinearClient", () => {
  let client: RealLinearClient;
  let sdk: FakeSdk;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    ({ client, sdk, logger } = makeClient());
  });

  describe("getIssue", () => {
    it("maps all fields from the SDK issue", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ id: "issue-1", identifier: "PRY-42", title: "Fix bug" }),
      );

      const issue = await client.getIssue("issue-1");

      expect(issue).toEqual({
        id: "issue-1",
        identifier: "PRY-42",
        title: "Fix bug",
        description: "Issue description",
        branchName: "ai/issue-1",
        state: "Todo",
        labels: ["bug"],
        priority: 0,
        url: "https://linear.app/team/issue/PRY-1",
        project: "Platform",
        team: "PRY",
        cycle: "Sprint 1",
      });
    });

    it("defaults null description to an empty string", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", description: null }));

      const issue = await client.getIssue("issue-1");

      expect(issue.description).toBe("");
    });

    it("defaults missing state/project/cycle/team to Unknown/undefined", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          state: Promise.resolve(null),
          project: Promise.resolve(null),
          cycle: Promise.resolve(null),
          team: Promise.resolve(null),
        }),
      );

      const issue = await client.getIssue("issue-1");

      expect(issue.state).toBe("Unknown");
      expect(issue.project).toBeUndefined();
      expect(issue.cycle).toBeUndefined();
      expect(issue.team).toBeUndefined();
    });

    it("defaults labels to an empty array when the labels connection has no nodes", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ id: "issue-1", labels: () => Promise.resolve(undefined) }),
      );

      const issue = await client.getIssue("issue-1");

      expect(issue.labels).toEqual([]);
    });
  });

  describe("searchIssues", () => {
    it("builds a filter from state only and maps results", async () => {
      sdk.issues.mockResolvedValue({
        nodes: [makeFakeIssue({ id: "a", identifier: "PRY-1" })],
      });

      const results = await client.searchIssues({ state: "Todo" });

      expect(sdk.issues).toHaveBeenCalledWith({ filter: { state: { name: { eq: "Todo" } } } });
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
          project: "Platform",
          team: "PRY",
          cycle: "Sprint 1",
        },
      ]);
    });

    it("adds project, assignee, and team clauses when provided", async () => {
      sdk.issues.mockResolvedValue({ nodes: [] });

      await client.searchIssues({
        state: "Todo",
        projectName: "Platform",
        assigneeMe: true,
        team: "PRY",
      });

      expect(sdk.issues).toHaveBeenCalledWith({
        filter: {
          state: { name: { eq: "Todo" } },
          project: { name: { eq: "Platform" } },
          assignee: { isMe: { eq: true } },
          team: { or: [{ name: { eq: "PRY" } }, { key: { eq: "PRY" } }] },
        },
      });
    });

    it("returns an empty array when the connection has no nodes", async () => {
      sdk.issues.mockResolvedValue({ nodes: undefined });

      const results = await client.searchIssues({ state: "Todo" });

      expect(results).toEqual([]);
    });

    it("returns an empty array when the connection itself is null-ish", async () => {
      sdk.issues.mockResolvedValue(undefined);

      const results = await client.searchIssues({ state: "Todo" });

      expect(results).toEqual([]);
    });

    it("forces state on each mapped result to the requested state name", async () => {
      sdk.issues.mockResolvedValue({
        nodes: [makeFakeIssue({ id: "a", state: Promise.resolve({ id: "s", name: "Ignored" }) })],
      });

      const results = await client.searchIssues({ state: "Todo" });

      expect(results[0].state).toBe("Todo");
    });

    it("defaults per-issue labels, description, project, team, and cycle when absent", async () => {
      sdk.issues.mockResolvedValue({
        nodes: [
          makeFakeIssue({
            id: "a",
            description: null,
            labels: () => Promise.resolve(undefined),
            project: Promise.resolve(null),
            team: Promise.resolve(null),
            cycle: Promise.resolve(null),
          }),
        ],
      });

      const results = await client.searchIssues({ state: "Todo" });

      expect(results[0]).toMatchObject({
        description: "",
        labels: [],
        project: undefined,
        team: undefined,
        cycle: undefined,
      });
    });
  });

  describe("getRelatedContext edge cases", () => {
    it("treats a missing inverseRelations nodes list as no blockers", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ id: "focus-id", inverseRelations: () => Promise.resolve({}) }),
      );

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.blockers).toEqual([]);
    });

    it("skips a blocker relation whose issue fails to hydrate and logs a warning", async () => {
      const goodBlocker = makeFakeIssue({ id: "blocker-id", identifier: "PRY-101" });
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "focus-id",
          inverseRelations: () =>
            Promise.resolve({
              nodes: [
                {
                  id: "rel-bad",
                  type: "blocks",
                  issue: Promise.reject(new Error("deleted")),
                },
                { id: "rel-good", type: "blocks", issue: Promise.resolve(goodBlocker) },
              ],
            }),
        }),
      );

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.blockers).toHaveLength(1);
      expect(ctx.blockers[0].id).toBe("blocker-id");
      expect(logger.warn).toHaveBeenCalled();
    });

    it("defaults parent labels and state when its labels/state are absent", async () => {
      const parent = makeFakeIssue({
        id: "parent-id",
        identifier: "PRY-100",
        labels: () => Promise.resolve(undefined),
        state: Promise.resolve(null),
      });
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ id: "focus-id", parent: Promise.resolve(parent) }),
      );

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.parent?.labels).toEqual([]);
      expect(ctx.parent?.state).toBe("Unknown");
    });
  });

  describe("postComment", () => {
    it("creates a comment via the SDK", async () => {
      sdk.createComment.mockResolvedValue({});

      await client.postComment("issue-1", "hello");

      expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello" });
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe("updateIssueState", () => {
    it("warns and does not update when the issue has no team", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", team: Promise.resolve(null) }));

      await client.updateIssueState("issue-1", "Done");

      expect(logger.warn).toHaveBeenCalled();
      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("warns and does not update when the state name cannot be resolved", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));
      sdk.team.mockResolvedValue({
        states: () => Promise.resolve({ nodes: [{ id: "s1", name: "Todo" }] }),
      });

      await client.updateIssueState("issue-1", "NonexistentState");

      expect(logger.warn).toHaveBeenCalled();
      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("resolves the state id and updates the issue", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));
      sdk.team.mockResolvedValue({
        states: () => Promise.resolve({ nodes: [{ id: "s-done", name: "Done" }] }),
      });

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "s-done" });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("caches resolved states per team so the states query runs only once", async () => {
      const statesFn = vi.fn().mockResolvedValue({ nodes: [{ id: "s-done", name: "Done" }] });
      sdk.issue
        .mockResolvedValueOnce(makeFakeIssue({ id: "issue-1" }))
        .mockResolvedValueOnce(makeFakeIssue({ id: "issue-2" }));
      sdk.team.mockResolvedValue({ states: statesFn });

      await client.updateIssueState("issue-1", "Done");
      await client.updateIssueState("issue-2", "Done");

      expect(sdk.team).toHaveBeenCalledTimes(1);
      expect(statesFn).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenCalledTimes(2);
    });

    it("treats a states connection with no nodes as having no matching state", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));
      sdk.team.mockResolvedValue({ states: () => Promise.resolve({ nodes: undefined }) });

      await client.updateIssueState("issue-1", "Done");

      expect(logger.warn).toHaveBeenCalled();
      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });
  });

  describe("addLabel", () => {
    it("creates a new label when none exists and adds it to the issue", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", labelIds: ["existing"] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve({ id: "new-label-id" }) });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent", teamId: "team-1" });
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", {
        labelIds: ["existing", "new-label-id"],
      });
      expect(logger.info).toHaveBeenCalled();
    });

    it("reuses an existing label found via issueLabels instead of creating one", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-existing", name: "urgent" }] });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).not.toHaveBeenCalled();
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-existing"] });
    });

    it("does not call updateIssue when the label is already present on the issue", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", labelIds: ["label-existing"] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-existing", name: "urgent" }] });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("omits teamId when the issue has no team", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ id: "issue-1", labelIds: [], team: Promise.resolve(null) }),
      );
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve({ id: "new-label-id" }) });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent" });
    });

    it("throws when label creation does not return an issueLabel", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve(undefined) });

      await expect(client.addLabel("issue-1", "urgent")).rejects.toThrow(
        "Failed to create label: urgent",
      );
    });

    it("caches a resolved label id so a second addLabel call skips the lookup", async () => {
      sdk.issue
        .mockResolvedValueOnce(makeFakeIssue({ id: "issue-1", labelIds: [] }))
        .mockResolvedValueOnce(makeFakeIssue({ id: "issue-2", labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-existing", name: "urgent" }] });

      await client.addLabel("issue-1", "urgent");
      await client.addLabel("issue-2", "urgent");

      expect(sdk.issueLabels).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenNthCalledWith(2, "issue-2", { labelIds: ["label-existing"] });
    });
  });

  describe("removeLabel", () => {
    it("removes a label found via the issue's labels connection", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          labelIds: ["label-bug", "label-other"],
          labels: () => Promise.resolve({ nodes: [{ id: "label-bug", name: "bug" }] }),
        }),
      );

      await client.removeLabel("issue-1", "bug");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-other"] });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("is a no-op when the label is not found on the issue", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          labelIds: ["label-other"],
          labels: () => Promise.resolve({ nodes: [] }),
        }),
      );

      await client.removeLabel("issue-1", "nonexistent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("uses the cached label id on a subsequent removal without re-querying labels", async () => {
      const labelsFn = vi.fn().mockResolvedValue({ nodes: [{ id: "label-bug", name: "bug" }] });
      sdk.issue
        .mockResolvedValueOnce(
          makeFakeIssue({ id: "issue-1", labelIds: ["label-bug"], labels: labelsFn }),
        )
        .mockResolvedValueOnce(
          makeFakeIssue({ id: "issue-2", labelIds: ["label-bug"], labels: labelsFn }),
        );

      await client.removeLabel("issue-1", "bug");
      await client.removeLabel("issue-2", "bug");

      expect(labelsFn).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenNthCalledWith(2, "issue-2", { labelIds: [] });
    });
  });

  describe("listLabels", () => {
    it("returns label names and populates the label cache", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          labels: () =>
            Promise.resolve({
              nodes: [
                { id: "l1", name: "bug" },
                { id: "l2", name: "urgent" },
              ],
            }),
        }),
      );

      const labels = await client.listLabels("issue-1");

      expect(labels).toEqual(["bug", "urgent"]);
    });

    it("returns an empty array when there are no label nodes", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ id: "issue-1", labels: () => Promise.resolve(undefined) }),
      );

      const labels = await client.listLabels("issue-1");

      expect(labels).toEqual([]);
    });

    it("populates the label cache so a later removeLabel call skips the labels query", async () => {
      const labelsFn = vi.fn().mockResolvedValue({ nodes: [{ id: "label-bug", name: "bug" }] });
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ id: "issue-1", labelIds: ["label-bug"], labels: labelsFn }),
      );

      await client.listLabels("issue-1");
      await client.removeLabel("issue-1", "bug");

      expect(labelsFn).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: [] });
    });
  });
});
