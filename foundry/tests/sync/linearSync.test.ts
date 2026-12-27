import { describe, it, expect, vi } from "vitest";
import { LinearSyncService, getLabelForState } from "../../src/sync/linearSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { LinearClient } from "../../src/linear/linearClient.js";
import type { Logger } from "../../src/utils/logger.js";

function makeLogger(): { debug: ReturnType<typeof vi.fn> } & Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    child: () => makeLogger(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function makeLinearClient(labels: string[] = []): { [K in keyof LinearClient]: ReturnType<typeof vi.fn> } {
  return {
    getIssue: vi.fn(),
    getRelatedContext: vi.fn(),
    searchIssues: vi.fn(),
    postComment: vi.fn().mockResolvedValue(undefined),
    updateIssueState: vi.fn().mockResolvedValue(undefined),
    addLabel: vi.fn().mockResolvedValue(undefined),
    removeLabel: vi.fn().mockResolvedValue(undefined),
    listLabels: vi.fn().mockResolvedValue(labels),
  };
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "PRY-1",
    linearIssueDescription: null,
    linearIssueTitle: "Title",
    linearIssueUrl: null,
    repo: "acme/widgets",
    branchName: null,
    prNumber: null,
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/acme-widgets",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("getLabelForState", () => {
  it("maps every RunState to a label and issueState", () => {
    for (const state of Object.values(RunState)) {
      const mapping = getLabelForState(state);
      expect(mapping.label).toMatch(/^ai:/);
      expect(mapping.issueState).toBeTruthy();
    }
  });

  it("maps ReadyForHumanReview to the In Review issue state", () => {
    expect(getLabelForState(RunState.ReadyForHumanReview)).toEqual({
      label: "ai:ready-for-review",
      issueState: "In Review",
    });
  });

  it("maps Failed to the Cancelled issue state", () => {
    expect(getLabelForState(RunState.Failed)).toEqual({
      label: "ai:failed",
      issueState: "Cancelled",
    });
  });
});

describe("LinearSyncService.syncState", () => {
  it("adds the label for the current state when it is not already present", async () => {
    const client = makeLinearClient([]);
    const logger = makeLogger();
    const svc = new LinearSyncService(client as unknown as LinearClient, logger);

    await svc.syncState(makeRun({ linearIssueId: "issue-1", state: RunState.Implementing }));

    expect(client.addLabel).toHaveBeenCalledWith("issue-1", "ai:implementing");
    expect(client.removeLabel).not.toHaveBeenCalled();
    expect(client.updateIssueState).toHaveBeenCalledWith("issue-1", "In Progress");
    expect(logger.debug).toHaveBeenCalledWith(
      expect.objectContaining({
        issueId: "issue-1",
        state: RunState.Implementing,
        label: "ai:implementing",
        issueState: "In Progress",
        removedLabels: [],
      }),
      "Synced Linear state",
    );
  });

  it("does not re-add the label when it is already present", async () => {
    const client = makeLinearClient(["ai:implementing", "bug"]);
    const svc = new LinearSyncService(client as unknown as LinearClient, makeLogger());

    await svc.syncState(makeRun({ state: RunState.Implementing }));

    expect(client.addLabel).not.toHaveBeenCalled();
  });

  it("removes stale ai: labels that do not match the current state's label", async () => {
    const client = makeLinearClient(["ai:planning", "ai:todo", "bug", "ai:implementing"]);
    const svc = new LinearSyncService(client as unknown as LinearClient, makeLogger());

    await svc.syncState(makeRun({ linearIssueId: "issue-1", state: RunState.Implementing }));

    expect(client.removeLabel).toHaveBeenCalledWith("issue-1", "ai:planning");
    expect(client.removeLabel).toHaveBeenCalledWith("issue-1", "ai:todo");
    expect(client.removeLabel).toHaveBeenCalledTimes(2);
    // non-"ai:" labels are left untouched
    expect(client.removeLabel).not.toHaveBeenCalledWith("issue-1", "bug");
    // the label matching the current state is kept, not re-added
    expect(client.addLabel).not.toHaveBeenCalled();
  });

  it("always updates the Linear issue state to match the mapping", async () => {
    const client = makeLinearClient([]);
    const svc = new LinearSyncService(client as unknown as LinearClient, makeLogger());

    await svc.syncState(makeRun({ linearIssueId: "issue-1", state: RunState.Done }));

    expect(client.updateIssueState).toHaveBeenCalledWith("issue-1", "Done");
  });
});
