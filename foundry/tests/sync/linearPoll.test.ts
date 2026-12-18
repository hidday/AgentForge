import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearClient, LinearIssue } from "../../src/linear/linearClient.js";
import type { RunRepository } from "../../src/orchestrator/runRepository.js";
import type { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import type { RepoRegistry } from "../../src/config/repoRegistry.js";

function makeIssue(id: string, overrides: Partial<LinearIssue> = {}): LinearIssue {
  return {
    id,
    identifier: `LIN-${id}`,
    title: `Issue ${id}`,
    description: "",
    branchName: `ai/${id}`,
    state: "Todo",
    labels: [],
    priority: 2,
    ...overrides,
  };
}

function makeLogger() {
  return { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as import("../../src/utils/logger.js").Logger;
}

describe("LinearPollService", () => {
  let linearClient: { searchIssues: ReturnType<typeof vi.fn> };
  let runRepo: { findActiveByIssueId: ReturnType<typeof vi.fn> };
  let orchestrator: { startRun: ReturnType<typeof vi.fn> };
  let repoRegistry: { listRepos: ReturnType<typeof vi.fn> };
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    linearClient = { searchIssues: vi.fn() };
    runRepo = { findActiveByIssueId: vi.fn() };
    orchestrator = { startRun: vi.fn() };
    repoRegistry = { listRepos: vi.fn() };
    logger = makeLogger();
  });

  function service() {
    return new LinearPollService(
      linearClient as unknown as LinearClient,
      runRepo as unknown as RunRepository,
      orchestrator as unknown as OrchestratorService,
      repoRegistry as unknown as RepoRegistry,
      logger,
    );
  }

  describe("discoverPendingIssues", () => {
    it("returns [] and warns when no repo has a linearProject or assigneeMe configured", async () => {
      repoRegistry.listRepos.mockReturnValue([{ name: "repo-a", linearProject: undefined, assigneeMe: undefined }]);
      const result = await service().discoverPendingIssues();
      expect(result).toEqual([]);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(linearClient.searchIssues).not.toHaveBeenCalled();
    });

    it("builds one filter per matching repo and skips issues that already have an active run", async () => {
      repoRegistry.listRepos.mockReturnValue([
        { name: "repo-a", linearProject: "Project A", linearTeam: "TEAM" },
        { name: "repo-b", assigneeMe: true, linearTeam: "TEAM-B" },
        { name: "repo-c" },
      ]);
      const issueActive = makeIssue("active-1");
      const issuePending = makeIssue("pending-1");
      linearClient.searchIssues
        .mockResolvedValueOnce([issueActive, issuePending])
        .mockResolvedValueOnce([]);
      runRepo.findActiveByIssueId.mockImplementation((id: string) =>
        Promise.resolve(id === "active-1" ? { id: "run-1" } : null),
      );

      const result = await service().discoverPendingIssues();

      expect(linearClient.searchIssues).toHaveBeenCalledTimes(2);
      expect(linearClient.searchIssues).toHaveBeenNthCalledWith(1, {
        projectName: "Project A",
        assigneeMe: undefined,
        team: "TEAM",
        state: "Todo",
      });
      expect(linearClient.searchIssues).toHaveBeenNthCalledWith(2, {
        projectName: undefined,
        assigneeMe: true,
        team: "TEAM-B",
        state: "Todo",
      });
      expect(result).toEqual([issuePending]);
    });

    it("de-duplicates issues seen via multiple filters", async () => {
      repoRegistry.listRepos.mockReturnValue([
        { name: "repo-a", linearProject: "Project A" },
        { name: "repo-b", linearProject: "Project B" },
      ]);
      const shared = makeIssue("shared-1");
      linearClient.searchIssues.mockResolvedValueOnce([shared]).mockResolvedValueOnce([shared]);
      runRepo.findActiveByIssueId.mockResolvedValue(null);

      const result = await service().discoverPendingIssues();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("shared-1");
    });
  });

  describe("startRunsForIssues", () => {
    it("starts a run for each issue without an active run, and reports started/skipped", async () => {
      runRepo.findActiveByIssueId.mockImplementation((id: string) =>
        Promise.resolve(id === "already-active" ? { id: "run-existing" } : null),
      );
      orchestrator.startRun.mockResolvedValue(undefined);

      const result = await service().startRunsForIssues(["new-1", "already-active", "new-2"]);

      expect(result.started).toEqual(["new-1", "new-2"]);
      expect(result.skipped).toEqual(["already-active"]);
      expect(orchestrator.startRun).toHaveBeenCalledTimes(2);
      expect(orchestrator.startRun).toHaveBeenCalledWith("new-1");
      expect(orchestrator.startRun).toHaveBeenCalledWith("new-2");
    });

    it("skips an issue and logs an error when startRun throws, without aborting the batch", async () => {
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      orchestrator.startRun
        .mockRejectedValueOnce(new Error("policy violation"))
        .mockResolvedValueOnce(undefined);

      const result = await service().startRunsForIssues(["bad-1", "good-1"]);

      expect(result.started).toEqual(["good-1"]);
      expect(result.skipped).toEqual(["bad-1"]);
      expect(logger.error).toHaveBeenCalledTimes(1);
      const [meta] = logger.error.mock.calls[0];
      expect(meta).toMatchObject({ issueId: "bad-1", error: "policy violation" });
    });

    it("returns empty started/skipped arrays for an empty input", async () => {
      const result = await service().startRunsForIssues([]);
      expect(result).toEqual({ started: [], skipped: [] });
      expect(orchestrator.startRun).not.toHaveBeenCalled();
    });
  });
});
