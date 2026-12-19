import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolve } from "node:path";
import { RepoRunner } from "../../src/repo/repoRunner.js";

const fsMocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    existsSync: fsMocks.existsSync,
    mkdirSync: fsMocks.mkdirSync,
  };
});

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

beforeEach(() => {
  fsMocks.existsSync.mockReset();
  fsMocks.mkdirSync.mockReset();
});

describe("RepoRunner.ensureWorkingDirectory", () => {
  it("creates and logs the directory when it does not exist", () => {
    fsMocks.existsSync.mockReturnValue(false);
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.ensureWorkingDirectory("/base", "ai/feature-1");

    expect(dir).toBe(resolve("/base", "ai_feature-1"));
    expect(fsMocks.mkdirSync).toHaveBeenCalledWith(dir, { recursive: true });
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created working directory");
  });

  it("does not create the directory when it already exists", () => {
    fsMocks.existsSync.mockReturnValue(true);
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.ensureWorkingDirectory("/base", "ai/feature-1");

    expect(dir).toBe(resolve("/base", "ai_feature-1"));
    expect(fsMocks.mkdirSync).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("sanitizes unsafe characters out of the branch name", () => {
    fsMocks.existsSync.mockReturnValue(true);
    const runner = new RepoRunner(makeLogger() as never);

    const dir = runner.ensureWorkingDirectory("/base", "ai/feature:weird*name");

    expect(dir).toBe(resolve("/base", "ai_feature_weird_name"));
  });
});

describe("RepoRunner.resolveRepoPath", () => {
  it("creates and logs the base path when it does not exist", () => {
    fsMocks.existsSync.mockReturnValue(false);
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    const dir = runner.resolveRepoPath("/base/repos");

    expect(dir).toBe(resolve("/base/repos"));
    expect(fsMocks.mkdirSync).toHaveBeenCalledWith(dir, { recursive: true });
    expect(logger.info).toHaveBeenCalledWith({ dir }, "Created repo base path");
  });

  it("does not create the base path when it already exists", () => {
    fsMocks.existsSync.mockReturnValue(true);
    const logger = makeLogger();
    const runner = new RepoRunner(logger as never);

    runner.resolveRepoPath("/base/repos");

    expect(fsMocks.mkdirSync).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });
});
