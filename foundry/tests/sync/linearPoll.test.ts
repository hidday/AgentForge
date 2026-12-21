import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";
import type { RepoEntry } from "../../src/config/repoRegistry.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Title",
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
    name: "widgets",
    directory: "widgets",
    defaultBranch: "main",
    allowedPaths: ["src"],
    protectedPaths: [],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  } as RepoEntry;
}

function makeDeps() {
  const linearClient = { searchIssues: vi.fn() };
  const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
  const orchestrator = { startRun: vi.fn() };
  const repoRegistry = { listRepos: vi.fn().mockReturnValue([]) };
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { linearClient, runRepo, orchestrator, repoRegistry, logger };
}

function makeService(deps: ReturnType<typeof makeDeps>) {
  return new LinearPollService(
    deps.linearClient as never,
    deps.runRepo as never,
    deps.orchestrator as never,
    deps.repoRegistry as never,
    deps.logger as never,
  );
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("returns empty and warns when no repos are configured with linearProject or assigneeMe", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([makeRepoEntry()]);
    const service = makeService(deps);

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(deps.logger.warn).toHaveBeenCalled();
    expect(deps.linearClient.searchIssues).not.toHaveBeenCalled();
  });

  it("builds a search filter from a repo's linearProject and reports candidates", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ linearProject: "Widgets", linearTeam: "WID" }),
    ]);
    deps.linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "issue-1" })]);

    const service = makeService(deps);
    const result = await service.discoverPendingIssues();

    expect(deps.linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: "Widgets",
      assigneeMe: undefined,
      team: "WID",
      state: "Todo",
    });
    expect(result).toEqual([expect.objectContaining({ id: "issue-1" })]);
  });

  it("builds a search filter from assigneeMe=true even without a linearProject", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([makeRepoEntry({ assigneeMe: true })]);
    deps.linearClient.searchIssues.mockResolvedValue([]);

    const service = makeService(deps);
    await service.discoverPendingIssues();

    expect(deps.linearClient.searchIssues).toHaveBeenCalledWith(
      expect.objectContaining({ assigneeMe: true }),
    );
  });

  it("excludes issues that already have an active run", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([makeRepoEntry({ linearProject: "Widgets" })]);
    deps.linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "issue-1" })]);
    deps.runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });

    const service = makeService(deps);
    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
  });

  it("dedupes an issue seen across multiple repo filters", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "a", linearProject: "ProjA" }),
      makeRepoEntry({ name: "b", linearProject: "ProjB" }),
    ]);
    const shared = makeIssue({ id: "shared-issue" });
    deps.linearClient.searchIssues.mockResolvedValue([shared]);

    const service = makeService(deps);
    const result = await service.discoverPendingIssues();

    expect(deps.linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(1);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue id and reports it as started", async () => {
    const deps = makeDeps();
    deps.orchestrator.startRun.mockResolvedValue({ id: "run-1" });
    const service = makeService(deps);

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: ["issue-1"], skipped: [] });
    expect(deps.orchestrator.startRun).toHaveBeenCalledWith("issue-1");
  });

  it("skips an issue that already has an active run without starting it", async () => {
    const deps = makeDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });
    const service = makeService(deps);

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(deps.orchestrator.startRun).not.toHaveBeenCalled();
  });

  it("skips and logs an issue whose startRun call throws", async () => {
    const deps = makeDeps();
    deps.orchestrator.startRun.mockRejectedValue(new Error("boom"));
    const service = makeService(deps);

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "issue-1", error: "boom" }),
      expect.any(String),
    );
  });

  it("stringifies a non-Error rejection from startRun in the error log", async () => {
    const deps = makeDeps();
    deps.orchestrator.startRun.mockRejectedValue("rate limited");
    const service = makeService(deps);

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "issue-1", error: "rate limited" }),
      expect.any(String),
    );
  });

  it("processes a mix of started and skipped issues independently", async () => {
    const deps = makeDeps();
    deps.runRepo.findActiveByIssueId.mockImplementation((id: string) =>
      Promise.resolve(id === "has-run" ? { id: "run-1" } : null),
    );
    deps.orchestrator.startRun.mockResolvedValue({ id: "run-2" });
    const service = makeService(deps);

    const result = await service.startRunsForIssues(["has-run", "no-run"]);

    expect(result.started).toEqual(["no-run"]);
    expect(result.skipped).toEqual(["has-run"]);
  });

  it("returns empty started/skipped for an empty issue list", async () => {
    const deps = makeDeps();
    const service = makeService(deps);
    const result = await service.startRunsForIssues([]);
    expect(result).toEqual({ started: [], skipped: [] });
  });
});
