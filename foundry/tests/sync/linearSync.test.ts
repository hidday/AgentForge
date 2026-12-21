import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearSyncService, getLabelForState } from "../../src/sync/linearSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueTitle: "Title",
    linearIssueDescription: "Description",
    linearIssueUrl: "https://linear.app/team/issue/LIN-1",
    repo: "acme/widgets",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/widgets",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Run;
}

function makeClient() {
  return {
    getIssue: vi.fn(),
    getRelatedContext: vi.fn(),
    searchIssues: vi.fn(),
    postComment: vi.fn(),
    updateIssueState: vi.fn().mockResolvedValue(undefined),
    addLabel: vi.fn().mockResolvedValue(undefined),
    removeLabel: vi.fn().mockResolvedValue(undefined),
    listLabels: vi.fn().mockResolvedValue([]),
  };
}

function makeLogger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe("getLabelForState", () => {
  it("maps every RunState to a unique ai: label and issue state", () => {
    const seen = new Set<string>();
    for (const state of Object.values(RunState)) {
      const mapping = getLabelForState(state);
      expect(mapping.label.startsWith("ai:")).toBe(true);
      expect(mapping.issueState.length).toBeGreaterThan(0);
      expect(seen.has(mapping.label)).toBe(false);
      seen.add(mapping.label);
    }
  });

  it("maps ReadyForHumanReview to the In Review issue state", () => {
    expect(getLabelForState(RunState.ReadyForHumanReview)).toEqual({
      label: "ai:ready-for-review",
      issueState: "In Review",
    });
  });

  it("maps Done to the Done issue state", () => {
    expect(getLabelForState(RunState.Done)).toEqual({ label: "ai:done", issueState: "Done" });
  });

  it("maps Failed to the Cancelled issue state", () => {
    expect(getLabelForState(RunState.Failed)).toEqual({
      label: "ai:failed",
      issueState: "Cancelled",
    });
  });
});

describe("LinearSyncService.syncState", () => {
  let client: ReturnType<typeof makeClient>;
  let service: LinearSyncService;

  beforeEach(() => {
    client = makeClient();
    service = new LinearSyncService(client as never, makeLogger() as never);
  });

  it("adds the target label when it is not already present", async () => {
    client.listLabels.mockResolvedValue([]);
    await service.syncState(makeRun({ state: RunState.Planning }));
    expect(client.addLabel).toHaveBeenCalledWith("issue-1", "ai:planning");
  });

  it("does not re-add the target label when it is already present", async () => {
    client.listLabels.mockResolvedValue(["ai:planning"]);
    await service.syncState(makeRun({ state: RunState.Planning }));
    expect(client.addLabel).not.toHaveBeenCalled();
  });

  it("removes stale ai: labels that do not match the current state", async () => {
    client.listLabels.mockResolvedValue(["ai:todo", "ai:planning", "some-other-label"]);
    await service.syncState(makeRun({ state: RunState.Planning }));
    expect(client.removeLabel).toHaveBeenCalledTimes(1);
    expect(client.removeLabel).toHaveBeenCalledWith("issue-1", "ai:todo");
  });

  it("never removes non ai: prefixed labels", async () => {
    client.listLabels.mockResolvedValue(["priority:high", "ai:planning"]);
    await service.syncState(makeRun({ state: RunState.Planning }));
    expect(client.removeLabel).not.toHaveBeenCalled();
  });

  it("always updates the Linear issue state to match the run state mapping", async () => {
    client.listLabels.mockResolvedValue([]);
    await service.syncState(makeRun({ state: RunState.AIReview }));
    expect(client.updateIssueState).toHaveBeenCalledWith("issue-1", "In Progress");
  });
});
