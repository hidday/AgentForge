import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";
import type { RepoEntry } from "../../src/config/repoRegistry.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "ENG-1",
    title: "Fix the bug",
    description: "",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 1,
    ...overrides,
  };
}

function makeRepoEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-a",
    directory: "/repos/repo-a",
    defaultBranch: "main",
    allowedPaths: ["src/**"],
    protectedPaths: [],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 50,
      maxDiffLines: 2000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

function makeLinearClient() {
  return {
    getIssue: vi.fn(),
    getRelatedContext: vi.fn(),
    searchIssues: vi.fn(),
    postComment: vi.fn(),
    updateIssueState: vi.fn(),
    addLabel: vi.fn(),
    removeLabel: vi.fn(),
    listLabels: vi.fn(),
  };
}

function makeRunRepo() {
  return {
    findActiveByIssueId: vi.fn(),
  };
}

function makeOrchestrator() {
  return {
    startRun: vi.fn(),
  };
}

function makeRepoRegistry(repos: RepoEntry[]) {
  return {
    listRepos: vi.fn().mockReturnValue(repos),
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("LinearPollService.discoverPendingIssues", () => {
  let linearClient: ReturnType<typeof makeLinearClient>;
  let runRepo: ReturnType<typeof makeRunRepo>;
  let orchestrator: ReturnType<typeof makeOrchestrator>;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    linearClient = makeLinearClient();
    runRepo = makeRunRepo();
    orchestrator = makeOrchestrator();
    logger = makeLogger();
  });

  function makeService(repos: RepoEntry[]) {
    return new LinearPollService(
      linearClient as never,
      runRepo as never,
      orchestrator as never,
      makeRepoRegistry(repos) as never,
      logger as never,
    );
  }

  it("returns an empty array and logs a warning when no repos are configured for Linear polling", async () => {
    const service = makeService([makeRepoEntry({ linearProject: undefined, assigneeMe: undefined })]);

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
    expect(linearClient.searchIssues).not.toHaveBeenCalled();
  });

  it("builds one search filter per configured repo and returns candidates with no active run", async () => {
    const repos = [makeRepoEntry({ name: "repo-a", linearProject: "Core", linearTeam: "ENG" })];
    const service = makeService(repos);
    const issue = makeIssue({ id: "issue-1" });
    linearClient.searchIssues.mockResolvedValue([issue]);
    runRepo.findActiveByIssueId.mockResolvedValue(null);

    const result = await service.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: "Core",
      assigneeMe: undefined,
      team: "ENG",
      state: "Todo",
    });
    expect(result).toEqual([issue]);
    expect(logger.info).toHaveBeenCalled();
  });

  it("excludes issues that already have an active run", async () => {
    const repos = [makeRepoEntry({ linearProject: "Core" })];
    const service = makeService(repos);
    linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "issue-1" })]);
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
  });

  it("de-duplicates an issue id seen across multiple repo filters", async () => {
    const repos = [
      makeRepoEntry({ name: "repo-a", linearProject: "Core" }),
      makeRepoEntry({ name: "repo-b", assigneeMe: true, linearTeam: "ENG" }),
    ];
    const service = makeService(repos);
    const sharedIssue = makeIssue({ id: "issue-shared" });
    linearClient.searchIssues.mockResolvedValue([sharedIssue]);
    runRepo.findActiveByIssueId.mockResolvedValue(null);

    const result = await service.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(result).toEqual([sharedIssue]);
  });

  it("skips repos with neither linearProject nor assigneeMe set", async () => {
    const repos = [
      makeRepoEntry({ name: "repo-a", linearProject: undefined, assigneeMe: undefined }),
      makeRepoEntry({ name: "repo-b", linearProject: "Core" }),
    ];
    const service = makeService(repos);
    linearClient.searchIssues.mockResolvedValue([]);

    await service.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(1);
  });

  it("returns an empty array when search finds issues but all have active runs", async () => {
    const repos = [makeRepoEntry({ linearProject: "Core" })];
    const service = makeService(repos);
    linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "a" }), makeIssue({ id: "b" })]);
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-x" });

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  let runRepo: ReturnType<typeof makeRunRepo>;
  let orchestrator: ReturnType<typeof makeOrchestrator>;
  let logger: ReturnType<typeof makeLogger>;
  let service: LinearPollService;

  beforeEach(() => {
    const linearClient = makeLinearClient();
    runRepo = makeRunRepo();
    orchestrator = makeOrchestrator();
    logger = makeLogger();
    service = new LinearPollService(
      linearClient as never,
      runRepo as never,
      orchestrator as never,
      makeRepoRegistry([]) as never,
      logger as never,
    );
  });

  it("starts a run for each issue with no active run", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    orchestrator.startRun.mockResolvedValue({ id: "run-1" });

    const result = await service.startRunsForIssues(["issue-1", "issue-2"]);

    expect(result).toEqual({ started: ["issue-1", "issue-2"], skipped: [] });
    expect(orchestrator.startRun).toHaveBeenCalledTimes(2);
    expect(logger.info).toHaveBeenCalledWith({ started: 2, skipped: 0 }, "Ingested Linear issues");
  });

  it("skips an issue that already has an active run without calling startRun", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "existing-run" });

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(orchestrator.startRun).not.toHaveBeenCalled();
  });

  it("skips and logs an error when startRun throws", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    orchestrator.startRun.mockRejectedValue(new Error("planner failed"));

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "issue-1", error: "planner failed" },
      "Failed to start run for issue",
    );
  });

  it("handles a mix of started and skipped issues in one call", async () => {
    runRepo.findActiveByIssueId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "existing-run" });
    orchestrator.startRun.mockResolvedValue({ id: "run-1" });

    const result = await service.startRunsForIssues(["issue-1", "issue-2"]);

    expect(result).toEqual({ started: ["issue-1"], skipped: ["issue-2"] });
  });

  it("handles an empty list of issue ids", async () => {
    const result = await service.startRunsForIssues([]);

    expect(result).toEqual({ started: [], skipped: [] });
    expect(orchestrator.startRun).not.toHaveBeenCalled();
  });

  it("wraps a non-Error rejection's message using String()", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    orchestrator.startRun.mockRejectedValue("plain string failure");

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "issue-1", error: "plain string failure" },
      "Failed to start run for issue",
    );
  });
});
