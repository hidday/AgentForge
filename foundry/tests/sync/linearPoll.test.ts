import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";
import type { RepoEntry } from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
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
  return { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
}

function makeOrchestrator() {
  return { startRun: vi.fn().mockResolvedValue(undefined) };
}

function makeRepoRegistry(repos: Partial<RepoEntry>[]) {
  return { listRepos: vi.fn().mockReturnValue(repos as RepoEntry[]) };
}

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    title: "Issue",
    description: "desc",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 1,
    ...overrides,
  };
}

function build(opts: {
  repos?: Partial<RepoEntry>[];
  linearClient?: ReturnType<typeof makeLinearClient>;
  runRepo?: ReturnType<typeof makeRunRepo>;
  orchestrator?: ReturnType<typeof makeOrchestrator>;
}) {
  const linearClient = opts.linearClient ?? makeLinearClient();
  const runRepo = opts.runRepo ?? makeRunRepo();
  const orchestrator = opts.orchestrator ?? makeOrchestrator();
  const repoRegistry = makeRepoRegistry(opts.repos ?? []);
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
  it("returns an empty array and warns when no repos have linearProject or assigneeMe configured", async () => {
    const { service, logger } = build({ repos: [{ name: "repo-a" }] });

    const result = await service.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
  });

  it("builds a filter from a repo's linearProject and returns matching candidates", async () => {
    const linearClient = makeLinearClient();
    linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "a" })]);
    const { service } = build({
      repos: [{ name: "repo-a", linearProject: "Backend", linearTeam: "LIN" }],
      linearClient,
    });

    const result = await service.discoverPendingIssues();

    expect(result).toHaveLength(1);
    expect(linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: "Backend",
      assigneeMe: undefined,
      team: "LIN",
      state: "Todo",
    });
  });

  it("includes repos configured with assigneeMe=true even without a linearProject", async () => {
    const linearClient = makeLinearClient();
    linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "a" })]);
    const { service } = build({
      repos: [{ name: "repo-a", assigneeMe: true }],
      linearClient,
    });

    const result = await service.discoverPendingIssues();

    expect(result).toHaveLength(1);
    expect(linearClient.searchIssues).toHaveBeenCalledWith(
      expect.objectContaining({ assigneeMe: true, state: "Todo" }),
    );
  });

  it("deduplicates issues that appear in multiple repo filters", async () => {
    const linearClient = makeLinearClient();
    linearClient.searchIssues
      .mockResolvedValueOnce([makeIssue({ id: "shared" })])
      .mockResolvedValueOnce([makeIssue({ id: "shared" }), makeIssue({ id: "unique" })]);
    const { service } = build({
      repos: [
        { name: "repo-a", linearProject: "Backend" },
        { name: "repo-b", linearProject: "Frontend" },
      ],
      linearClient,
    });

    const result = await service.discoverPendingIssues();

    expect(result.map((i) => i.id).sort()).toEqual(["shared", "unique"]);
  });

  it("excludes issues that already have an active run", async () => {
    const linearClient = makeLinearClient();
    linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "a" }), makeIssue({ id: "b" })]);
    const runRepo = makeRunRepo();
    runRepo.findActiveByIssueId.mockImplementation((id: string) =>
      Promise.resolve(id === "a" ? { id: "run-1" } : null),
    );
    const { service } = build({
      repos: [{ name: "repo-a", linearProject: "Backend" }],
      linearClient,
      runRepo,
    });

    const result = await service.discoverPendingIssues();

    expect(result.map((i) => i.id)).toEqual(["b"]);
  });

  it("only includes repos with a linearProject or assigneeMe set, ignoring plain repos", async () => {
    const linearClient = makeLinearClient();
    linearClient.searchIssues.mockResolvedValue([]);
    const { service } = build({
      repos: [{ name: "repo-a" }, { name: "repo-b", linearProject: "Backend" }],
      linearClient,
    });

    await service.discoverPendingIssues();

    expect(linearClient.searchIssues).toHaveBeenCalledTimes(1);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts runs for issues without an existing active run", async () => {
    const orchestrator = makeOrchestrator();
    const { service } = build({ orchestrator });

    const result = await service.startRunsForIssues(["a", "b"]);

    expect(result.started).toEqual(["a", "b"]);
    expect(result.skipped).toEqual([]);
    expect(orchestrator.startRun).toHaveBeenCalledTimes(2);
  });

  it("skips issues that already have an active run without starting a new one", async () => {
    const runRepo = makeRunRepo();
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "existing-run" });
    const orchestrator = makeOrchestrator();
    const { service } = build({ runRepo, orchestrator });

    const result = await service.startRunsForIssues(["a"]);

    expect(result.skipped).toEqual(["a"]);
    expect(result.started).toEqual([]);
    expect(orchestrator.startRun).not.toHaveBeenCalled();
  });

  it("catches a startRun failure, logs it, and marks the issue as skipped", async () => {
    const orchestrator = makeOrchestrator();
    orchestrator.startRun.mockRejectedValue(new Error("boom"));
    const { service, logger } = build({ orchestrator });

    const result = await service.startRunsForIssues(["a"]);

    expect(result.skipped).toEqual(["a"]);
    expect(result.started).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "a", error: "boom" }),
      "Failed to start run for issue",
    );
  });

  it("handles a mixed batch of started, skipped (existing), and skipped (failed)", async () => {
    const runRepo = makeRunRepo();
    runRepo.findActiveByIssueId.mockImplementation((id: string) =>
      Promise.resolve(id === "existing" ? { id: "run-x" } : null),
    );
    const orchestrator = makeOrchestrator();
    orchestrator.startRun.mockImplementation((id: string) =>
      id === "failing" ? Promise.reject(new Error("fail")) : Promise.resolve(undefined),
    );
    const { service, logger } = build({ runRepo, orchestrator });

    const result = await service.startRunsForIssues(["ok", "existing", "failing"]);

    expect(result.started).toEqual(["ok"]);
    expect(result.skipped).toEqual(["existing", "failing"]);
    expect(logger.info).toHaveBeenCalledWith(
      { started: 1, skipped: 2 },
      "Ingested Linear issues",
    );
  });

  it("stringifies a non-Error rejection when logging a startRun failure", async () => {
    const orchestrator = makeOrchestrator();
    orchestrator.startRun.mockRejectedValue("plain string failure");
    const { service, logger } = build({ orchestrator });

    await service.startRunsForIssues(["a"]);

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "a", error: "plain string failure" }),
      "Failed to start run for issue",
    );
  });

  it("handles an empty issueIds array", async () => {
    const { service, orchestrator } = build({});

    const result = await service.startRunsForIssues([]);

    expect(result).toEqual({ started: [], skipped: [] });
    expect(orchestrator.startRun).not.toHaveBeenCalled();
  });
});
