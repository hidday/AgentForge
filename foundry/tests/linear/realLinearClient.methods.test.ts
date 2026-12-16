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
  labels: () => Promise<{ nodes: Array<{ id: string; name: string }> }>;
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
    project: Promise.resolve({ name: "Core" }),
    cycle: Promise.resolve({ name: "Cycle 1" }),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [] }),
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

interface FakeSdk {
  issue: ReturnType<typeof vi.fn>;
  issues: ReturnType<typeof vi.fn>;
  createComment: ReturnType<typeof vi.fn>;
  updateIssue: ReturnType<typeof vi.fn>;
  team: ReturnType<typeof vi.fn>;
  issueLabels: ReturnType<typeof vi.fn>;
  createIssueLabel: ReturnType<typeof vi.fn>;
}

function makeFakeSdk(): FakeSdk {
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

describe("RealLinearClient", () => {
  let client: RealLinearClient;
  let sdk: FakeSdk;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    logger = makeLogger();
    client = new RealLinearClient("test-key", logger as never);
    sdk = makeFakeSdk();
    (client as unknown as { sdk: FakeSdk }).sdk = sdk;
  });

  describe("getIssue", () => {
    it("maps an SDK issue into a LinearIssue, resolving state/project/cycle/team names", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
        }),
      );

      const result = await client.getIssue("issue-1");

      expect(result).toEqual({
        id: "issue-1",
        identifier: "PRY-1",
        title: "Issue title",
        description: "Issue description",
        branchName: "ai/issue-1",
        state: "Todo",
        labels: ["bug"],
        priority: 0,
        url: "https://linear.app/team/issue/PRY-1",
        project: "Core",
        team: "PRY",
        cycle: "Cycle 1",
      });
    });

    it("defaults labels to an empty array when the labels connection is nullish", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          labels: () => Promise.resolve(null as unknown as { nodes: never[] }),
        }),
      );

      const result = await client.getIssue("issue-1");

      expect(result.labels).toEqual([]);
    });

    it("defaults description to empty string and state to Unknown, and omits missing project/cycle/team", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-2",
          description: null,
          state: Promise.resolve(null),
          project: Promise.resolve(null),
          cycle: Promise.resolve(null),
          team: Promise.resolve(null),
        }),
      );

      const result = await client.getIssue("issue-2");

      expect(result.description).toBe("");
      expect(result.state).toBe("Unknown");
      expect(result.project).toBeUndefined();
      expect(result.cycle).toBeUndefined();
      expect(result.team).toBeUndefined();
    });
  });

  describe("searchIssues", () => {
    it("builds a GraphQL filter from state only and maps results", async () => {
      sdk.issues.mockResolvedValue({
        nodes: [
          makeFakeIssue({
            id: "issue-1",
            labels: () => Promise.resolve({ nodes: [{ id: "l1", name: "bug" }] }),
          }),
        ],
      });

      const results = await client.searchIssues({ state: "Todo" });

      expect(sdk.issues).toHaveBeenCalledWith({ filter: { state: { name: { eq: "Todo" } } } });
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
          project: "Core",
          team: "PRY",
          cycle: "Cycle 1",
        },
      ]);
      expect(logger.info).toHaveBeenCalled();
    });

    it("adds project, assignee, and team clauses to the filter when provided", async () => {
      sdk.issues.mockResolvedValue({ nodes: [] });

      await client.searchIssues({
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
    });

    it("returns an empty array when the SDK returns no nodes", async () => {
      sdk.issues.mockResolvedValue({ nodes: [] });

      const results = await client.searchIssues({ state: "Todo" });

      expect(results).toEqual([]);
    });

    it("returns an empty array when the SDK connection itself is nullish", async () => {
      sdk.issues.mockResolvedValue(null);

      const results = await client.searchIssues({ state: "Todo" });

      expect(results).toEqual([]);
    });

    it("defaults labels/description/project/team/cycle for a result issue with nullish fields", async () => {
      sdk.issues.mockResolvedValue({
        nodes: [
          makeFakeIssue({
            id: "issue-nullish",
            description: null,
            labels: () => Promise.resolve(null as unknown as { nodes: never[] }),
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

  describe("postComment", () => {
    it("posts a comment via the SDK and logs debug", async () => {
      sdk.createComment.mockResolvedValue({});

      await client.postComment("issue-1", "hello");

      expect(sdk.createComment).toHaveBeenCalledWith({ issueId: "issue-1", body: "hello" });
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe("updateIssueState", () => {
    it("warns and skips when the issue has no team", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", team: Promise.resolve(null) }));

      await client.updateIssueState("issue-1", "Done");

      expect(logger.warn).toHaveBeenCalledWith({ issueId: "issue-1" }, "Cannot update state: issue has no team");
      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("warns and skips when the named state cannot be resolved for the team", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));
      sdk.team.mockResolvedValue({
        states: () => Promise.resolve({ nodes: [{ id: "s1", name: "Todo" }] }),
      });

      await client.updateIssueState("issue-1", "Nonexistent");

      expect(logger.warn).toHaveBeenCalledWith(
        { issueId: "issue-1", stateName: "Nonexistent", teamId: "team-1" },
        "Could not find workflow state by name",
      );
      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("resolves the state id and updates the issue", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));
      sdk.team.mockResolvedValue({
        states: () => Promise.resolve({ nodes: [{ id: "s2", name: "In Progress" }] }),
      });
      sdk.updateIssue.mockResolvedValue({});

      await client.updateIssueState("issue-1", "In Progress");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { stateId: "s2" });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("builds an empty state map (and thus warns) when the team's states connection is nullish", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));
      sdk.team.mockResolvedValue({ states: () => Promise.resolve(null) });

      await client.updateIssueState("issue-1", "Done");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        { issueId: "issue-1", stateName: "Done", teamId: "team-1" },
        "Could not find workflow state by name",
      );
    });

    it("caches the team's state map across calls (sdk.team called only once)", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));
      sdk.team.mockResolvedValue({
        states: () => Promise.resolve({ nodes: [{ id: "s2", name: "In Progress" }] }),
      });
      sdk.updateIssue.mockResolvedValue({});

      await client.updateIssueState("issue-1", "In Progress");
      await client.updateIssueState("issue-1", "In Progress");

      expect(sdk.team).toHaveBeenCalledTimes(1);
    });
  });

  describe("addLabel", () => {
    it("creates a brand-new label (not found via search) and adds it to the issue", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve({ id: "new-label-id" }) });
      sdk.updateIssue.mockResolvedValue({});

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent", teamId: "team-1" });
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["new-label-id"] });
      expect(logger.info).toHaveBeenCalled();
    });

    it("reuses an existing label found via search instead of creating one", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "existing-id", name: "urgent" }] });
      sdk.updateIssue.mockResolvedValue({});

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).not.toHaveBeenCalled();
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["existing-id"] });
    });

    it("does not call updateIssue when the label is already present on the issue", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", labelIds: ["existing-id"] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "existing-id", name: "urgent" }] });

      await client.addLabel("issue-1", "urgent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
    });

    it("throws when label creation succeeds but returns no issueLabel payload", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve(null) });

      await expect(client.addLabel("issue-1", "urgent")).rejects.toThrow(
        "Failed to create label: urgent",
      );
    });

    it("creates a label without a teamId when the issue has no team", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", team: Promise.resolve(null) }));
      sdk.issueLabels.mockResolvedValue({ nodes: [] });
      sdk.createIssueLabel.mockResolvedValue({ issueLabel: Promise.resolve({ id: "new-id" }) });
      sdk.updateIssue.mockResolvedValue({});

      await client.addLabel("issue-1", "urgent");

      expect(sdk.createIssueLabel).toHaveBeenCalledWith({ name: "urgent" });
    });

    it("caches a resolved label id across calls (sdk.issueLabels called only once)", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1", labelIds: [] }));
      sdk.issueLabels.mockResolvedValue({ nodes: [{ id: "existing-id", name: "urgent" }] });
      sdk.updateIssue.mockResolvedValue({});

      await client.addLabel("issue-1", "urgent");
      await client.addLabel("issue-1", "urgent");

      expect(sdk.issueLabels).toHaveBeenCalledTimes(1);
    });
  });

  describe("removeLabel", () => {
    it("removes a label by looking it up on the issue when not cached", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          labelIds: ["label-a", "label-b"],
          labels: () =>
            Promise.resolve({
              nodes: [
                { id: "label-a", name: "urgent" },
                { id: "label-b", name: "other" },
              ],
            }),
        }),
      );
      sdk.updateIssue.mockResolvedValue({});

      await client.removeLabel("issue-1", "urgent");

      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: ["label-b"] });
      expect(logger.debug).toHaveBeenCalled();
    });

    it("is a no-op (no updateIssue call, no debug log) when the label is not found on the issue", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          labelIds: ["label-b"],
          labels: () => Promise.resolve({ nodes: [{ id: "label-b", name: "other" }] }),
        }),
      );

      await client.removeLabel("issue-1", "urgent");

      expect(sdk.updateIssue).not.toHaveBeenCalled();
      expect(logger.debug).not.toHaveBeenCalled();
    });

    it("uses the cached label id on a subsequent call without re-fetching labels()", async () => {
      const labelsFn = vi.fn(() =>
        Promise.resolve({
          nodes: [
            { id: "label-a", name: "urgent" },
            { id: "label-b", name: "other" },
          ],
        }),
      );
      sdk.issue.mockResolvedValue(
        makeFakeIssue({ id: "issue-1", labelIds: ["label-a", "label-b"], labels: labelsFn }),
      );
      sdk.updateIssue.mockResolvedValue({});

      await client.removeLabel("issue-1", "urgent");
      await client.removeLabel("issue-1", "urgent");

      expect(labelsFn).toHaveBeenCalledTimes(1);
      expect(sdk.updateIssue).toHaveBeenCalledTimes(2);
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
                { id: "label-a", name: "urgent" },
                { id: "label-b", name: "other" },
              ],
            }),
        }),
      );

      const names = await client.listLabels("issue-1");

      expect(names).toEqual(["urgent", "other"]);

      // Cache populated by listLabels: a subsequent removeLabel should not need issue.labels() again.
      sdk.updateIssue.mockResolvedValue({});
      await client.removeLabel("issue-1", "urgent");
      expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: [] });
    });

    it("returns an empty array when the issue has no labels", async () => {
      sdk.issue.mockResolvedValue(makeFakeIssue({ id: "issue-1" }));

      const names = await client.listLabels("issue-1");

      expect(names).toEqual([]);
    });

    it("returns an empty array when the labels connection itself is nullish", async () => {
      sdk.issue.mockResolvedValue(
        makeFakeIssue({
          id: "issue-1",
          labels: () => Promise.resolve(null as unknown as { nodes: never[] }),
        }),
      );

      const names = await client.listLabels("issue-1");

      expect(names).toEqual([]);
    });
  });
});
