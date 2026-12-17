import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearSyncService, getLabelForState } from "../../src/sync/linearSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "acme/widgets",
    branchName: "ai/run-1",
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/repo",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeLinearClient() {
  return {
    getIssue: vi.fn(),
    getRelatedContext: vi.fn(),
    searchIssues: vi.fn(),
    postComment: vi.fn(),
    updateIssueState: vi.fn().mockResolvedValue(undefined),
    addLabel: vi.fn().mockResolvedValue(undefined),
    removeLabel: vi.fn().mockResolvedValue(undefined),
    listLabels: vi.fn(),
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("getLabelForState", () => {
  it("maps every RunState to a distinct, well-formed label/issueState pair", () => {
    const expected: Record<RunState, { label: string; issueState: string }> = {
      [RunState.Todo]: { label: "ai:todo", issueState: "Todo" },
      [RunState.Planning]: { label: "ai:planning", issueState: "In Progress" },
      [RunState.PlanReview]: { label: "ai:plan-review", issueState: "In Progress" },
      [RunState.PlanRevision]: { label: "ai:plan-revision", issueState: "In Progress" },
      [RunState.AwaitingPlanApproval]: {
        label: "ai:awaiting-approval",
        issueState: "In Progress",
      },
      [RunState.Implementing]: { label: "ai:implementing", issueState: "In Progress" },
      [RunState.AIReview]: { label: "ai:code-review", issueState: "In Progress" },
      [RunState.AddressingReview]: { label: "ai:remediation", issueState: "In Progress" },
      [RunState.ReadyForHumanReview]: { label: "ai:ready-for-review", issueState: "In Review" },
      [RunState.Done]: { label: "ai:done", issueState: "Done" },
      [RunState.AIBlocked]: { label: "ai:blocked", issueState: "In Progress" },
      [RunState.HumanClarificationNeeded]: {
        label: "ai:needs-clarification",
        issueState: "In Progress",
      },
      [RunState.Failed]: { label: "ai:failed", issueState: "Cancelled" },
    };

    for (const state of Object.values(RunState)) {
      expect(getLabelForState(state)).toEqual(expected[state]);
    }
  });
});

describe("LinearSyncService.syncState", () => {
  let linearClient: ReturnType<typeof makeLinearClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: LinearSyncService;

  beforeEach(() => {
    linearClient = makeLinearClient();
    logger = makeLogger();
    service = new LinearSyncService(linearClient as never, logger as never);
  });

  it("adds the state's label and updates the issue state when the label is missing", async () => {
    linearClient.listLabels.mockResolvedValue([]);
    const run = makeRun({ linearIssueId: "LIN-1", state: RunState.Implementing });

    await service.syncState(run);

    expect(linearClient.addLabel).toHaveBeenCalledWith("LIN-1", "ai:implementing");
    expect(linearClient.updateIssueState).toHaveBeenCalledWith("LIN-1", "In Progress");
    expect(linearClient.removeLabel).not.toHaveBeenCalled();
  });

  it("does not re-add the label when it is already present (boundary)", async () => {
    linearClient.listLabels.mockResolvedValue(["ai:implementing"]);
    const run = makeRun({ state: RunState.Implementing });

    await service.syncState(run);

    expect(linearClient.addLabel).not.toHaveBeenCalled();
  });

  it("removes stale ai: labels that don't match the current state's label", async () => {
    linearClient.listLabels.mockResolvedValue(["ai:planning", "ai:code-review", "bug"]);
    const run = makeRun({ linearIssueId: "LIN-1", state: RunState.Implementing });

    await service.syncState(run);

    expect(linearClient.removeLabel).toHaveBeenCalledWith("LIN-1", "ai:planning");
    expect(linearClient.removeLabel).toHaveBeenCalledWith("LIN-1", "ai:code-review");
    expect(linearClient.removeLabel).toHaveBeenCalledTimes(2);
    expect(linearClient.addLabel).toHaveBeenCalledWith("LIN-1", "ai:implementing");
  });

  it("never removes non-'ai:' labels", async () => {
    linearClient.listLabels.mockResolvedValue(["bug", "urgent"]);
    const run = makeRun({ state: RunState.Todo });

    await service.syncState(run);

    expect(linearClient.removeLabel).not.toHaveBeenCalled();
  });

  it("does nothing with removeLabel (boundary) when there are no labels at all", async () => {
    linearClient.listLabels.mockResolvedValue([]);
    const run = makeRun({ state: RunState.Done });

    await service.syncState(run);

    expect(linearClient.removeLabel).not.toHaveBeenCalled();
    expect(linearClient.addLabel).toHaveBeenCalledWith(run.linearIssueId, "ai:done");
    expect(linearClient.updateIssueState).toHaveBeenCalledWith(run.linearIssueId, "Done");
  });
});
