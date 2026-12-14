import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe("RepoRunner", () => {
  let base: string;

  afterEach(() => {
    if (base) rmSync(base, { recursive: true, force: true });
  });

  describe("ensureWorkingDirectory", () => {
    it("creates the sanitized directory and logs when it does not yet exist", () => {
      base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
      const logger = makeLogger();
      const runner = new RepoRunner(logger);
      const dir = runner.ensureWorkingDirectory(base, "feature/my-branch!!");
      expect(existsSync(dir)).toBe(true);
      expect(dir).toBe(join(base, "feature_my-branch__"));
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ dir }),
        "Created working directory",
      );
    });

    it("does not recreate or re-log when the directory already exists", () => {
      base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
      const logger = makeLogger();
      const runner = new RepoRunner(logger);
      const first = runner.ensureWorkingDirectory(base, "main");
      logger.info.mockClear();
      const second = runner.ensureWorkingDirectory(base, "main");
      expect(second).toBe(first);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe("resolveRepoPath", () => {
    it("creates the base path and logs when it does not yet exist", () => {
      base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
      const target = join(base, "nested", "repo-base");
      const logger = makeLogger();
      const runner = new RepoRunner(logger);
      const dir = runner.resolveRepoPath(target);
      expect(existsSync(dir)).toBe(true);
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ dir: target }),
        "Created repo base path",
      );
    });

    it("returns the resolved path without logging when it already exists", () => {
      base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
      const logger = makeLogger();
      const runner = new RepoRunner(logger);
      const dir = runner.resolveRepoPath(base);
      expect(dir).toBe(base);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});
