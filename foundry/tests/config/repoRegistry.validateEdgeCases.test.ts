import { describe, it, expect, vi, afterEach } from "vitest";
import { join } from "node:path";

const state = vi.hoisted(() => ({
  statSyncOverride: null as
    | ((path: unknown) => { isDirectory(): boolean; isFile(): boolean } | undefined)
    | null,
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    statSync: (path: Parameters<typeof actual.statSync>[0], ...rest: unknown[]) => {
      const override = state.statSyncOverride?.(path);
      if (override) return override;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (actual.statSync as any)(path, ...rest);
    },
  };
});

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { RepoRegistry, type RepoEntry } from "../../src/config/repoRegistry.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-a",
    directory: "repo-a",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [".github/"],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  state.statSyncOverride = null;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("RepoRegistry.validateWorkingDirectory defensive branches", () => {
  it("throws when the .git entry is neither a directory nor a regular file", () => {
    const dir = makeTempDir("repoRegistry-git-weird-");
    const gitDir = join(dir, ".git");
    writeFileSync(gitDir, "placeholder");

    state.statSyncOverride = (path) =>
      path === gitDir ? { isDirectory: () => false, isFile: () => false } : undefined;

    const logger = makeMockLogger();
    const registry = new RepoRegistry(
      "/base",
      { repos: [makeEntry()], defaultRepo: "repo-a" },
      logger as never,
    );

    expect(() => registry.validateWorkingDirectory(dir)).toThrow(
      /Working directory has invalid \.git entry/,
    );
  });

  it("throws when the resolved working directory path itself is not a directory", () => {
    const dir = makeTempDir("repoRegistry-not-a-dir-");
    mkdirSync(join(dir, ".git"));

    state.statSyncOverride = (path) =>
      path === dir ? { isDirectory: () => false, isFile: () => false } : undefined;

    const logger = makeMockLogger();
    const registry = new RepoRegistry(
      "/base",
      { repos: [makeEntry()], defaultRepo: "repo-a" },
      logger as never,
    );

    expect(() => registry.validateWorkingDirectory(dir)).toThrow(
      /Working directory path is not a directory/,
    );
  });
});
