import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

let base: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("RepoRunner.ensureWorkingDirectory", () => {
  it("creates the directory when it doesn't exist and sanitizes the branch name into a path segment", () => {
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.ensureWorkingDirectory(base, "feature/my-branch!@#");

    expect(dir).toBe(resolve(base, "feature_my-branch___"));
    expect(existsSync(dir)).toBe(true);
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
  });

  it("does not log or re-create the directory when it already exists", () => {
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const first = runner.ensureWorkingDirectory(base, "my-branch");
    logger.info.mockClear();
    const second = runner.ensureWorkingDirectory(base, "my-branch");

    expect(second).toBe(first);
    expect(logger.info).not.toHaveBeenCalled();
  });
});

describe("RepoRunner.resolveRepoPath", () => {
  it("creates the repo base path when missing and returns the resolved absolute path", () => {
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);
    const target = join(base, "nested", "repo-base");

    const dir = runner.resolveRepoPath(target);

    expect(dir).toBe(resolve(target));
    expect(existsSync(dir)).toBe(true);
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");
  });

  it("does not log when the repo base path already exists", () => {
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    runner.resolveRepoPath(base);
    logger.info.mockClear();
    const dir = runner.resolveRepoPath(base);

    expect(dir).toBe(resolve(base));
    expect(logger.info).not.toHaveBeenCalled();
  });
});
