import { describe, it, expect, vi, beforeEach } from "vitest";

const fsState = {
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
};

vi.mock("node:fs", () => ({
  existsSync: fsState.existsSync,
  mkdirSync: fsState.mkdirSync,
}));

const { RepoRunner } = await import("../../src/repo/repoRunner.js");

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RepoRunner.ensureWorkingDirectory", () => {
  it("creates the directory when it does not exist, sanitizing the branch name for the filesystem", () => {
    fsState.existsSync.mockReturnValue(false);
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.ensureWorkingDirectory("/repos", "feature/add thing!");

    expect(dir.endsWith("feature_add_thing_")).toBe(true);
    expect(fsState.mkdirSync).toHaveBeenCalledWith(dir, { recursive: true });
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
  });

  it("does not create the directory when it already exists", () => {
    fsState.existsSync.mockReturnValue(true);
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    runner.ensureWorkingDirectory("/repos", "ai/run-1");

    expect(fsState.mkdirSync).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });
});

describe("RepoRunner.resolveRepoPath", () => {
  it("creates the base path when missing and returns its resolved form", () => {
    fsState.existsSync.mockReturnValue(false);
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.resolveRepoPath("/repos/base");

    expect(fsState.mkdirSync).toHaveBeenCalledWith(dir, { recursive: true });
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");
  });

  it("does not attempt to create an already-existing base path", () => {
    fsState.existsSync.mockReturnValue(true);
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    runner.resolveRepoPath("/repos/base");

    expect(fsState.mkdirSync).not.toHaveBeenCalled();
  });
});
