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
    linearIssueId: "lin-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 0,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/work",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("getLabelForState", () => {
  it("maps every RunState to a distinct label and issueState", () => {
    for (const state of Object.values(RunState)) {
      const mapping = getLabelForState(state);
      expect(mapping.label).toMatch(/^ai:/);
      expect(mapping.issueState.length).toBeGreaterThan(0);
    }
  });

  it("maps Done to the Done issue state", () => {
    expect(getLabelForState(RunState.Done)).toEqual({ label: "ai:done", issueState: "Done" });
  });

  it("maps Failed to the Cancelled issue state", () => {
    expect(getLabelForState(RunState.Failed)).toEqual({ label: "ai:failed", issueState: "Cancelled" });
  });
});

describe("LinearSyncService.syncState", () => {
  it("adds the new state label and updates the issue state when no ai label is present", async () => {
    const linearClient = {
      listLabels: vi.fn().mockResolvedValue(["bug"]),
      removeLabel: vi.fn(),
      addLabel: vi.fn().mockResolvedValue(undefined),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new LinearSyncService(linearClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.Planning }));

    expect(linearClient.removeLabel).not.toHaveBeenCalled();
    expect(linearClient.addLabel).toHaveBeenCalledWith("lin-1", "ai:planning");
    expect(linearClient.updateIssueState).toHaveBeenCalledWith("lin-1", "In Progress");
  });

  it("removes stale ai: labels that no longer match the current state", async () => {
    const linearClient = {
      listLabels: vi.fn().mockResolvedValue(["ai:todo", "bug"]),
      removeLabel: vi.fn().mockResolvedValue(undefined),
      addLabel: vi.fn().mockResolvedValue(undefined),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new LinearSyncService(linearClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.Planning }));

    expect(linearClient.removeLabel).toHaveBeenCalledWith("lin-1", "ai:todo");
    expect(linearClient.addLabel).toHaveBeenCalledWith("lin-1", "ai:planning");
  });

  it("does not re-add the label when the current state's label is already present", async () => {
    const linearClient = {
      listLabels: vi.fn().mockResolvedValue(["ai:planning"]),
      removeLabel: vi.fn(),
      addLabel: vi.fn(),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new LinearSyncService(linearClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.Planning }));

    expect(linearClient.addLabel).not.toHaveBeenCalled();
    expect(linearClient.removeLabel).not.toHaveBeenCalled();
  });

  it("does not remove non-ai labels", async () => {
    const linearClient = {
      listLabels: vi.fn().mockResolvedValue(["bug", "urgent"]),
      removeLabel: vi.fn(),
      addLabel: vi.fn().mockResolvedValue(undefined),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new LinearSyncService(linearClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.Done }));

    expect(linearClient.removeLabel).not.toHaveBeenCalled();
  });

  it("logs the sync outcome including removed labels", async () => {
    const logger = makeLogger();
    const linearClient = {
      listLabels: vi.fn().mockResolvedValue(["ai:todo"]),
      removeLabel: vi.fn().mockResolvedValue(undefined),
      addLabel: vi.fn().mockResolvedValue(undefined),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new LinearSyncService(linearClient as never, logger as never);

    await svc.syncState(makeRun({ state: RunState.Done }));

    expect(logger.debug).toHaveBeenCalledWith(
      expect.objectContaining({
        issueId: "lin-1",
        state: RunState.Done,
        label: "ai:done",
        removedLabels: ["ai:todo"],
      }),
      "Synced Linear state",
    );
  });
});
