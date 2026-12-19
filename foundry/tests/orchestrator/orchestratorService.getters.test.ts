import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";

function buildDeps(overrides: Record<string, unknown> = {}) {
  const runRepo = { findById: vi.fn(), findActiveByIssueId: vi.fn(), findAll: vi.fn(), create: vi.fn() };
  const artifactRepo = { create: vi.fn(), findByRunId: vi.fn(), findLatestByType: vi.fn() };
  const eventRepo = { create: vi.fn(), findByRunId: vi.fn() };
  const linearClient = { getIssue: vi.fn(), postComment: vi.fn(), getRelatedContext: vi.fn() };
  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn() };
  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn(),
    getDefaultRepo: vi.fn(),
  };
  const linearSync = { syncState: vi.fn() };
  const githubSync = { syncState: vi.fn(), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn() };
  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn(),
    commitAndPush: vi.fn(),
    removeWorktree: vi.fn(),
    resolveMainRepoPath: vi.fn(),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  return {
    deps: {
      runRepo,
      artifactRepo,
      eventRepo,
      linearClient,
      githubClient,
      gitService,
      repoRegistry,
      linearSync,
      githubSync,
      plannerAgent,
      planReviewerAgent,
      planReviserAgent,
      executorAgent,
      reviewerAgent,
      remediationAgent,
      logger,
      ...overrides,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
  };
}

describe("OrchestratorService accessor getters", () => {
  it("getRunRepo returns the exact runRepo instance passed to the constructor", () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    expect(svc.getRunRepo()).toBe(runRepo);
  });

  it("getArtifactRepo returns the exact artifactRepo instance passed to the constructor", () => {
    const { deps, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    expect(svc.getArtifactRepo()).toBe(artifactRepo);
  });

  it("getEventRepo returns the exact eventRepo instance passed to the constructor", () => {
    const { deps, eventRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    expect(svc.getEventRepo()).toBe(eventRepo);
  });

  it("getLinearClient returns the exact linearClient instance passed to the constructor", () => {
    const { deps, linearClient } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    expect(svc.getLinearClient()).toBe(linearClient);
  });

  it("getAgentSkillRepo returns undefined when agentSkillRepo was not provided", () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });

  it("getAgentSkillRepo returns the exact agentSkillRepo instance when provided", () => {
    const agentSkillRepo = { findMany: vi.fn() };
    const { deps } = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);
    expect(svc.getAgentSkillRepo()).toBe(agentSkillRepo);
  });
});
