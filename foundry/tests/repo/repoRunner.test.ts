import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

describe("RepoRunner", () => {
  let base: string;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  describe("ensureWorkingDirectory", () => {
    it("creates the directory and sanitizes unsafe characters in the branch name", () => {
      const logger = makeLogger();
      const runner = new RepoRunner(logger as never);

      const dir = runner.ensureWorkingDirectory(base, "feature/LIN-1 fix:bug");

      expect(existsSync(dir)).toBe(true);
      expect(dir).toBe(join(base, "feature_LIN-1_fix_bug"));
      expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
    });

    it("does not log or fail when the directory already exists", () => {
      const logger = makeLogger();
      const runner = new RepoRunner(logger as never);

      const first = runner.ensureWorkingDirectory(base, "ai/run-1");
      logger.info.mockClear();
      const second = runner.ensureWorkingDirectory(base, "ai/run-1");

      expect(second).toBe(first);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("resolveRepoPath", () => {
    it("creates the base path if missing and returns the resolved absolute path", () => {
      const logger = makeLogger();
      const runner = new RepoRunner(logger as never);
      const newPath = join(base, "nested", "repo");

      const dir = runner.resolveRepoPath(newPath);

      expect(existsSync(dir)).toBe(true);
      expect(dir).toBe(newPath);
      expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");
    });

    it("does not log when the path already exists", () => {
      const logger = makeLogger();
      const runner = new RepoRunner(logger as never);

      runner.resolveRepoPath(base);

      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});
