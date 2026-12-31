import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";
import type { RepoEntry } from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeRepoEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-a",
    directory: "repo-a",
    defaultBranch: "main",
    allowedPaths: [],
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

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    title: "Title",
    description: "desc",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("returns an empty array and warns when no repo has a linearProject or assigneeMe", async () => {
    const repoRegistry = { listRepos: vi.fn().mockReturnValue([makeRepoEntry()]) };
    const linearClient = { searchIssues: vi.fn() };
    const logger = makeLogger();
    const service = new LinearPollService(
      linearClient as never,
      {} as never,
      {} as never,
      repoRegistry as never,
      logger as never,
    );

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(linearClient.searchIssues).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("builds one filter per eligible repo and dedupes issues seen in multiple filters", async () => {
    const repos = [
      makeRepoEntry({ name: "a", linearProject: "Alpha" }),
      makeRepoEntry({ name: "b", linearTeam: "PRY", assigneeMe: true }),
    ];
    const repoRegistry = { listRepos: vi.fn().mockReturnValue(repos) };
    const sharedIssue = makeIssue({ id: "shared" });
    const linearClient = {
      searchIssues: vi
        .fn()
        .mockResolvedValueOnce([sharedIssue])
        .mockResolvedValueOnce([sharedIssue, makeIssue({ id: "other" })]),
    };
    const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
    const service = new LinearPollService(
      linearClient as never,
      runRepo as never,
      {} as never,
      repoRegistry as never,
      makeLogger() as never,
    );

    const result = await service.discoverPendingIssues();

    expect(result.map((i) => i.id)).toEqual(["shared", "other"]);
    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
  });

  it("excludes issues that already have an active run", async () => {
    const repoRegistry = {
      listRepos: vi.fn().mockReturnValue([makeRepoEntry({ linearProject: "Alpha" })]),
    };
    const linearClient = {
      searchIssues: vi.fn().mockResolvedValue([makeIssue({ id: "active" }), makeIssue({ id: "new" })]),
    };
    const runRepo = {
      findActiveByIssueId: vi.fn().mockImplementation((id: string) =>
        Promise.resolve(id === "active" ? { id: "run-1" } : null),
      ),
    };
    const service = new LinearPollService(
      linearClient as never,
      runRepo as never,
      {} as never,
      repoRegistry as never,
      makeLogger() as never,
    );

    const result = await service.discoverPendingIssues();

    expect(result.map((i) => i.id)).toEqual(["new"]);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue without an existing active run", async () => {
    const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
    const orchestrator = { startRun: vi.fn().mockResolvedValue({ id: "run-1" }) };
    const service = new LinearPollService(
      {} as never,
      runRepo as never,
      orchestrator as never,
      {} as never,
      makeLogger() as never,
    );

    const result = await service.startRunsForIssues(["issue-1", "issue-2"]);

    expect(result.started).toEqual(["issue-1", "issue-2"]);
    expect(result.skipped).toEqual([]);
    expect(orchestrator.startRun).toHaveBeenCalledTimes(2);
  });

  it("skips an issue that already has an active run without starting one", async () => {
    const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue({ id: "run-1" }) };
    const orchestrator = { startRun: vi.fn() };
    const service = new LinearPollService(
      {} as never,
      runRepo as never,
      orchestrator as never,
      {} as never,
      makeLogger() as never,
    );

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result.skipped).toEqual(["issue-1"]);
    expect(orchestrator.startRun).not.toHaveBeenCalled();
  });

  it("skips and logs an issue when starting the run throws", async () => {
    const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
    const orchestrator = { startRun: vi.fn().mockRejectedValue(new Error("boom")) };
    const logger = makeLogger();
    const service = new LinearPollService(
      {} as never,
      runRepo as never,
      orchestrator as never,
      {} as never,
      logger as never,
    );

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result.skipped).toEqual(["issue-1"]);
    expect(result.started).toEqual([]);
    expect(logger.error).toHaveBeenCalled();
  });
});
