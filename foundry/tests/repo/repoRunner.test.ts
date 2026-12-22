import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "repoRunner-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("RepoRunner.ensureWorkingDirectory", () => {
  it("creates the directory when it does not exist, sanitizing the branch name, and logs it", () => {
    const base = makeTempDir();
    const logger = makeLogger();
    const runner = new RepoRunner(logger);

    const dir = runner.ensureWorkingDirectory(base, "feature/my branch!");

    expect(existsSync(dir)).toBe(true);
    expect(dir).toBe(join(base, "feature_my_branch_"));
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
  });

  it("does not recreate or re-log when the directory already exists", () => {
    const base = makeTempDir();
    const logger = makeLogger();
    const runner = new RepoRunner(logger);

    const first = runner.ensureWorkingDirectory(base, "ai/run-1");
    logger.info.mockClear();
    const second = runner.ensureWorkingDirectory(base, "ai/run-1");

    expect(second).toBe(first);
    expect(logger.info).not.toHaveBeenCalled();
  });
});

describe("RepoRunner.resolveRepoPath", () => {
  it("creates the base path when missing and logs it", () => {
    const base = join(makeTempDir(), "nested", "repo-base");
    const logger = makeLogger();
    const runner = new RepoRunner(logger);

    const dir = runner.resolveRepoPath(base);

    expect(existsSync(dir)).toBe(true);
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");
  });

  it("does not re-log when the path already exists", () => {
    const base = makeTempDir();
    const logger = makeLogger();
    const runner = new RepoRunner(logger);

    runner.resolveRepoPath(base);
    logger.info.mockClear();
    runner.resolveRepoPath(base);

    expect(logger.info).not.toHaveBeenCalled();
  });
});
