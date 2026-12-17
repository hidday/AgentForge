import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Logger } from "../../src/utils/logger.js";

const fsMocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
}));

vi.mock("node:fs", () => fsMocks);

import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as Logger;
}

describe("RepoRunner", () => {
  let logger: Logger;
  let runner: RepoRunner;

  beforeEach(() => {
    fsMocks.existsSync.mockReset();
    fsMocks.mkdirSync.mockReset();
    logger = makeLogger();
    runner = new RepoRunner(logger);
  });

  describe("ensureWorkingDirectory", () => {
    it("creates the directory and logs when it does not exist", () => {
      fsMocks.existsSync.mockReturnValue(false);

      const dir = runner.ensureWorkingDirectory("/base", "feature/my-branch");

      expect(dir).toBe("/base/feature_my-branch");
      expect(fsMocks.mkdirSync).toHaveBeenCalledWith("/base/feature_my-branch", {
        recursive: true,
      });
      expect(logger.info).toHaveBeenCalledWith(
        { dir: "/base/feature_my-branch" },
        "Created working directory",
      );
    });

    it("does not create the directory again when it already exists", () => {
      fsMocks.existsSync.mockReturnValue(true);

      const dir = runner.ensureWorkingDirectory("/base", "main");

      expect(dir).toBe("/base/main");
      expect(fsMocks.mkdirSync).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("sanitizes characters outside [a-zA-Z0-9_-] in the branch name", () => {
      fsMocks.existsSync.mockReturnValue(true);

      const dir = runner.ensureWorkingDirectory("/base", "team/ai:lin-1!");

      expect(dir).toBe("/base/team_ai_lin-1_");
    });
  });

  describe("resolveRepoPath", () => {
    it("creates the base path and logs when it does not exist", () => {
      fsMocks.existsSync.mockReturnValue(false);

      const dir = runner.resolveRepoPath("/repos/root");

      expect(dir).toBe("/repos/root");
      expect(fsMocks.mkdirSync).toHaveBeenCalledWith("/repos/root", { recursive: true });
      expect(logger.info).toHaveBeenCalledWith({ dir: "/repos/root" }, "Created repo base path");
    });

    it("does not create the base path again when it already exists", () => {
      fsMocks.existsSync.mockReturnValue(true);

      const dir = runner.resolveRepoPath("/repos/root");

      expect(dir).toBe("/repos/root");
      expect(fsMocks.mkdirSync).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});
