import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";
import type { RepoEntry } from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeRepoEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-1",
    directory: "repo-1",
    defaultBranch: "main",
    allowedPaths: [],
    protectedPaths: [],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
      maxDiffLines: 1000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

function makeIssue(overrides: Partial<LinearIssue> & { id: string }): LinearIssue {
  return {
    title: "Issue",
    description: "",
    branchName: "ai/issue",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

function makeService(opts: {
  repos: RepoEntry[];
  searchResults?: Record<string, LinearIssue[]>;
  activeRunIds?: Set<string>;
}) {
  const logger = makeLogger();
  const linearClient = {
    searchIssues: vi.fn().mockImplementation((filter: { projectName?: string; team?: string }) => {
      const key = filter.projectName ?? filter.team ?? "default";
      return Promise.resolve(opts.searchResults?.[key] ?? []);
    }),
  };
  const runRepo = {
    findActiveByIssueId: vi.fn().mockImplementation((issueId: string) =>
      Promise.resolve(opts.activeRunIds?.has(issueId) ? ({ id: `run-${issueId}` } as never) : null),
    ),
  };
  const orchestrator = { startRun: vi.fn() };
  const repoRegistry = { listRepos: vi.fn().mockReturnValue(opts.repos) };

  const service = new LinearPollService(
    linearClient as never,
    runRepo as never,
    orchestrator as never,
    repoRegistry as never,
    logger as never,
  );

  return { service, linearClient, runRepo, orchestrator, logger };
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("warns and returns no issues when no repo has a linearProject or assigneeMe configured", async () => {
    const { service, logger, linearClient } = makeService({
      repos: [makeRepoEntry()],
    });

    const issues = await service.discoverPendingIssues();

    expect(issues).toEqual([]);
    expect(linearClient.searchIssues).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
  });

  it("searches per configured repo and returns candidates with no active run", async () => {
    const issueA = makeIssue({ id: "issue-a" });
    const issueB = makeIssue({ id: "issue-b" });
    const { service, linearClient } = makeService({
      repos: [
        makeRepoEntry({ name: "repo-1", linearProject: "Alpha" }),
        makeRepoEntry({ name: "repo-2", assigneeMe: true, linearTeam: "ENG" }),
      ],
      searchResults: { Alpha: [issueA], ENG: [issueB] },
    });

    const issues = await service.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(issues.map((i) => i.id).sort()).toEqual(["issue-a", "issue-b"]);
  });

  it("excludes issues that already have an active run", async () => {
    const issueA = makeIssue({ id: "issue-a" });
    const { service } = makeService({
      repos: [makeRepoEntry({ linearProject: "Alpha" })],
      searchResults: { Alpha: [issueA] },
      activeRunIds: new Set(["issue-a"]),
    });

    const issues = await service.discoverPendingIssues();

    expect(issues).toEqual([]);
  });

  it("deduplicates an issue returned by more than one filter", async () => {
    const issueA = makeIssue({ id: "issue-a" });
    const { service, runRepo } = makeService({
      repos: [
        makeRepoEntry({ name: "repo-1", linearProject: "Alpha" }),
        makeRepoEntry({ name: "repo-2", linearProject: "Beta" }),
      ],
      searchResults: { Alpha: [issueA], Beta: [issueA] },
    });

    const issues = await service.discoverPendingIssues();

    expect(issues).toHaveLength(1);
    expect(runRepo.findActiveByIssueId).toHaveBeenCalledTimes(1);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue with no active run", async () => {
    const { service, orchestrator } = makeService({ repos: [] });
    orchestrator.startRun.mockResolvedValue({ id: "run-1" });

    const result = await service.startRunsForIssues(["issue-a"]);

    expect(result).toEqual({ started: ["issue-a"], skipped: [] });
    expect(orchestrator.startRun).toHaveBeenCalledWith("issue-a");
  });

  it("skips an issue that already has an active run without starting it", async () => {
    const { service, orchestrator } = makeService({
      repos: [],
      activeRunIds: new Set(["issue-a"]),
    });

    const result = await service.startRunsForIssues(["issue-a"]);

    expect(result).toEqual({ started: [], skipped: ["issue-a"] });
    expect(orchestrator.startRun).not.toHaveBeenCalled();
  });

  it("skips an issue when starting the run throws, without failing the batch", async () => {
    const { service, orchestrator, logger } = makeService({ repos: [] });
    orchestrator.startRun.mockRejectedValue(new Error("boom"));

    const result = await service.startRunsForIssues(["issue-a", "issue-b"]);

    expect(result.skipped).toContain("issue-a");
    expect(logger.error).toHaveBeenCalled();
  });

  it("stringifies a non-Error rejection when logging the failure", async () => {
    const { service, orchestrator, logger } = makeService({ repos: [] });
    orchestrator.startRun.mockRejectedValue("boom");

    const result = await service.startRunsForIssues(["issue-a"]);

    expect(result.skipped).toEqual(["issue-a"]);
    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "issue-a", error: "boom" },
      "Failed to start run for issue",
    );
  });
});
