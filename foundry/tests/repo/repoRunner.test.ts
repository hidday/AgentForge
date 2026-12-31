import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RepoRunner } from "../../src/repo/repoRunner.js";

describe("RepoRunner", () => {
  let baseDir: string;
  let logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
    logger = { info: vi.fn(), warn: vi.fn() };
  });

  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  describe("ensureWorkingDirectory", () => {
    it("creates the directory and sanitizes unsafe characters in the branch name", () => {
      const runner = new RepoRunner(logger as never);
      const dir = runner.ensureWorkingDirectory(baseDir, "feature/weird branch!name");

      expect(existsSync(dir)).toBe(true);
      expect(dir).not.toContain("/weird branch!name");
      expect(dir.endsWith("feature_weird_branch_name")).toBe(true);
      expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
    });

    it("does not log again when the directory already exists", () => {
      const runner = new RepoRunner(logger as never);
      const dir1 = runner.ensureWorkingDirectory(baseDir, "main");
      logger.info.mockClear();
      const dir2 = runner.ensureWorkingDirectory(baseDir, "main");

      expect(dir1).toBe(dir2);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("resolveRepoPath", () => {
    it("creates the base path if missing and returns its resolved absolute path", () => {
      const runner = new RepoRunner(logger as never);
      const target = join(baseDir, "nested", "repo-root");

      const resolved = runner.resolveRepoPath(target);

      expect(existsSync(target)).toBe(true);
      expect(resolved).toBe(target);
      expect(logger.info).toHaveBeenCalledWith({ dir: target }, "Created repo base path");
    });

    it("does not re-create or log when the path already exists", () => {
      const runner = new RepoRunner(logger as never);
      runner.resolveRepoPath(baseDir);
      logger.info.mockClear();

      const resolved = runner.resolveRepoPath(baseDir);

      expect(resolved).toBe(baseDir);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});
