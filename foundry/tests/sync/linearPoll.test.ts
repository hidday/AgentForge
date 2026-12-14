import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";

function makeLinearClient() {
  return { searchIssues: vi.fn() };
}
function makeRunRepo() {
  return { findActiveByIssueId: vi.fn() };
}
function makeOrchestrator() {
  return { startRun: vi.fn() };
}
function makeRepoRegistry(repos: unknown[]) {
  return { listRepos: vi.fn().mockReturnValue(repos) };
}
function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "LIN-1",
    identifier: "ENG-1",
    title: "Fix the thing",
    branchName: "fix-thing",
    description: "desc",
    state: "Todo",
    labels: [],
    priority: 2,
    url: "https://linear.app/x",
    ...overrides,
  };
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("warns and returns no candidates when no repos are configured for polling", async () => {
    const linearClient = makeLinearClient();
    const runRepo = makeRunRepo();
    const orchestrator = makeOrchestrator();
    const repoRegistry = makeRepoRegistry([{ name: "a", linearProject: null, assigneeMe: false }]);
    const logger = makeLogger();
    const service = new LinearPollService(
      linearClient as never,
      runRepo as never,
      orchestrator as never,
      repoRegistry as never,
      logger as never,
    );

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
    expect(linearClient.searchIssues).not.toHaveBeenCalled();
  });

  it("searches only repos with a linearProject or assigneeMe=true, and dedups + skips issues with an active run", async () => {
    const issueA = makeIssue({ id: "LIN-A" });
    const issueB = makeIssue({ id: "LIN-B" });
    const issueDup = makeIssue({ id: "LIN-A" }); // same id returned by a second filter

    const linearClient = makeLinearClient();
    linearClient.searchIssues
      .mockResolvedValueOnce([issueA, issueB])
      .mockResolvedValueOnce([issueDup]);

    const runRepo = makeRunRepo();
    runRepo.findActiveByIssueId.mockImplementation((id: string) =>
      Promise.resolve(id === "LIN-B" ? { id: "run-1" } : null),
    );

    const orchestrator = makeOrchestrator();
    const repoRegistry = makeRepoRegistry([
      { name: "proj-repo", linearProject: "Backend", assigneeMe: false, linearTeam: "ENG" },
      { name: "assignee-repo", linearProject: null, assigneeMe: true, linearTeam: null },
      { name: "excluded-repo", linearProject: null, assigneeMe: false },
    ]);
    const logger = makeLogger();
    const service = new LinearPollService(
      linearClient as never,
      runRepo as never,
      orchestrator as never,
      repoRegistry as never,
      logger as never,
    );

    const result = await service.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: "Backend",
      assigneeMe: false,
      team: "ENG",
      state: "Todo",
    });
    // issueB has an active run already -> excluded; issueDup is a duplicate id -> not re-added.
    expect(result.map((i) => i.id)).toEqual(["LIN-A"]);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ candidateCount: 1 }),
      "Discovered pending Linear issues",
    );
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  function makeService(overrides: {
    findActiveByIssueId?: (id: string) => unknown;
    startRun?: (id: string) => unknown;
  } = {}) {
    const linearClient = makeLinearClient();
    const runRepo = makeRunRepo();
    runRepo.findActiveByIssueId.mockImplementation(
      overrides.findActiveByIssueId ?? (() => Promise.resolve(null)),
    );
    const orchestrator = makeOrchestrator();
    orchestrator.startRun.mockImplementation(overrides.startRun ?? (() => Promise.resolve({})));
    const repoRegistry = makeRepoRegistry([]);
    const logger = makeLogger();
    return {
      service: new LinearPollService(
        linearClient as never,
        runRepo as never,
        orchestrator as never,
        repoRegistry as never,
        logger as never,
      ),
      runRepo,
      orchestrator,
      logger,
    };
  }

  it("skips issues that already have an active run without starting them", async () => {
    const { service, orchestrator, logger } = makeService({
      findActiveByIssueId: (id) => Promise.resolve(id === "LIN-1" ? { id: "run-x" } : null),
    });

    const result = await service.startRunsForIssues(["LIN-1", "LIN-2"]);

    expect(result.skipped).toContain("LIN-1");
    expect(result.started).toContain("LIN-2");
    expect(orchestrator.startRun).toHaveBeenCalledTimes(1);
    expect(orchestrator.startRun).toHaveBeenCalledWith("LIN-2");
    expect(logger.info).toHaveBeenCalledWith(
      { started: 1, skipped: 1 },
      "Ingested Linear issues",
    );
  });

  it("catches a failure starting a run, logs it, and counts the issue as skipped", async () => {
    const { service, logger } = makeService({
      startRun: (id) => (id === "LIN-BAD" ? Promise.reject(new Error("boom")) : Promise.resolve({})),
    });

    const result = await service.startRunsForIssues(["LIN-BAD", "LIN-OK"]);

    expect(result.skipped).toEqual(["LIN-BAD"]);
    expect(result.started).toEqual(["LIN-OK"]);
    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "LIN-BAD", error: "boom" },
      "Failed to start run for issue",
    );
  });

  it("stringifies a non-Error thrown value when logging the failure", async () => {
    const { service, logger } = makeService({
      startRun: () => Promise.reject("plain string failure"),
    });

    await service.startRunsForIssues(["LIN-X"]);

    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "LIN-X", error: "plain string failure" },
      "Failed to start run for issue",
    );
  });
});
