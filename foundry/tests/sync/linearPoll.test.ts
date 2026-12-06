import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";
import type { RepoEntry } from "../../src/config/repoRegistry.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "LIN-1",
    title: "Some issue",
    description: "",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

function makeRepoEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "acme/repo",
    directory: "repo",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 50,
      maxDiffLines: 1000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

function makeHarness() {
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
  };
  const orchestrator = {
    startRun: vi.fn().mockResolvedValue(undefined),
  };
  const repoRegistry = {
    listRepos: vi.fn().mockReturnValue([]),
  };
  const logger = makeLogger();

  const service = new LinearPollService(
    linearClient as never,
    runRepo as never,
    orchestrator as never,
    repoRegistry as never,
    logger as never,
  );

  return { service, linearClient, runRepo, orchestrator, repoRegistry, logger };
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("warns and returns an empty list when no repo has linearProject or assigneeMe configured", async () => {
    const { service, repoRegistry, linearClient, logger } = makeHarness();
    repoRegistry.listRepos.mockReturnValue([makeRepoEntry({ name: "no-linear-repo" })]);

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(linearClient.searchIssues).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
  });

  it("builds one search filter per qualifying repo and returns candidates with no existing run", async () => {
    const { service, repoRegistry, linearClient, runRepo } = makeHarness();
    repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "proj-repo", linearProject: "Backend Platform" }),
      makeRepoEntry({ name: "assignee-repo", assigneeMe: true, linearTeam: "ENG" }),
      makeRepoEntry({ name: "irrelevant-repo" }),
    ]);

    const issueA = makeIssue({ id: "a" });
    const issueB = makeIssue({ id: "b" });
    linearClient.searchIssues.mockResolvedValueOnce([issueA]).mockResolvedValueOnce([issueB]);
    runRepo.findActiveByIssueId.mockResolvedValue(null);

    const result = await service.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(linearClient.searchIssues).toHaveBeenNthCalledWith(1, {
      projectName: "Backend Platform",
      assigneeMe: undefined,
      team: undefined,
      state: "Todo",
    });
    expect(linearClient.searchIssues).toHaveBeenNthCalledWith(2, {
      projectName: undefined,
      assigneeMe: true,
      team: "ENG",
      state: "Todo",
    });
    expect(result.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("deduplicates issues seen across multiple filters", async () => {
    const { service, repoRegistry, linearClient } = makeHarness();
    repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "repo-a", linearProject: "Proj A" }),
      makeRepoEntry({ name: "repo-b", linearProject: "Proj B" }),
    ]);

    const shared = makeIssue({ id: "shared" });
    linearClient.searchIssues.mockResolvedValueOnce([shared]).mockResolvedValueOnce([shared]);

    const result = await service.discoverPendingIssues();

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("shared");
  });

  it("excludes issues that already have an active run", async () => {
    const { service, repoRegistry, linearClient, runRepo } = makeHarness();
    repoRegistry.listRepos.mockReturnValue([makeRepoEntry({ name: "repo-a", linearProject: "P" })]);

    const pending = makeIssue({ id: "pending" });
    const alreadyRunning = makeIssue({ id: "already-running" });
    linearClient.searchIssues.mockResolvedValue([pending, alreadyRunning]);
    runRepo.findActiveByIssueId.mockImplementation((issueId: string) =>
      Promise.resolve(issueId === "already-running" ? { id: "run-1" } : null),
    );

    const result = await service.discoverPendingIssues();

    expect(result.map((i) => i.id)).toEqual(["pending"]);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue with no existing active run", async () => {
    const { service, orchestrator } = makeHarness();

    const result = await service.startRunsForIssues(["a", "b"]);

    expect(orchestrator.startRun).toHaveBeenCalledWith("a");
    expect(orchestrator.startRun).toHaveBeenCalledWith("b");
    expect(result).toEqual({ started: ["a", "b"], skipped: [] });
  });

  it("skips issues that already have an active run without starting a new one", async () => {
    const { service, orchestrator, runRepo } = makeHarness();
    runRepo.findActiveByIssueId.mockImplementation((issueId: string) =>
      Promise.resolve(issueId === "b" ? { id: "existing-run" } : null),
    );

    const result = await service.startRunsForIssues(["a", "b"]);

    expect(orchestrator.startRun).toHaveBeenCalledTimes(1);
    expect(orchestrator.startRun).toHaveBeenCalledWith("a");
    expect(result).toEqual({ started: ["a"], skipped: ["b"] });
  });

  it("catches an orchestrator error, logs it, and records the issue as skipped", async () => {
    const { service, orchestrator, logger } = makeHarness();
    orchestrator.startRun.mockRejectedValueOnce(new Error("boom"));

    const result = await service.startRunsForIssues(["bad-issue"]);

    expect(result).toEqual({ started: [], skipped: ["bad-issue"] });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "bad-issue", error: "boom" }),
      "Failed to start run for issue",
    );
  });

  it("stringifies a non-Error throw when logging the failure", async () => {
    const { service, orchestrator, logger } = makeHarness();
    orchestrator.startRun.mockRejectedValueOnce("string failure");

    const result = await service.startRunsForIssues(["weird-issue"]);

    expect(result).toEqual({ started: [], skipped: ["weird-issue"] });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "weird-issue", error: "string failure" }),
      "Failed to start run for issue",
    );
  });

  it("logs a summary of started and skipped counts", async () => {
    const { service, logger, runRepo } = makeHarness();
    runRepo.findActiveByIssueId.mockImplementation((issueId: string) =>
      Promise.resolve(issueId === "b" ? { id: "existing" } : null),
    );

    await service.startRunsForIssues(["a", "b"]);

    expect(logger.info).toHaveBeenCalledWith(
      { started: 1, skipped: 1 },
      "Ingested Linear issues",
    );
  });
});
