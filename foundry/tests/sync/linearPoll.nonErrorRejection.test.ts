import { describe, it, expect, vi, beforeEach } from "vitest";
import { LinearPollService } from "../../src/sync/linearPoll.js";
import type { LinearClient } from "../../src/linear/linearClient.js";
import type { RunRepository } from "../../src/orchestrator/runRepository.js";
import type { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import type { RepoRegistry } from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as import("../../src/utils/logger.js").Logger;
}

describe("LinearPollService.startRunsForIssues — non-Error rejection", () => {
  let runRepo: { findActiveByIssueId: ReturnType<typeof vi.fn> };
  let orchestrator: { startRun: ReturnType<typeof vi.fn> };
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    runRepo = { findActiveByIssueId: vi.fn().mockResolvedValue(null) };
    orchestrator = { startRun: vi.fn() };
    logger = makeLogger();
  });

  it("stringifies a non-Error rejection when logging the skipped issue", async () => {
    orchestrator.startRun.mockRejectedValue("connection reset");
    const service = new LinearPollService(
      {} as unknown as LinearClient,
      runRepo as unknown as RunRepository,
      orchestrator as unknown as OrchestratorService,
      { listRepos: vi.fn() } as unknown as RepoRegistry,
      logger,
    );

    const result = await service.startRunsForIssues(["bad-1"]);

    expect(result.skipped).toEqual(["bad-1"]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "bad-1", error: "connection reset" }),
      "Failed to start run for issue",
    );
  });
});
