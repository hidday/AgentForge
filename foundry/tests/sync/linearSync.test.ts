import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearSyncService, getLabelForState } from "../../src/sync/linearSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";

function makeLinearClient() {
  return {
    listLabels: vi.fn().mockResolvedValue([]),
    removeLabel: vi.fn().mockResolvedValue(undefined),
    addLabel: vi.fn().mockResolvedValue(undefined),
    updateIssueState: vi.fn().mockResolvedValue(undefined),
  };
}
function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}
function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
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
    workingDirectory: "/tmp/x",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("getLabelForState", () => {
  it("maps every run state to its ai: label and Linear issue state", () => {
    expect(getLabelForState(RunState.Todo)).toEqual({ label: "ai:todo", issueState: "Todo" });
    expect(getLabelForState(RunState.Implementing)).toEqual({
      label: "ai:implementing",
      issueState: "In Progress",
    });
    expect(getLabelForState(RunState.ReadyForHumanReview)).toEqual({
      label: "ai:ready-for-review",
      issueState: "In Review",
    });
    expect(getLabelForState(RunState.Done)).toEqual({ label: "ai:done", issueState: "Done" });
    expect(getLabelForState(RunState.Failed)).toEqual({ label: "ai:failed", issueState: "Cancelled" });
  });
});

describe("LinearSyncService.syncState", () => {
  let client: ReturnType<typeof makeLinearClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: LinearSyncService;

  beforeEach(() => {
    client = makeLinearClient();
    logger = makeLogger();
    service = new LinearSyncService(client as never, logger as never);
  });

  it("removes stale ai: labels that no longer match the target state", async () => {
    client.listLabels.mockResolvedValue(["ai:planning", "bug", "ai:implementing"]);

    await service.syncState(makeRun({ state: RunState.Implementing }));

    expect(client.removeLabel).toHaveBeenCalledTimes(1);
    expect(client.removeLabel).toHaveBeenCalledWith("LIN-1", "ai:planning");
    expect(client.removeLabel).not.toHaveBeenCalledWith("LIN-1", "bug");
  });

  it("does not re-add the target label when it is already present", async () => {
    client.listLabels.mockResolvedValue(["ai:implementing"]);

    await service.syncState(makeRun({ state: RunState.Implementing }));

    expect(client.addLabel).not.toHaveBeenCalled();
  });

  it("adds the target label when it is missing", async () => {
    client.listLabels.mockResolvedValue([]);

    await service.syncState(makeRun({ state: RunState.Done }));

    expect(client.addLabel).toHaveBeenCalledWith("LIN-1", "ai:done");
  });

  it("always updates the Linear issue state and logs the sync with removed labels", async () => {
    client.listLabels.mockResolvedValue(["ai:planning"]);

    await service.syncState(makeRun({ state: RunState.Failed }));

    expect(client.updateIssueState).toHaveBeenCalledWith("LIN-1", "Cancelled");
    expect(logger.debug).toHaveBeenCalledWith(
      expect.objectContaining({
        issueId: "LIN-1",
        label: "ai:failed",
        issueState: "Cancelled",
        removedLabels: ["ai:planning"],
      }),
      "Synced Linear state",
    );
  });
});
