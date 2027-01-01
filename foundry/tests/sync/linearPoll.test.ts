import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";
import type { RepoEntry } from "../../src/config/repoRegistry.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    title: "Fix bug",
    description: "desc",
    branchName: "ai/fix-bug",
    state: "Todo",
    labels: [],
    priority: 1,
    ...overrides,
  };
}

function makeRepoEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "acme/repo",
    directory: "acme-repo",
    defaultBranch: "main",
    allowedPaths: ["src/"],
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

function buildDeps() {
  const linearClient = { searchIssues: vi.fn().mockResolvedValue([]) };
  const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
  const orchestrator = { startRun: vi.fn().mockResolvedValue(undefined) };
  const repoRegistry = { listRepos: vi.fn().mockReturnValue([]) };
  const logger = makeLogger();
  return { linearClient, runRepo, orchestrator, repoRegistry, logger };
}

function buildService(deps: ReturnType<typeof buildDeps>) {
  return new LinearPollService(
    deps.linearClient as never,
    deps.runRepo as never,
    deps.orchestrator as never,
    deps.repoRegistry as never,
    deps.logger as never,
  );
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("returns no candidates and warns when no repo has a project or assigneeMe configured", async () => {
    const deps = buildDeps();
    deps.repoRegistry.listRepos.mockReturnValue([makeRepoEntry()]);
    const svc = buildService(deps);

    const result = await svc.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(deps.logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
    expect(deps.linearClient.searchIssues).not.toHaveBeenCalled();
  });

  it("builds a search filter per qualifying repo and returns unseen candidates", async () => {
    const deps = buildDeps();
    deps.repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "repo-a", linearProject: "Roadmap" }),
      makeRepoEntry({ name: "repo-b", assigneeMe: true, linearTeam: "Engineering" }),
    ]);
    deps.linearClient.searchIssues
      .mockResolvedValueOnce([makeIssue({ id: "issue-a" })])
      .mockResolvedValueOnce([makeIssue({ id: "issue-b" })]);
    const svc = buildService(deps);

    const result = await svc.discoverPendingIssues();

    expect(deps.linearClient.searchIssues).toHaveBeenCalledWith(
      expect.objectContaining({ projectName: "Roadmap", state: "Todo" }),
    );
    expect(deps.linearClient.searchIssues).toHaveBeenCalledWith(
      expect.objectContaining({ assigneeMe: true, team: "Engineering", state: "Todo" }),
    );
    expect(result.map((i) => i.id)).toEqual(["issue-a", "issue-b"]);
  });

  it("deduplicates issues returned by multiple filters", async () => {
    const deps = buildDeps();
    deps.repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "repo-a", linearProject: "Roadmap" }),
      makeRepoEntry({ name: "repo-b", linearProject: "Other" }),
    ]);
    deps.linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "dup" })]);
    const svc = buildService(deps);

    const result = await svc.discoverPendingIssues();

    expect(result).toHaveLength(1);
  });

  it("excludes issues that already have an active run", async () => {
    const deps = buildDeps();
    deps.repoRegistry.listRepos.mockReturnValue([makeRepoEntry({ linearProject: "Roadmap" })]);
    deps.linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "already-running" })]);
    deps.runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });
    const svc = buildService(deps);

    const result = await svc.discoverPendingIssues();

    expect(result).toEqual([]);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue without an active run", async () => {
    const deps = buildDeps();
    const svc = buildService(deps);

    const result = await svc.startRunsForIssues(["issue-1", "issue-2"]);

    expect(deps.orchestrator.startRun).toHaveBeenCalledWith("issue-1");
    expect(deps.orchestrator.startRun).toHaveBeenCalledWith("issue-2");
    expect(result).toEqual({ started: ["issue-1", "issue-2"], skipped: [] });
  });

  it("skips an issue that already has an active run without starting it", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValueOnce({ id: "run-1" });
    const svc = buildService(deps);

    const result = await svc.startRunsForIssues(["issue-1"]);

    expect(deps.orchestrator.startRun).not.toHaveBeenCalled();
    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
  });

  it("skips and logs an issue when starting the run throws", async () => {
    const deps = buildDeps();
    deps.orchestrator.startRun.mockRejectedValue(new Error("boom"));
    const svc = buildService(deps);

    const result = await svc.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "issue-1", error: "boom" }),
      "Failed to start run for issue",
    );
  });

  it("continues processing subsequent issues after one fails", async () => {
    const deps = buildDeps();
    deps.orchestrator.startRun.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(undefined);
    const svc = buildService(deps);

    const result = await svc.startRunsForIssues(["issue-1", "issue-2"]);

    expect(result).toEqual({ started: ["issue-2"], skipped: ["issue-1"] });
  });
});
