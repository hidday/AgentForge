import { describe, it, expect } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import {
  createHarness,
  makePlan,
  makeExecutionReport,
} from "./helpers/orchestratorHarness.js";

describe("OrchestratorService.runExecution", () => {
  it("rejects via the policy engine when the run is not Implementing", async () => {
    const h = createHarness({ state: RunState.Planning, approvedPlanVersion: 1 });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("runs the executor, persists the PR number, and proceeds to code review on success", async () => {
    const h = createHarness({ state: RunState.Implementing, approvedPlanVersion: 1, branchName: "ai/run-1" });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runExecution("run-1");

    expect(h.gitService.commitAndPush).toHaveBeenCalled();
    expect(h.executorAgent.run).toHaveBeenCalled();
    expect(h.runRepo.update).toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ prNumber: 42, executorRuntime: "claude-code" }),
    );
    // Default reviewer verdict is approved -> markReady -> ReadyForHumanReview is terminal-adjacent
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("skips commit/push checkpoint when the run has no branch yet", async () => {
    const h = createHarness({ state: RunState.Implementing, approvedPlanVersion: 1, branchName: null });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    const svc = new OrchestratorService(h.deps as never);

    await svc.runExecution("run-1");

    expect(h.gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("recovers a stranded execution: existing report + PR but no EXECUTION_FINISHED event skips re-running the executor", async () => {
    const h = createHarness({
      state: RunState.Implementing,
      approvedPlanVersion: 1,
      prNumber: 7,
      branchName: "ai/run-1",
    });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.addArtifact("ExecutionReport", makeExecutionReport());
    // No EXECUTION_STARTED/EXECUTION_FINISHED events recorded — simulate a
    // crash between artifact persistence and the state transition by
    // recording EXECUTION_STARTED before the report, with nothing after.
    h.eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: RunEvent.EXECUTION_STARTED,
        source: "orchestrator",
        payloadJson: {},
        createdAt: new Date("2025-01-01T00:00:00Z"),
      },
    ]);
    // Report must be newer than the EXECUTION_STARTED event for the recovery
    // branch to trigger; override its createdAt via a fresh artifact entry.
    const reportArtifact = h.getArtifacts("ExecutionReport")[0];
    reportArtifact.createdAt = new Date("2025-01-01T00:05:00Z");

    const svc = new OrchestratorService(h.deps as never);
    const result = await svc.runExecution("run-1");

    expect(h.executorAgent.run).not.toHaveBeenCalled();
    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", prNumber: 7 }),
      expect.stringContaining("Recovered stranded execution"),
    );
    // Recovery transitions EXECUTION_FINISHED then proceeds to review ->
    // default reviewer verdict approved -> markReady.
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("does NOT recover (re-runs the executor) when EXECUTION_FINISHED already fired after the report", async () => {
    const h = createHarness({
      state: RunState.Implementing,
      approvedPlanVersion: 1,
      prNumber: 7,
      branchName: "ai/run-1",
    });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.addArtifact("ExecutionReport", makeExecutionReport());
    const reportArtifact = h.getArtifacts("ExecutionReport")[0];
    reportArtifact.createdAt = new Date("2025-01-01T00:00:00Z");
    h.eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: RunEvent.EXECUTION_FINISHED,
        source: "executor-agent",
        payloadJson: {},
        createdAt: new Date("2025-01-01T00:05:00Z"),
      },
    ]);

    const svc = new OrchestratorService(h.deps as never);
    await svc.runExecution("run-1");

    expect(h.executorAgent.run).toHaveBeenCalled();
  });

  it("pauses the run with BLOCKED when the executor times out", async () => {
    const h = createHarness({ state: RunState.Implementing, approvedPlanVersion: 1, branchName: "ai/run-1" });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 600_000));
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runExecution("run-1");

    expect(result.state).toBe(RunState.AIBlocked);
    expect(h.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "EXECUTION_TIMEOUT" }),
    );
    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("timed out"),
    );
  });

  it("propagates non-timeout executor errors", async () => {
    const h = createHarness({ state: RunState.Implementing, approvedPlanVersion: 1, branchName: "ai/run-1" });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.executorAgent.run.mockRejectedValue(new Error("boom"));
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow("boom");
  });

  it("rejects via the policy engine when the executor touches a protected path", async () => {
    const h = createHarness({ state: RunState.Implementing, approvedPlanVersion: 1, branchName: "ai/run-1" });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.repoRegistry.getRepoByName.mockReturnValue({
      name: "acme/widget",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
      repoPath: "/tmp/run-1",
      allowedPaths: ["src/"],
      protectedPaths: ["src/secrets/"],
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 10,
        maxDiffLines: 1000,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
    });
    h.executorAgent.run.mockResolvedValue({
      report: makeExecutionReport({ filesChanged: ["src/secrets/key.ts"] }),
      prNumber: 1,
    });
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("forwards an operator note to the executor agent", async () => {
    const h = createHarness({ state: RunState.Implementing, approvedPlanVersion: 1, branchName: "ai/run-1" });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    const svc = new OrchestratorService(h.deps as never);

    await svc.runExecution("run-1", { note: "watch bundle size" });

    expect(h.executorAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      expect.anything(),
      { operatorNote: "watch bundle size" },
    );
  });
});

describe("OrchestratorService.runReview", () => {
  it("rejects via the policy engine when there is no execution report", async () => {
    const h = createHarness({ state: RunState.AIReview, prNumber: 1 });
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("marks ready when the reviewer approves", async () => {
    const h = createHarness({ state: RunState.AIReview, prNumber: 1 });
    h.addArtifact("ExecutionReport", makeExecutionReport());
    h.addArtifact("Plan", makePlan());
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runReview("run-1");

    expect(result.state).toBe(RunState.ReadyForHumanReview);
    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "AI workflow complete. Issue marked as **Ready for Human Review**.",
    );
  });

  it("posts review findings to GitHub and runs remediation when changes are requested", async () => {
    const h = createHarness({ state: RunState.AIReview, prNumber: 1 });
    h.addArtifact("ExecutionReport", makeExecutionReport());
    h.addArtifact("Plan", makePlan());
    h.reviewerAgent.run.mockImplementation(async () => {
      const review = {
        reviewId: "r1",
        summary: "needs work",
        findings: [
          {
            id: "f1",
            severity: "important" as const,
            type: "bug",
            file: "src/a.ts",
            title: "fix this",
            details: "details",
          },
        ],
        overallVerdict: "changes_requested" as const,
      };
      h.addArtifact("Review", review);
      return review;
    });
    const svc = new OrchestratorService(h.deps as never);

    // Pre-existing behavior (see orchestratorService.executionScore.test.ts):
    // runRemediation's final markReady() re-reads the *original* Review
    // artifact, whose verdict is still "changes_requested", so it throws
    // ready_requires_approved_verdict. That is out of scope to fix here; we
    // assert the remediation side effects that happen before that throw.
    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);

    expect(h.githubSync.postReviewFindings).toHaveBeenCalled();
    expect(h.remediationAgent.run).toHaveBeenCalled();
  });

  it("does not call GitHub review-findings sync when the run has no PR", async () => {
    const h = createHarness({ state: RunState.AIReview, prNumber: null });
    h.addArtifact("ExecutionReport", makeExecutionReport());
    h.addArtifact("Plan", makePlan());
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    expect(h.githubSync.postReviewFindings).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.runRemediation", () => {
  it("rejects via the policy engine when there is no review", async () => {
    const h = createHarness({ state: RunState.AddressingReview });
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("applies remediation and syncs GitHub before markReady's pre-existing verdict check throws", async () => {
    const h = createHarness({ state: RunState.AddressingReview, prNumber: 1, branchName: "ai/run-1" });
    h.addArtifact("Review", {
      reviewId: "r1",
      summary: "needs work",
      findings: [
        { id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" },
      ],
      overallVerdict: "changes_requested",
    });
    h.addArtifact("ExecutionReport", makeExecutionReport());
    const svc = new OrchestratorService(h.deps as never);

    // Pre-existing behavior (see orchestratorService.executionScore.test.ts):
    // runRemediation never re-approves the Review artifact, so the final
    // markReady() call throws ready_requires_approved_verdict. We assert the
    // remediation side effects that run before that throw.
    let caught: PolicyViolationError | undefined;
    try {
      await svc.runRemediation("run-1", { f1: 123 });
    } catch (err) {
      caught = err as PolicyViolationError;
    }

    expect(caught?.rule).toBe("ready_requires_approved_verdict");
    expect(h.gitService.commitAndPush).toHaveBeenCalled();
    expect(h.githubSync.postExecutionReportUpdate).toHaveBeenCalled();
    expect(h.githubSync.postRemediationResolutions).toHaveBeenCalledWith(
      "acme/widget",
      1,
      expect.anything(),
      { f1: 123 },
    );
    // The run did reach REMEDIATION_FINISHED / REVIEW_APPROVED transitions
    // before markReady threw.
    expect(h.getRun().state).toBe(RunState.ReadyForHumanReview);
  });

  it("skips GitHub sync calls when the run has no PR", async () => {
    const h = createHarness({ state: RunState.AddressingReview, prNumber: null, branchName: "ai/run-1" });
    h.addArtifact("Review", {
      reviewId: "r1",
      summary: "needs work",
      findings: [
        { id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" },
      ],
      overallVerdict: "changes_requested",
    });
    h.addArtifact("ExecutionReport", makeExecutionReport());
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);

    expect(h.githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
    expect(h.githubSync.postRemediationResolutions).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.markReady", () => {
  it("rejects via the policy engine when preconditions are not met", async () => {
    const h = createHarness({ prNumber: null });
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("posts the completion comment when all preconditions are satisfied", async () => {
    const h = createHarness({ prNumber: 1 });
    h.addArtifact("ExecutionReport", makeExecutionReport());
    h.addArtifact("Review", {
      reviewId: "r1",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });
    const svc = new OrchestratorService(h.deps as never);

    await svc.markReady("run-1");

    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "AI workflow complete. Issue marked as **Ready for Human Review**.",
    );
  });
});
