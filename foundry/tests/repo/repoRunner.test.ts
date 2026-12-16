import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

describe("RepoRunner", () => {
  let baseDir: string;
  let logger: ReturnType<typeof makeMockLogger>;
  let runner: RepoRunner;

  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
    logger = makeMockLogger();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runner = new RepoRunner(logger as any);
  });

  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  describe("ensureWorkingDirectory", () => {
    it("creates the directory and logs when it does not yet exist", () => {
      const dir = runner.ensureWorkingDirectory(baseDir, "feature-branch");

      expect(dir).toBe(resolve(baseDir, "feature-branch"));
      expect(existsSync(dir)).toBe(true);
      expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
    });

    it("sanitizes slashes and other unsafe characters in the branch name", () => {
      const dir = runner.ensureWorkingDirectory(baseDir, "feat/foo bar!@#");

      expect(dir).toBe(resolve(baseDir, "feat_foo_bar___"));
      expect(existsSync(dir)).toBe(true);
    });

    it("does not recreate or log when the directory already exists", () => {
      const expected = resolve(baseDir, "existing-branch");
      mkdirSync(expected, { recursive: true });

      const dir = runner.ensureWorkingDirectory(baseDir, "existing-branch");

      expect(dir).toBe(expected);
      expect(logger.info).not.toHaveBeenCalled();
    });

    it("creates nested directories recursively", () => {
      const dir = runner.ensureWorkingDirectory(join(baseDir, "nested", "deep"), "a-branch");

      expect(existsSync(dir)).toBe(true);
    });
  });

  describe("resolveRepoPath", () => {
    it("creates the base path and logs when it does not yet exist", () => {
      const target = join(baseDir, "repo-root");

      const dir = runner.resolveRepoPath(target);

      expect(dir).toBe(resolve(target));
      expect(existsSync(dir)).toBe(true);
      expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");
    });

    it("does not recreate or log when the base path already exists", () => {
      const dir = runner.resolveRepoPath(baseDir);

      expect(dir).toBe(resolve(baseDir));
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});
