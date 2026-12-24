import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearIssue } from "../../src/linear/linearClient.js";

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

function makeRepoEntry(overrides: Record<string, unknown> = {}) {
  return {
    name: "repo-a",
    directory: "repo-a",
    defaultBranch: "main",
    allowedPaths: [],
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

function makeDeps() {
  return {
    linearClient: { searchIssues: vi.fn().mockResolvedValue([]) },
    runRepo: { findActiveByIssueId: vi.fn().mockResolvedValue(null) },
    orchestrator: { startRun: vi.fn().mockResolvedValue(undefined) },
    repoRegistry: { listRepos: vi.fn().mockReturnValue([]) },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  };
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
  it("warns and returns no candidates when no repo has linearProject or assigneeMe configured", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([makeRepoEntry()]);
    const svc = makeService(deps);

    const result = await svc.discoverPendingIssues();

    expect(result).toEqual([]);
    expect(deps.logger.warn).toHaveBeenCalledWith(
      "No Linear projects or assigneeMe repos configured in repo registry",
    );
    expect(deps.linearClient.searchIssues).not.toHaveBeenCalled();
  });

  it("builds one search filter per repo with a linearProject or assigneeMe, in the Todo state", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "proj-repo", linearProject: "Alpha" }),
      makeRepoEntry({ name: "team-repo", assigneeMe: true, linearTeam: "Team B" }),
      makeRepoEntry({ name: "unrelated" }),
    ]);
    const svc = makeService(deps);

    await svc.discoverPendingIssues();

    expect(deps.linearClient.searchIssues).toHaveBeenCalledTimes(2);
    expect(deps.linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: "Alpha",
      assigneeMe: undefined,
      team: undefined,
      state: "Todo",
    });
    expect(deps.linearClient.searchIssues).toHaveBeenCalledWith({
      projectName: undefined,
      assigneeMe: true,
      team: "Team B",
      state: "Todo",
    });
  });

  it("excludes issues that already have an active run", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([makeRepoEntry({ linearProject: "Alpha" })]);
    deps.linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "i1" }), makeIssue({ id: "i2" })]);
    deps.runRepo.findActiveByIssueId.mockImplementation((id: string) =>
      Promise.resolve(id === "i1" ? { id: "run-1" } : null),
    );
    const svc = makeService(deps);

    const result = await svc.discoverPendingIssues();

    expect(result.map((i) => i.id)).toEqual(["i2"]);
  });

  it("de-duplicates an issue returned by multiple overlapping filters", async () => {
    const deps = makeDeps();
    deps.repoRegistry.listRepos.mockReturnValue([
      makeRepoEntry({ name: "a", linearProject: "Alpha" }),
      makeRepoEntry({ name: "b", assigneeMe: true }),
    ]);
    deps.linearClient.searchIssues.mockResolvedValue([makeIssue({ id: "shared" })]);
    const svc = makeService(deps);

    const result = await svc.discoverPendingIssues();

    expect(result).toHaveLength(1);
  });
});

describe("LinearPollService.startRunsForIssues", () => {
  it("starts a run for each issue with no existing active run", async () => {
    const deps = makeDeps();
    const svc = makeService(deps);

    const result = await svc.startRunsForIssues(["i1", "i2"]);

    expect(result).toEqual({ started: ["i1", "i2"], skipped: [] });
    expect(deps.orchestrator.startRun).toHaveBeenCalledTimes(2);
  });

  it("skips an issue that already has an active run without starting a new one", async () => {
    const deps = makeDeps();
    deps.runRepo.findActiveByIssueId.mockImplementation((id: string) =>
      Promise.resolve(id === "i1" ? { id: "run-1" } : null),
    );
    const svc = makeService(deps);

    const result = await svc.startRunsForIssues(["i1", "i2"]);

    expect(result).toEqual({ started: ["i2"], skipped: ["i1"] });
    expect(deps.orchestrator.startRun).toHaveBeenCalledTimes(1);
    expect(deps.orchestrator.startRun).toHaveBeenCalledWith("i2");
  });

  it("skips and logs an issue whose startRun throws, without aborting the rest of the batch", async () => {
    const deps = makeDeps();
    deps.orchestrator.startRun.mockImplementation((id: string) =>
      id === "i1" ? Promise.reject(new Error("boom")) : Promise.resolve(undefined),
    );
    const svc = makeService(deps);

    const result = await svc.startRunsForIssues(["i1", "i2"]);

    expect(result).toEqual({ started: ["i2"], skipped: ["i1"] });
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "i1", error: "boom" }),
      "Failed to start run for issue",
    );
  });
});
