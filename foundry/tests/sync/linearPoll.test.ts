import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearClient, LinearIssue } from "../../src/linear/linearClient.js";
import type { RunRepository } from "../../src/orchestrator/runRepository.js";
import type { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import type { RepoRegistry, RepoEntry } from "../../src/config/repoRegistry.js";
import type { Run } from "../../src/domain/types.js";
import { RunState } from "../../src/domain/runState.js";
import type { Logger } from "../../src/utils/logger.js";

function makeLogger(): { warn: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> } & Logger {
  return {
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    child: () => makeLogger(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Some issue",
    description: "",
    branchName: "ai/pry-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

function makeRepoEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "acme-widgets",
    directory: "acme-widgets",
    defaultBranch: "main",
    allowedPaths: [],
    protectedPaths: [],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 100,
      maxDiffLines: 1000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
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
    repo: "acme-widgets",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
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

function makeDeps() {
  const linearClient = {
    getIssue: vi.fn(),
    getRelatedContext: vi.fn(),
    searchIssues: vi.fn().mockResolvedValue([]),
    postComment: vi.fn(),
    updateIssueState: vi.fn(),
    addLabel: vi.fn(),
    removeLabel: vi.fn(),
    listLabels: vi.fn(),
  };
  const runRepo = {
    findActiveByIssueId: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
  };
  const orchestrator = {
    startRun: vi.fn().mockResolvedValue(makeRun()),
  };
  const repoRegistry = {
    listRepos: vi.fn().mockReturnValue([]),
  };
  const logger = makeLogger();

  const svc = new LinearPollService(
    linearClient as unknown as LinearClient,
    runRepo as unknown as RunRepository,
    orchestrator as unknown as OrchestratorService,
    repoRegistry as unknown as RepoRegistry,
    logger,
  );

  return { svc, linearClient, runRepo, orchestrator, repoRegistry, logger };
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("returns an empty list and logs a warning when no repos are eligible for polling", async () => {
    const { svc, repoRegistry, linearClient, logger } = makeDeps();
    repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "no-linear-config" }),
    ]);

    const result = await svc.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(linearClient.searchIssues).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
  });

  it("builds one search filter per eligible repo and queries each", async () => {
    const { svc, repoRegistry, linearClient } = makeDeps();
    repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "has-project", linearProject: "Widgets", linearTeam: "WID" }),
      makeRepoEntry({ name: "has-assignee", assigneeMe: true, linearTeam: "TEAM" }),
      makeRepoEntry({ name: "ineligible" }),
    ]);
    linearClient.searchIssues.mockResolvedValue([]);

    await svc.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: "Widgets",
      assigneeMe: undefined,
      team: "WID",
      state: "Todo",
    });
    expect(linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: undefined,
      assigneeMe: true,
      team: "TEAM",
      state: "Todo",
    });
  });

  it("deduplicates issues returned by multiple filters", async () => {
    const { svc, repoRegistry, linearClient } = makeDeps();
    repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "r1", linearProject: "Widgets" }),
      makeRepoEntry({ name: "r2", assigneeMe: true }),
    ]);
    const shared = makeIssue({ id: "dup-1" });
    linearClient.searchIssues
      .mockResolvedValueOnce([shared])
      .mockResolvedValueOnce([shared, makeIssue({ id: "unique-1" })]);

    const result = await svc.discoverPendingIssues();

    expect(result.map((i) => i.id).sort()).toEqual(["dup-1", "unique-1"]);
  });

  it("excludes issues that already have an active run", async () => {
    const { svc, repoRegistry, linearClient, runRepo } = makeDeps();
    repoRegistry.listRepos.mockReturnValue([makeRepoEntry({ name: "r1", assigneeMe: true })]);
    linearClient.searchIssues.mockResolvedValue([
      makeIssue({ id: "active-1" }),
      makeIssue({ id: "pending-1" }),
    ]);
    runRepo.findActiveByIssueId.mockImplementation((issueId: string) =>
      Promise.resolve(issueId === "active-1" ? makeRun({ linearIssueId: "active-1" }) : null),
    );

    const result = await svc.discoverPendingIssues();

    expect(result.map((i) => i.id)).toEqual(["pending-1"]);
  });

  it("logs the candidate count and filter summary", async () => {
    const { svc, repoRegistry, linearClient, logger } = makeDeps();
    repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "r1", linearProject: "Widgets", linearTeam: "WID" }),
    ]);
    linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "a" })]);

    await svc.discoverPendingIssues();

    expect(logger.info).toHaveBeenCalledWith(
      {
        candidateCount: 1,
        filters: [{ project: "Widgets", assigneeMe: undefined, team: "WID" }],
      },
      "Discovered pending Linear issues",
    );
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue id without an active run", async () => {
    const { svc, orchestrator, runRepo } = makeDeps();
    runRepo.findActiveByIssueId.mockResolvedValue(null);

    const result = await svc.startRunsForIssues(["issue-1", "issue-2"]);

    expect(orchestrator.startRun).toHaveBeenCalledWith("issue-1");
    expect(orchestrator.startRun).toHaveBeenCalledWith("issue-2");
    expect(result).toEqual({ started: ["issue-1", "issue-2"], skipped: [] });
  });

  it("skips issue ids that already have an active run without starting one", async () => {
    const { svc, orchestrator, runRepo } = makeDeps();
    runRepo.findActiveByIssueId.mockImplementation((issueId: string) =>
      Promise.resolve(issueId === "issue-1" ? makeRun({ linearIssueId: "issue-1" }) : null),
    );

    const result = await svc.startRunsForIssues(["issue-1", "issue-2"]);

    expect(orchestrator.startRun).not.toHaveBeenCalledWith("issue-1");
    expect(orchestrator.startRun).toHaveBeenCalledWith("issue-2");
    expect(result).toEqual({ started: ["issue-2"], skipped: ["issue-1"] });
  });

  it("catches errors from startRun, logs them, and records the issue as skipped", async () => {
    const { svc, orchestrator, logger } = makeDeps();
    orchestrator.startRun.mockRejectedValue(new Error("boom"));

    const result = await svc.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "issue-1", error: "boom" },
      "Failed to start run for issue",
    );
  });

  it("stringifies non-Error rejections from startRun", async () => {
    const { svc, orchestrator, logger } = makeDeps();
    orchestrator.startRun.mockRejectedValue("weird failure");

    const result = await svc.startRunsForIssues(["issue-1"]);

    expect(result.skipped).toEqual(["issue-1"]);
    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "issue-1", error: "weird failure" },
      "Failed to start run for issue",
    );
  });

  it("logs the final started/skipped counts", async () => {
    const { svc, runRepo, logger } = makeDeps();
    runRepo.findActiveByIssueId.mockImplementation((issueId: string) =>
      Promise.resolve(issueId === "issue-1" ? makeRun({ linearIssueId: "issue-1" }) : null),
    );

    await svc.startRunsForIssues(["issue-1", "issue-2"]);

    expect(logger.info).toHaveBeenCalledWith(
      { started: 1, skipped: 1 },
      "Ingested Linear issues",
    );
  });

  it("returns empty started/skipped for an empty input list", async () => {
    const { svc } = makeDeps();

    const result = await svc.startRunsForIssues([]);

    expect(result).toEqual({ started: [], skipped: [] });
  });
});
