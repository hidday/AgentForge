import { describe, it, expect, vi, afterEach } from "vitest";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("RepoRunner.ensureWorkingDirectory", () => {
  it("creates the directory and sanitizes the branch name when it does not exist", () => {
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);
    const base = makeTempDir("repoRunner-ensure-");

    const result = runner.ensureWorkingDirectory(base, "feature/foo bar#1");

    expect(result).toBe(join(base, "feature_foo_bar_1"));
    expect(existsSync(result)).toBe(true);
    expect(statSync(result).isDirectory()).toBe(true);
    expect(logger.info).toHaveBeenCalledWith({ dir: result }, "Created working directory");
  });

  it("does not log or recreate when the directory already exists", () => {
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);
    const base = makeTempDir("repoRunner-exists-");

    const first = runner.ensureWorkingDirectory(base, "my-branch");
    logger.info.mockClear();
    const second = runner.ensureWorkingDirectory(base, "my-branch");

    expect(second).toBe(first);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("keeps alphanumeric, hyphen and underscore characters unchanged", () => {
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);
    const base = makeTempDir("repoRunner-chars-");

    const result = runner.ensureWorkingDirectory(base, "safe-branch_name123");

    expect(result).toBe(join(base, "safe-branch_name123"));
  });
});

describe("RepoRunner.resolveRepoPath", () => {
  it("creates the base path and logs when it does not exist", () => {
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);
    const base = makeTempDir("repoRunner-resolve-parent-");
    const target = join(base, "nested", "repo-base");

    const result = runner.resolveRepoPath(target);

    expect(result).toBe(target);
    expect(existsSync(target)).toBe(true);
    expect(logger.info).toHaveBeenCalledWith({ dir: target }, "Created repo base path");
  });

  it("returns the resolved path without logging when it already exists", () => {
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);
    const base = makeTempDir("repoRunner-resolve-existing-");

    const result = runner.resolveRepoPath(base);

    expect(result).toBe(resolve(base));
    expect(logger.info).not.toHaveBeenCalled();
  });
});
