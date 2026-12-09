import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";

function makeIssue(overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id: "issue-1",
    title: "Issue",
    description: "",
    branchName: "ai/issue-1",
    state: "Todo",
    labels: [],
    priority: 0,
    ...overrides,
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("LinearPollService.discoverPendingIssues", () => {
  it("returns an empty list and logs a warning when no repos are configured for polling", async () => {
    const linearClient = { searchIssues: vi.fn() };
    const runRepo = { findActiveByIssueId: vi.fn() };
    const repoRegistry = { listRepos: vi.fn().mockReturnValue([{ name: "repo-a" }]) };
    const logger = makeLogger();
    const service = new LinearPollService(
      linearClient as never,
      runRepo as never,
      {} as never,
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

  it("searches per matching repo filter and excludes issues that already have an active run", async () => {
    const issueA = makeIssue({ id: "a" });
    const issueB = makeIssue({ id: "b" });
    const linearClient = {
      searchIssues: vi.fn().mockImplementation((filter: { projectName?: string }) => {
        if (filter.projectName === "Core") return Promise.resolve([issueA, issueB]);
        return Promise.resolve([]);
      }),
    };
    const runRepo = {
      findActiveByIssueId: vi.fn().mockImplementation((id: string) =>
        Promise.resolve(id === "b" ? { id: "run-1" } : null),
      ),
    };
    const repoRegistry = {
      listRepos: vi.fn().mockReturnValue([
        { name: "repo-a", linearProject: "Core" },
        { name: "repo-b" }, // not configured for polling: no linearProject, no assigneeMe
      ]),
    };
    const service = new LinearPollService(
      linearClient as never,
      runRepo as never,
      {} as never,
      repoRegistry as never,
      makeLogger() as never,
    );

    const result = await service.discoverPendingIssues();

    expect(result.map((i) => i.id)).toEqual(["a"]);
    expect(linearClient.searchIssues).toHaveBeenCalledTimes(1);
    expect(linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: "Core",
      assigneeMe: undefined,
      team: undefined,
      state: "Todo",
    });
  });

  it("deduplicates issues seen across multiple filters", async () => {
    const shared = makeIssue({ id: "shared" });
    const linearClient = { searchIssues: vi.fn().mockResolvedValue([shared]) };
    const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
    const repoRegistry = {
      listRepos: vi.fn().mockReturnValue([
        { name: "repo-a", linearProject: "Core" },
        { name: "repo-b", assigneeMe: true, linearTeam: "PRY" },
      ]),
    };
    const service = new LinearPollService(
      linearClient as never,
      runRepo as never,
      {} as never,
      repoRegistry as never,
      makeLogger() as never,
    );

    const result = await service.discoverPendingIssues();

    expect(result).toHaveLength(1);
    expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue without an existing active run", async () => {
    const orchestrator = { startRun: vi.fn().mockResolvedValue({}) };
    const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
    const service = new LinearPollService(
      {} as never,
      runRepo as never,
      orchestrator as never,
      {} as never,
      makeLogger() as never,
    );

    const result = await service.startRunsForIssues(["a", "b"]);

    expect(result).toEqual({ started: ["a", "b"], skipped: [] });
    expect(orchestrator.startRun).toHaveBeenCalledTimes(2);
  });

  it("skips issues that already have an active run", async () => {
    const orchestrator = { startRun: vi.fn() };
    const runRepo = {
      findActiveByIssueId: vi.fn().mockImplementation((id: string) =>
        Promise.resolve(id === "a" ? { id: "run-1" } : null),
      ),
    };
    const service = new LinearPollService(
      {} as never,
      runRepo as never,
      orchestrator as never,
      {} as never,
      makeLogger() as never,
    );

    const result = await service.startRunsForIssues(["a", "b"]);

    expect(result).toEqual({ started: ["b"], skipped: ["a"] });
    expect(orchestrator.startRun).toHaveBeenCalledTimes(1);
    expect(orchestrator.startRun).toHaveBeenCalledWith("b");
  });

  it("catches a startRun failure, logs it, and records the issue as skipped rather than throwing", async () => {
    const orchestrator = { startRun: vi.fn().mockRejectedValue(new Error("boom")) };
    const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
    const logger = makeLogger();
    const service = new LinearPollService(
      {} as never,
      runRepo as never,
      orchestrator as never,
      {} as never,
      logger as never,
    );

    const result = await service.startRunsForIssues(["a"]);

    expect(result).toEqual({ started: [], skipped: ["a"] });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "a", error: "boom" }),
      "Failed to start run for issue",
    );
  });
});
