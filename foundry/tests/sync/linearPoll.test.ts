import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";
import type { RepoEntry } from "../../src/config/repoRegistry.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    identifier: "ENG-1",
    title: "Do the thing",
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
    name: "acme/widgets",
    directory: "widgets",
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

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeLinearClient() {
  return { searchIssues: vi.fn() };
}

function makeRunRepo() {
  return { findActiveByIssueId: vi.fn() };
}

function makeOrchestrator() {
  return { startRun: vi.fn() };
}

function makeRepoRegistry(repos: RepoEntry[]) {
  return { listRepos: vi.fn().mockReturnValue(repos) };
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

  function buildService(repos: RepoEntry[]) {
    return new LinearPollService(
      linearClient as never,
      runRepo as never,
      orchestrator as never,
      makeRepoRegistry(repos) as never,
      logger as never,
    );
  }

  it("returns no candidates and warns (boundary) when no repo is configured with a project or assigneeMe", async () => {
    const service = buildService([makeRepoEntry({ linearProject: undefined, assigneeMe: undefined })]);

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
    expect(linearClient.searchIssues).not.toHaveBeenCalled();
  });

  it("builds one filter per matching repo and queries the Linear client for each", async () => {
    const repos = [
      makeRepoEntry({ name: "repo-a", linearProject: "Backend", linearTeam: "BE" }),
      makeRepoEntry({ name: "repo-b", assigneeMe: true, linearTeam: "FE" }),
      makeRepoEntry({ name: "repo-c" }),
    ];
    linearClient.searchIssues.mockResolvedValue([]);
    const service = buildService(repos);

    await service.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: "Backend",
      assigneeMe: undefined,
      team: "BE",
      state: "Todo",
    });
    expect(linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: undefined,
      assigneeMe: true,
      team: "FE",
      state: "Todo",
    });
  });

  it("deduplicates issues returned by more than one filter", async () => {
    const shared = makeIssue({ id: "shared-1" });
    const repos = [
      makeRepoEntry({ name: "repo-a", linearProject: "Backend" }),
      makeRepoEntry({ name: "repo-b", assigneeMe: true }),
    ];
    linearClient.searchIssues.mockResolvedValue([shared]);
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const service = buildService(repos);

    const result = await service.discoverPendingIssues();

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("shared-1");
  });

  it("excludes issues that already have an active run", async () => {
    const issue = makeIssue({ id: "has-run" });
    linearClient.searchIssues.mockResolvedValue([issue]);
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });
    const service = buildService([makeRepoEntry({ linearProject: "Backend" })]);

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
  });

  it("includes issues with no active run", async () => {
    const issue = makeIssue({ id: "no-run" });
    linearClient.searchIssues.mockResolvedValue([issue]);
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const service = buildService([makeRepoEntry({ linearProject: "Backend" })]);

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([issue]);
  });

  it("returns an empty array (boundary) when the Linear client returns no issues", async () => {
    linearClient.searchIssues.mockResolvedValue([]);
    const service = buildService([makeRepoEntry({ linearProject: "Backend" })]);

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
    runRepo = makeRunRepo();
    orchestrator = makeOrchestrator();
    logger = makeLogger();
    service = new LinearPollService(
      makeLinearClient() as never,
      runRepo as never,
      orchestrator as never,
      makeRepoRegistry([]) as never,
      logger as never,
    );
  });

  it("returns empty started/skipped (boundary) for an empty issueIds array", async () => {
    const result = await service.startRunsForIssues([]);

    expect(result).toEqual({ started: [], skipped: [] });
    expect(orchestrator.startRun).not.toHaveBeenCalled();
  });

  it("skips an issue that already has an active run, without starting it", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(orchestrator.startRun).not.toHaveBeenCalled();
  });

  it("starts a run for an issue with no active run", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    orchestrator.startRun.mockResolvedValue({ id: "new-run" });

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: ["issue-1"], skipped: [] });
    expect(orchestrator.startRun).toHaveBeenCalledWith("issue-1");
  });

  it("continues processing the remaining issues when one fails to start (partial failure)", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    orchestrator.startRun
      .mockResolvedValueOnce({ id: "run-1" })
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ id: "run-3" });

    const result = await service.startRunsForIssues(["issue-1", "issue-2", "issue-3"]);

    expect(result.started).toEqual(["issue-1", "issue-3"]);
    expect(result.skipped).toEqual(["issue-2"]);
    expect(orchestrator.startRun).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenCalled();
  });

  it("stringifies a non-Error rejection in the error log instead of throwing", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    orchestrator.startRun.mockRejectedValue("not an Error instance");

    const result = await service.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "issue-1", error: "not an Error instance" }),
      expect.any(String),
    );
  });
});
