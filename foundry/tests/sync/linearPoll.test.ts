import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeIssue(id: string): never {
  return { id, title: "t", description: "d", branchName: "ai/x", state: "Todo", labels: [], priority: 0 } as never;
}

function buildService(opts: {
  repos?: { linearProject?: string; assigneeMe?: boolean; linearTeam?: string }[];
  searchIssues?: ReturnType<typeof vi.fn>;
  findActiveByIssueId?: ReturnType<typeof vi.fn>;
  startRun?: ReturnType<typeof vi.fn>;
  logger?: ReturnType<typeof makeLogger>;
}) {
  const logger = opts.logger ?? makeLogger();
  const linearClient = { searchIssues: opts.searchIssues ?? vi.fn().mockResolvedValue([]) };
  const runRepo = { findActiveByIssueId: opts.findActiveByIssueId ?? vi.fn().mockResolvedValue(null) };
  const orchestrator = { startRun: opts.startRun ?? vi.fn().mockResolvedValue(undefined) };
  const repoRegistry = { listRepos: vi.fn().mockReturnValue(opts.repos ?? []) };
  const svc = new LinearPollService(
    linearClient as never,
    runRepo as never,
    orchestrator as never,
    repoRegistry as never,
    logger as never,
  );
  return { svc, linearClient, runRepo, orchestrator, repoRegistry, logger };
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("returns an empty list and warns when no repos are configured for polling", async () => {
    const { svc, logger } = buildService({ repos: [{ /* no project or assigneeMe */ }] });

    const result = await svc.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
  });

  it("builds one filter per eligible repo and searches each", async () => {
    const searchIssues = vi.fn().mockResolvedValue([]);
    const { svc } = buildService({
      repos: [
        { linearProject: "Alpha" },
        { assigneeMe: true, linearTeam: "PRY" },
        {}, // not eligible
      ],
      searchIssues,
    });

    await svc.discoverPendingIssues();

    expect(searchIssues).toHaveBeenCalledTimes(2);
    expect(searchIssues).toHaveBeenCalledWith({
      projectName: "Alpha",
      assigneeMe: undefined,
      team: undefined,
      state: "Todo",
    });
    expect(searchIssues).toHaveBeenCalledWith({
      projectName: undefined,
      assigneeMe: true,
      team: "PRY",
      state: "Todo",
    });
  });

  it("excludes issues that already have an active run", async () => {
    const findActiveByIssueId = vi.fn().mockImplementation((id: string) =>
      Promise.resolve(id === "has-run" ? { id: "run-1" } : null),
    );
    const { svc } = buildService({
      repos: [{ linearProject: "Alpha" }],
      searchIssues: vi.fn().mockResolvedValue([makeIssue("has-run"), makeIssue("no-run")]),
      findActiveByIssueId,
    });

    const result = await svc.discoverPendingIssues();

    expect(result.map((i) => i.id)).toEqual(["no-run"]);
  });

  it("deduplicates an issue that matches multiple repo filters", async () => {
    const searchIssues = vi.fn().mockResolvedValue([makeIssue("dup-1")]);
    const { svc } = buildService({
      repos: [{ linearProject: "Alpha" }, { linearProject: "Beta" }],
      searchIssues,
    });

    const result = await svc.discoverPendingIssues();

    expect(result).toHaveLength(1);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts runs for issues with no existing active run", async () => {
    const startRun = vi.fn().mockResolvedValue(undefined);
    const { svc } = buildService({ startRun });

    const result = await svc.startRunsForIssues(["issue-1"]);

    expect(startRun).toHaveBeenCalledWith("issue-1");
    expect(result).toEqual({ started: ["issue-1"], skipped: [] });
  });

  it("skips issues that already have an active run without calling startRun", async () => {
    const startRun = vi.fn();
    const findActiveByIssueId = vi.fn().mockResolvedValue({ id: "existing-run" });
    const { svc } = buildService({ startRun, findActiveByIssueId });

    const result = await svc.startRunsForIssues(["issue-1"]);

    expect(startRun).not.toHaveBeenCalled();
    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
  });

  it("logs and skips an issue when starting the run throws", async () => {
    const logger = makeLogger();
    const startRun = vi.fn().mockRejectedValue(new Error("linear api down"));
    const { svc } = buildService({ startRun, logger });

    const result = await svc.startRunsForIssues(["issue-1"]);

    expect(result).toEqual({ started: [], skipped: ["issue-1"] });
    expect(logger.error).toHaveBeenCalledWith(
      { issueId: "issue-1", error: "linear api down" },
      "Failed to start run for issue",
    );
  });

  it("processes a mix of started and skipped issues and logs the summary", async () => {
    const logger = makeLogger();
    const findActiveByIssueId = vi.fn().mockImplementation((id: string) =>
      Promise.resolve(id === "already-running" ? { id: "run-x" } : null),
    );
    const startRun = vi.fn().mockImplementation((id: string) =>
      id === "fails" ? Promise.reject(new Error("boom")) : Promise.resolve(undefined),
    );
    const { svc } = buildService({ findActiveByIssueId, startRun, logger });

    const result = await svc.startRunsForIssues(["new-1", "already-running", "fails"]);

    expect(result.started).toEqual(["new-1"]);
    expect(result.skipped).toEqual(["already-running", "fails"]);
    expect(logger.info).toHaveBeenCalledWith({ started: 1, skipped: 2 }, "Ingested Linear issues");
  });
});
