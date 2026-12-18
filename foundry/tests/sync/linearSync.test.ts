import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearSyncService, getLabelForState } from "../../src/sync/linearSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { LinearClient } from "../../src/linear/linearClient.js";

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
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/run-1",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeLogger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as import("../../src/utils/logger.js").Logger;
}

describe("getLabelForState", () => {
  it("maps every RunState to a label and an issueState", () => {
    for (const state of Object.values(RunState)) {
      const mapping = getLabelForState(state);
      expect(mapping.label.startsWith("ai:")).toBe(true);
      expect(mapping.issueState.length).toBeGreaterThan(0);
    }
  });

  it("maps Done to the Done issue state and Failed to Cancelled", () => {
    expect(getLabelForState(RunState.Done)).toEqual({ label: "ai:done", issueState: "Done" });
    expect(getLabelForState(RunState.Failed)).toEqual({ label: "ai:failed", issueState: "Cancelled" });
  });
});

describe("LinearSyncService", () => {
  let linearClient: {
    listLabels: ReturnType<typeof vi.fn>;
    removeLabel: ReturnType<typeof vi.fn>;
    addLabel: ReturnType<typeof vi.fn>;
    updateIssueState: ReturnType<typeof vi.fn>;
  };
  let service: LinearSyncService;

  beforeEach(() => {
    linearClient = {
      listLabels: vi.fn(),
      removeLabel: vi.fn().mockResolvedValue(undefined),
      addLabel: vi.fn().mockResolvedValue(undefined),
      updateIssueState: vi.fn().mockResolvedValue(undefined),
    };
    service = new LinearSyncService(linearClient as unknown as LinearClient, makeLogger());
  });

  it("adds the target label and updates issue state when the label is missing", async () => {
    linearClient.listLabels.mockResolvedValue([]);
    await service.syncState(makeRun({ state: RunState.Implementing }));
    expect(linearClient.addLabel).toHaveBeenCalledWith("issue-1", "ai:implementing");
    expect(linearClient.updateIssueState).toHaveBeenCalledWith("issue-1", "In Progress");
    expect(linearClient.removeLabel).not.toHaveBeenCalled();
  });

  it("does not re-add the label when it is already present", async () => {
    linearClient.listLabels.mockResolvedValue(["ai:implementing"]);
    await service.syncState(makeRun({ state: RunState.Implementing }));
    expect(linearClient.addLabel).not.toHaveBeenCalled();
    expect(linearClient.updateIssueState).toHaveBeenCalledWith("issue-1", "In Progress");
  });

  it("removes stale ai: labels that no longer match the current state", async () => {
    linearClient.listLabels.mockResolvedValue(["ai:planning", "ai:code-review", "priority:high"]);
    await service.syncState(makeRun({ state: RunState.Implementing }));
    expect(linearClient.removeLabel).toHaveBeenCalledWith("issue-1", "ai:planning");
    expect(linearClient.removeLabel).toHaveBeenCalledWith("issue-1", "ai:code-review");
    expect(linearClient.removeLabel).not.toHaveBeenCalledWith("issue-1", "priority:high");
    expect(linearClient.addLabel).toHaveBeenCalledWith("issue-1", "ai:implementing");
  });

  it("leaves non-ai labels untouched", async () => {
    linearClient.listLabels.mockResolvedValue(["priority:high", "team:infra"]);
    await service.syncState(makeRun({ state: RunState.Done }));
    expect(linearClient.removeLabel).not.toHaveBeenCalled();
    expect(linearClient.addLabel).toHaveBeenCalledWith("issue-1", "ai:done");
    expect(linearClient.updateIssueState).toHaveBeenCalledWith("issue-1", "Done");
  });
});
