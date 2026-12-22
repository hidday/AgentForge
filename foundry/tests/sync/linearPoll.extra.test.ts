import { describe, it, expect, vi } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function buildService() {
  const linearClient = { searchIssues: vi.fn() };
  const runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
  const orchestrator = { startRun: vi.fn() };
  const repoRegistry = { listRepos: vi.fn().mockReturnValue([]) };
  const logger = makeLogger();

  const svc = new LinearPollService(
    linearClient as never,
    runRepo as never,
    orchestrator as never,
    repoRegistry as never,
    logger,
  );

  return { svc, orchestrator, logger };
}

describe("LinearPollService.startRunsForIssues - non-Error rejection", () => {
  it("stringifies a non-Error rejection from startRun and still records the issue as skipped", async () => {
    const { svc, orchestrator, logger } = buildService();
    orchestrator.startRun.mockRejectedValue("transient failure, not an Error instance");

    const result = await svc.startRunsForIssues(["LIN-1"]);

    expect(result.skipped).toEqual(["LIN-1"]);
    expect(result.started).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        issueId: "LIN-1",
        error: "transient failure, not an Error instance",
      }),
      "Failed to start run for issue",
    );
  });
});
