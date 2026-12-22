import { describe, it, expect, vi, beforeEach } from "vitest";

const existsSyncMock = vi.fn();
const statSyncMock = vi.fn();

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    existsSync: (...args: Parameters<typeof actual.existsSync>) => existsSyncMock(...args),
    statSync: (...args: Parameters<typeof actual.statSync>) => statSyncMock(...args),
  };
});

const { RepoRegistry } = await import("../../src/config/repoRegistry.js");

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeRegistry() {
  return new RepoRegistry(
    "/repos",
    {
      repos: [
        {
          name: "repo-a",
          directory: "repo-a",
          defaultBranch: "main",
          allowedPaths: [],
          protectedPaths: [],
          constraints: {
            requiredChecks: [],
            maxFilesChanged: 10,
            maxDiffLines: 500,
            forbiddenPatterns: [],
            mustNotTouch: [],
          },
        },
      ],
      defaultRepo: "repo-a",
    },
    makeLogger() as never,
  );
}

describe("RepoRegistry.validateWorkingDirectory - fs-level edge cases", () => {
  beforeEach(() => {
    existsSyncMock.mockReset();
    statSyncMock.mockReset();
  });

  it("throws when the .git entry exists but is neither a directory nor a regular file", () => {
    const registry = makeRegistry();
    existsSyncMock.mockReturnValue(true);
    statSyncMock.mockImplementation((path: string) => {
      if (String(path).endsWith(".git")) {
        return { isDirectory: () => false, isFile: () => false } as ReturnType<typeof import("node:fs").statSync>;
      }
      return { isDirectory: () => true, isFile: () => false } as ReturnType<typeof import("node:fs").statSync>;
    });

    expect(() => registry.validateWorkingDirectory("/workspace/repo-a")).toThrow(
      /invalid \.git entry/,
    );
  });

  it("throws when the working directory path itself is not a directory", () => {
    const registry = makeRegistry();
    existsSyncMock.mockReturnValue(true);
    statSyncMock.mockImplementation((path: string) => {
      if (String(path).endsWith(".git")) {
        return { isDirectory: () => true, isFile: () => false } as ReturnType<typeof import("node:fs").statSync>;
      }
      return { isDirectory: () => false, isFile: () => true } as ReturnType<typeof import("node:fs").statSync>;
    });

    expect(() => registry.validateWorkingDirectory("/workspace/repo-a")).toThrow(
      /is not a directory/,
    );
  });
});
