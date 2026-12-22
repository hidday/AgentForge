import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "LIN-1",
    title: "Fix bug",
    description: "",
    branchName: "ai/lin-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

function makeRepoEntry(overrides: Record<string, unknown> = {}) {
  return {
    name: "repo-a",
    directory: "repo-a",
    defaultBranch: "main",
    allowedPaths: [],
    protectedPaths: [],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function buildService(opts: {
  repos?: ReturnType<typeof makeRepoEntry>[];
  searchResults?: Record<string, LinearIssue[]>;
  activeRunIds?: Set<string>;
}) {
  const linearClient = {
    searchIssues: vi.fn().mockImplementation((filter: { projectName?: string }) => {
      const key = filter.projectName ?? "__default__";
      return Promise.resolve(opts.searchResults?.[key] ?? []);
    }),
  };
  const runRepo = {
    findActiveByIssueId: vi.fn().mockImplementation((issueId: string) =>
      Promise.resolve(opts.activeRunIds?.has(issueId) ? { id: `run-for-${issueId}` } : null),
    ),
  };
  const orchestrator = { startRun: vi.fn().mockResolvedValue(undefined) };
  const repoRegistry = { listRepos: vi.fn().mockReturnValue(opts.repos ?? []) };
  const logger = makeLogger();

  const svc = new LinearPollService(
    linearClient as never,
    runRepo as never,
    orchestrator as never,
    repoRegistry as never,
    logger,
  );

  return { svc, linearClient, runRepo, orchestrator, repoRegistry, logger };
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("warns and returns no candidates when no repo has a linearProject or assigneeMe configured", async () => {
    const { svc, logger, linearClient } = buildService({
      repos: [makeRepoEntry({ linearProject: undefined, assigneeMe: undefined })],
    });

    const result = await svc.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(linearClient.searchIssues).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
  });

  it("builds one filter per eligible repo and returns issues with no existing active run", async () => {
    const issueA = makeIssue({ id: "LIN-A" });
    const issueB = makeIssue({ id: "LIN-B" });
    const { svc, linearClient } = buildService({
      repos: [
        makeRepoEntry({ name: "repo-a", linearProject: "Project A" }),
        makeRepoEntry({ name: "repo-b", linearTeam: "TEAM-B", assigneeMe: true }),
      ],
      searchResults: { "Project A": [issueA], __default__: [issueB] },
    });

    const result = await svc.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(result.map((i) => i.id).sort()).toEqual(["LIN-A", "LIN-B"]);
  });

  it("excludes issues that already have an active run", async () => {
    const issueA = makeIssue({ id: "LIN-A" });
    const { svc } = buildService({
      repos: [makeRepoEntry({ linearProject: "Project A" })],
      searchResults: { "Project A": [issueA] },
      activeRunIds: new Set(["LIN-A"]),
    });

    const result = await svc.discoverPendingIssues();
    expect(result).toEqual([]);
  });

  it("deduplicates an issue returned by multiple filters", async () => {
    const issueA = makeIssue({ id: "LIN-A" });
    const { svc, linearClient } = buildService({
      repos: [
        makeRepoEntry({ name: "repo-a", linearProject: "Project A" }),
        makeRepoEntry({ name: "repo-b", linearProject: "Project B" }),
      ],
      searchResults: { "Project A": [issueA], "Project B": [issueA] },
    });

    const result = await svc.discoverPendingIssues();
    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(1);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue with no existing active run", async () => {
    const { svc, orchestrator } = buildService({ activeRunIds: new Set() });

    const result = await svc.startRunsForIssues(["LIN-1", "LIN-2"]);

    expect(orchestrator.startRun).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ started: ["LIN-1", "LIN-2"], skipped: [] });
  });

  it("skips issues that already have an active run without calling startRun", async () => {
    const { svc, orchestrator } = buildService({ activeRunIds: new Set(["LIN-1"]) });

    const result = await svc.startRunsForIssues(["LIN-1", "LIN-2"]);

    expect(orchestrator.startRun).toHaveBeenCalledTimes(1);
    expect(orchestrator.startRun).toHaveBeenCalledWith("LIN-2");
    expect(result).toEqual({ started: ["LIN-2"], skipped: ["LIN-1"] });
  });

  it("catches a startRun failure, logs an error, and records the issue as skipped", async () => {
    const { svc, orchestrator, logger } = buildService({ activeRunIds: new Set() });
    orchestrator.startRun.mockRejectedValueOnce(new Error("boom"));

    const result = await svc.startRunsForIssues(["LIN-1"]);

    expect(result).toEqual({ started: [], skipped: ["LIN-1"] });
    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "LIN-1", error: "boom" },
      "Failed to start run for issue",
    );
  });

  it("logs a summary of started vs skipped counts", async () => {
    const { svc, logger } = buildService({ activeRunIds: new Set(["LIN-1"]) });
    await svc.startRunsForIssues(["LIN-1", "LIN-2"]);
    expect(logger.info).toHaveBeenCalledWith(
      { started: 1, skipped: 1 },
      "Ingested Linear issues",
    );
  });
});
