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
    labelIds: [],
    labels: () => Promise.resolve({ nodes: [] }),
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve(null),
    cycle: Promise.resolve(null),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    parent: Promise.resolve(null),
    inverseRelations: () => Promise.resolve({ nodes: [] }),
    ...overrides,
  };
}

function makeClient() {
  const logger = makeLogger();
  const client = new RealLinearClient("test-key", logger as never);
  const sdk = {
    issue: vi.fn(),
    issues: vi.fn(),
    createComment: vi.fn(),
    updateIssue: vi.fn(),
    team: vi.fn(),
    issueLabels: vi.fn(),
    createIssueLabel: vi.fn(),
  };
  (client as unknown as { sdk: typeof sdk }).sdk = sdk;
  return { client, sdk, logger };
}

describe("RealLinearClient", () => {
  let client: RealLinearClient;
  let sdk: ReturnType<typeof makeClient>["sdk"];
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    ({ client, sdk, logger } = makeClient());
  });

  describe("getRelatedContext related-issue field defaults", () => {
    it("defaults a related issue's state to 'Unknown' when the state resolves to null", async () => {
      const parent = makeFakeIssue({
        id: "parent-id",
        identifier: "PRY-100",
        state: Promise.resolve(null),
      });
      const focus = makeFakeIssue({
        id: "focus-id",
        parent: Promise.resolve(parent),
      });
      sdk.issue.mockResolvedValue(focus);

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.parent?.state).toBe("Unknown");
    });
  });

  describe("getRelatedContext blocker hydration failure", () => {
    it("logs a warning and omits a blocker whose issue promise rejects", async () => {
      const goodBlocker = makeFakeIssue({ id: "blocker-good", identifier: "PRY-2" });
      const focus = makeFakeIssue({
        id: "focus-id",
        parent: Promise.resolve(null),
        inverseRelations: () =>
          Promise.resolve({
            nodes: [
              {
                id: "rel-bad",
                type: "blocks",
                issue: Promise.reject(new Error("hydration failed")),
              },
              { id: "rel-good", type: "blocks", issue: Promise.resolve(goodBlocker) },
            ],
          }),
      });
      sdk.issue.mockResolvedValue(focus);

      const ctx = await client.getRelatedContext("focus-id");

      expect(ctx.blockers).toHaveLength(1);
      expect(ctx.blockers[0].id).toBe("blocker-good");
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ relationId: "rel-bad", focusIssueId: "focus-id" }),
        "Failed to hydrate blocker issue from relation",
      );
    });
  });

  describe("getIssue", () => {
    it("maps an SDK issue into a LinearIssue, resolving nested promises", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
          project: Promise.resolve({ name: "web" }),
          cycle: Promise.resolve({ name: "Cycle 3" }),
        }),
      );

      const issue = await client.getIssue("issue-1");

      expect(issue).toEqual({
        id: "issue-1",
        identifier: "PRY-1",
        title: "Issue title",
        description: "Issue description",
        branchName: "ai/issue-1",
        state: "Todo",
        labels: ["bug"],
        priority: 0,
        url: "https://linear.app/team/issue/PRY-1",
        project: "web",
        team: "PRY",
        cycle: "Cycle 3",
      });
    });

    it("defaults description to empty string and state to 'Unknown' when absent", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ description: null, state: Promise.resolve(null) }),
      );

      const issue = await client.getIssue("issue-1");
      expect(issue.description).toBe("");
      expect(issue.state).toBe("Unknown");
    });
  });

  describe("searchIssues", () => {
    it("builds a filter from state only and maps results", async () => {
      sdk.issues.mockResolvedValue({
        nodes: [
          makeFakeIssue({
            id: "a",
            project: Promise.resolve({ name: "web" }),
            team: Promise.resolve({ key: "PRY" }),
          }),
        ],
      });

      const results = await client.searchIssues({ state: "Todo" });

      expect(sdk.issues).toHaveBeenCalledWith({
        filter: { state: { name: { eq: "Todo" } } },
      });
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ id: "a", state: "Todo", project: "web", team: "PRY" });
    });

    it("adds projectName, assigneeMe and team clauses to the filter when provided", async () => {
      sdk.issues.mockResolvedValue({ nodes: [] });

      await client.searchIssues({
        state: "Todo",
        projectName: "web",
        assigneeMe: true,
        team: "PRY",
      });

      expect(sdk.issues).toHaveBeenCalledWith({
        filter: {
          state: { name: { eq: "Todo" } },
          project: { name: { eq: "web" } },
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

    it("defaults project, team and cycle to undefined when the issue has none, and labels to []", async () => {
      sdk.issues.mockResolvedValue({
        nodes: [
          makeFakeIssue({
            id: "a",
            labels: () => Promise.resolve({ nodes: undefined }),
            project: Promise.resolve(null),
            team: Promise.resolve(null),
            cycle: Promise.resolve(null),
          }),
        ],
      });

      const results = await client.searchIssues({ state: "Todo" });

      expect(results[0]).toMatchObject({
        labels: [],
        project: undefined,
        team: undefined,
        cycle: undefined,
      });
    });
  });

  it("postComment creates a comment via the SDK", async () => {
    sdk.createComment.mockResolvedValue({});
    await client.postComment("issue-1", "hello");
    expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello" });
    expect(logger.debug).toHaveBeenCalled();
  });

  describe("updateIssueState", () => {
    it("warns and does nothing when the issue has no team", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ team: Promise.resolve(null) }));

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith({ issueId: "issue-1" }, expect.any(String));
    });

    it("warns and does nothing when the state name cannot be resolved", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue());
      sdk.team.mockResolvedValue({ states: () => Promise.resolve({ nodes: [] }) });

      await client.updateIssueState("issue-1", "NoSuchState");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });

    it("resolves the state id and updates the issue", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue());
      sdk.team.mockResolvedValue({
        states: () =>
          Promise.resolve({ nodes: [{ id: "state-done", name: "Done" }] }),
      });
      sdk.updateIssue.mockResolvedValue({});

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "state-done" });
    });

    it("caches resolved team states across calls (team fetched once)", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue());
      sdk.team.mockResolvedValue({
        states: () =>
          Promise.resolve({ nodes: [{ id: "state-done", name: "Done" }] }),
      });
      sdk.updateIssue.mockResolvedValue({});

      await client.updateIssueState("issue-1", "Done");
      await client.updateIssueState("issue-1", "Done");

      expect(sdk.team).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenCalledTimes(2);
    });
  });

  describe("addLabel", () => {
    it("creates/resolves the label and appends it when not already present", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ labelIds: ["existing-id"] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({
        issueLabel: Promise.resolve({ id: "new-label-id" }),
      });
      sdk.updateIssue.mockResolvedValue({});

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent", teamId: "team-1" });
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", {
        labelIds: ["existing-id", "new-label-id"],
      });
    });

    it("reuses an existing label found via issueLabels instead of creating one", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-x" }] });
      sdk.updateIssue.mockResolvedValue({});

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).not.toHaveBeenCalled();
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-x"] });
    });

    it("does not add a duplicate label id when already present", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ labelIds: ["label-x"] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-x" }] });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("throws if label creation returns no issueLabel", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve(null) });

      await expect(client.addLabel("issue-1", "urgent")).rejects.toThrow(
        "Failed to create label: urgent",
      );
    });

    it("caches a resolved label id so a second addLabel call skips issueLabels lookup", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "label-x" }] });
      sdk.updateIssue.mockResolvedValue({});

      await client.addLabel("issue-1", "urgent");
      await client.addLabel("issue-1", "urgent");

      expect(sdk.issueLabels).toHaveBeenCalledTimes(1);
    });
  });

  describe("removeLabel", () => {
    it("looks up the label by name when not cached and removes it", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          labelIds: ["label-x", "label-y"],
          labels: () => Promise.resolve({ nodes: [{ id: "label-x", name: "urgent" }] }),
        }),
      );
      sdk.updateIssue.mockResolvedValue({});

      await client.removeLabel("issue-1", "urgent");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-y"] });
    });

    it("is a no-op when the label name has no match", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ labels: () => Promise.resolve({ nodes: [] }) }),
      );

      await client.removeLabel("issue-1", "missing");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("uses the label cache on a subsequent call instead of re-fetching labels", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          labelIds: ["label-x"],
          labels: () => Promise.resolve({ nodes: [{ id: "label-x", name: "urgent" }] }),
        }),
      );
      sdk.updateIssue.mockResolvedValue({});

      await client.removeLabel("issue-1", "urgent");

      sdk.issue.mockResolvedValue(makeFakeIssue({ labelIds: ["label-x"] }));
      await client.removeLabel("issue-1", "urgent");

      expect(sdk.updateIssue).toHaveBeenCalledTimes(2);
      expect(sdk.updateIssue).toHaveBeenLastCalledWith("issue-1", { labelIds: [] });
    });
  });

  describe("listLabels", () => {
    it("returns label names and populates the label cache", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          labels: () =>
            Promise.resolve({
              nodes: [
                { id: "l1", name: "bug" },
                { id: "l2", name: "urgent" },
              ],
            }),
        }),
      );

      const names = await client.listLabels("issue-1");
      expect(names).toEqual(["bug", "urgent"]);

      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          labelIds: ["l2"],
          labels: () => Promise.resolve({ nodes: [{ id: "l2", name: "urgent" }] }),
        }),
      );
      sdk.updateIssue.mockResolvedValue({});
      await client.removeLabel("issue-1", "urgent");
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: [] });
    });

    it("returns an empty array when there are no labels", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue());
      expect(await client.listLabels("issue-1")).toEqual([]);
    });

    it("returns an empty array when the labels connection has no nodes field", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ labels: () => Promise.resolve({ nodes: undefined }) }),
      );
      expect(await client.listLabels("issue-1")).toEqual([]);
    });
  });

  describe("resolveStateId via updateIssueState", () => {
    it("handles a states connection with no nodes field", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue());
      sdk.team.mockResolvedValue({ states: () => Promise.resolve({ nodes: undefined }) });

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe("resolveOrCreateLabel via addLabel without a team", () => {
    it("creates the label without a teamId when the issue has no team", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ labelIds: [], team: Promise.resolve(null) }));
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({
        issueLabel: Promise.resolve({ id: "new-label-id" }),
      });
      sdk.updateIssue.mockResolvedValue({});

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent" });
    });
  });
});
