import { describe, it, expect, vi, beforeEach } from "vitest";

const existsSync = vi.fn();
const mkdirSync = vi.fn();

vi.mock("node:fs", () => ({
  existsSync: (...args: unknown[]) => existsSync(...args),
  mkdirSync: (...args: unknown[]) => mkdirSync(...args),
}));

import { RepoRunner } from "../../src/repo/repoRunner.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

describe("RepoRunner.ensureWorkingDirectory", () => {
  beforeEach(() => {
    existsSync.mockReset();
    mkdirSync.mockReset();
  });

  it("creates the directory and logs when it does not already exist", () => {
    existsSync.mockReturnValue(false);
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.ensureWorkingDirectory("/work", "feature/my-branch");

    expect(mkdirSync).toHaveBeenCalledWith(dir, { recursive: true });
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
    expect(dir).toContain("feature_my-branch");
  });

  it("sanitizes unsafe characters out of the branch name", () => {
    existsSync.mockReturnValue(true);
    const runner = new RepoRunner(makeMockLogger() as never);

    const dir = runner.ensureWorkingDirectory("/work", "feature/../../etc passwd!");

    expect(dir).not.toMatch(/[^\w/-]/);
  });

  it("skips directory creation and logging when the directory already exists", () => {
    existsSync.mockReturnValue(true);
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);

    runner.ensureWorkingDirectory("/work", "existing-branch");

    expect(mkdirSync).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });
});

describe("RepoRunner.resolveRepoPath", () => {
  beforeEach(() => {
    existsSync.mockReset();
    mkdirSync.mockReset();
  });

  it("creates the base path and logs when it does not already exist", () => {
    existsSync.mockReturnValue(false);
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.resolveRepoPath("/work/base");

    expect(mkdirSync).toHaveBeenCalledWith(dir, { recursive: true });
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");
  });

  it("does nothing when the base path already exists", () => {
    existsSync.mockReturnValue(true);
    const logger = makeMockLogger();
    const runner = new RepoRunner(logger as never);

    runner.resolveRepoPath("/work/base");

    expect(mkdirSync).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });
});
