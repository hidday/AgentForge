import { describe, it, expect, vi, afterEach } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

describe("RepoRunner.ensureWorkingDirectory", () => {
  let base: string;

  afterEach(() => {
    if (base) rmSync(base, { recursive: true, force: true });
  });

  it("creates the directory when it does not exist, sanitizing the branch name", () => {
    base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.ensureWorkingDirectory(base, "feature/weird branch!@#");

    expect(existsSync(dir)).toBe(true);
    expect(dir).toBe(join(base, "feature_weird_branch___"));
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
  });

  it("does not log or re-create when the directory already exists", () => {
    base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const first = runner.ensureWorkingDirectory(base, "main");
    logger.info.mockClear();
    const second = runner.ensureWorkingDirectory(base, "main");

    expect(second).toBe(first);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("preserves alphanumerics, hyphens and underscores unchanged", () => {
    base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.ensureWorkingDirectory(base, "feature-123_abc");

    expect(dir).toBe(join(base, "feature-123_abc"));
  });
});

describe("RepoRunner.resolveRepoPath", () => {
  let base: string;

  afterEach(() => {
    if (base) rmSync(base, { recursive: true, force: true });
  });

  it("returns the resolved absolute path and creates it if missing", () => {
    const parent = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
    base = join(parent, "nested", "repo-base");
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.resolveRepoPath(base);

    expect(existsSync(dir)).toBe(true);
    expect(dir).toBe(base);
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");

    rmSync(parent, { recursive: true, force: true });
  });

  it("does not log when the path already exists", () => {
    base = mkdtempSync(join(tmpdir(), "repo-runner-test-"));
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    runner.resolveRepoPath(base);

    expect(logger.info).not.toHaveBeenCalled();
  });
});
