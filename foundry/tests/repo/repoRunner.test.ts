import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as import(
    "../../src/utils/logger.js"
  ).Logger;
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
    it("creates and returns the directory when it does not exist, sanitizing the branch name", () => {
      const logger = makeLogger();
      const runner = new RepoRunner(logger);

      const dir = runner.ensureWorkingDirectory(base, "feature/my branch!");

      const expected = resolve(base, "feature_my_branch_");
      expect(dir).toBe(expected);
      expect(existsSync(dir)).toBe(true);
      expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
    });

    it("does not re-create or log again when the directory already exists", () => {
      const logger = makeLogger();
      const runner = new RepoRunner(logger);

      runner.ensureWorkingDirectory(base, "ai/run-1");
      logger.info.mockClear();
      const dir = runner.ensureWorkingDirectory(base, "ai/run-1");

      expect(existsSync(dir)).toBe(true);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("resolveRepoPath", () => {
    it("creates and returns the resolved base path when missing", () => {
      const logger = makeLogger();
      const runner = new RepoRunner(logger);
      const target = join(base, "nested", "repo");

      const dir = runner.resolveRepoPath(target);

      expect(dir).toBe(resolve(target));
      expect(existsSync(dir)).toBe(true);
      expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");
    });

    it("does not log when the path already exists", () => {
      const logger = makeLogger();
      const runner = new RepoRunner(logger);

      runner.resolveRepoPath(base);

      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});
