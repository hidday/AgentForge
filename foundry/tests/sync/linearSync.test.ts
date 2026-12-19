import { describe, it, expect, vi } from "vitest";
import { LinearSyncService, getLabelForState } from "../../src/sync/linearSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: null,
    prNumber: null,
    state: RunState.Planning,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("getLabelForState", () => {
  it("maps every RunState to a label and issueState pair", () => {
    expect(getLabelForState(RunState.Todo)).toEqual({ label: "ai:todo", issueState: "Todo" });
    expect(getLabelForState(RunState.ReadyForHumanReview)).toEqual({
      label: "ai:ready-for-review",
      issueState: "In Review",
    });
    expect(getLabelForState(RunState.Done)).toEqual({ label: "ai:done", issueState: "Done" });
    expect(getLabelForState(RunState.Failed)).toEqual({ label: "ai:failed", issueState: "Cancelled" });
  });
});

describe("LinearSyncService.syncState", () => {
  it("removes stale ai: labels, adds the new label, and updates the issue state", async () => {
    const linearClient = {
      listLabels: vi.fn().mockResolvedValue(["ai:todo", "other-label"]),
      removeLabel: vi.fn().mockResolvedValue(undefined),
      addLabel: vi.fn().mockResolvedValue(undefined),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    const logger = makeLogger();
    const service = new LinearSyncService(linearClient as never, logger as never);
    const run = makeRun({ state: RunState.Planning });

    await service.syncState(run);

    expect(linearClient.removeLabel).toHaveBeenCalledWith("issue-1", "ai:todo");
    expect(linearClient.removeLabel).toHaveBeenCalledTimes(1);
    expect(linearClient.addLabel).toHaveBeenCalledWith("issue-1", "ai:planning");
    expect(linearClient.updateIssueState).toHaveBeenCalledWith("issue-1", "In Progress");
  });

  it("does not add the label again when it is already present", async () => {
    const linearClient = {
      listLabels: vi.fn().mockResolvedValue(["ai:planning"]),
      removeLabel: vi.fn(),
      addLabel: vi.fn(),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    const service = new LinearSyncService(linearClient as never, makeLogger() as never);
    const run = makeRun({ state: RunState.Planning });

    await service.syncState(run);

    expect(linearClient.removeLabel).not.toHaveBeenCalled();
    expect(linearClient.addLabel).not.toHaveBeenCalled();
    expect(linearClient.updateIssueState).toHaveBeenCalledWith("issue-1", "In Progress");
  });

  it("does not remove non-ai labels and does not remove the current ai label", async () => {
    const linearClient = {
      listLabels: vi.fn().mockResolvedValue(["other-label", "ai:planning"]),
      removeLabel: vi.fn(),
      addLabel: vi.fn(),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    const service = new LinearSyncService(linearClient as never, makeLogger() as never);

    await service.syncState(makeRun({ state: RunState.Planning }));

    expect(linearClient.removeLabel).not.toHaveBeenCalled();
  });
});
