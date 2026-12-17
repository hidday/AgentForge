import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Logger } from "../../src/utils/logger.js";

const fsMocks = vi.hoisted(() => ({
  readFileSync: vi.fn(),
  existsSync: vi.fn(),
  statSync: vi.fn(),
}));

vi.mock("node:fs", () => fsMocks);

import { RepoRegistry, loadRepoRegistry, type ReposConfig } from "../../src/config/repoRegistry.js";

function makeLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as Logger;
}

function makeConstraints() {
  return {
    requiredChecks: [],
    maxFilesChanged: 10,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };
}

function makeConfig(overrides: Partial<ReposConfig> = {}): ReposConfig {
  return {
    repos: [
      {
        name: "repo-a",
        directory: "repo-a",
        linearProject: "Project A",
        linearTeam: "TEAM-A",
        defaultBranch: "main",
        allowedPaths: ["src/"],
        protectedPaths: [],
        constraints: makeConstraints(),
      },
      {
        name: "repo-b",
        directory: "/abs/repo-b",
        defaultBranch: "main",
        allowedPaths: [],
        protectedPaths: [],
        constraints: makeConstraints(),
      },
    ],
    defaultRepo: "repo-a",
    ...overrides,
  };
}

describe("RepoRegistry", () => {
  let logger: Logger;

  beforeEach(() => {
    logger = makeLogger();
  });

  it("throws when the default repo is not found among entries", () => {
    const config = makeConfig({ defaultRepo: "nope" });
    expect(() => new RepoRegistry("/repos", config, logger)).toThrow(
      /Default repo "nope" not found in registry/,
    );
  });

  it("getRepoByName returns the matching entry or undefined", () => {
    const registry = new RepoRegistry("/repos", makeConfig(), logger);
    expect(registry.getRepoByName("repo-a")?.name).toBe("repo-a");
    expect(registry.getRepoByName("missing")).toBeUndefined();
  });

  it("getRepoByLinearProject returns the matching entry or undefined", () => {
    const registry = new RepoRegistry("/repos", makeConfig(), logger);
    expect(registry.getRepoByLinearProject("Project A")?.name).toBe("repo-a");
    expect(registry.getRepoByLinearProject("Unknown")).toBeUndefined();
  });

  it("getDefaultRepo returns the configured default entry", () => {
    const registry = new RepoRegistry("/repos", makeConfig(), logger);
    expect(registry.getDefaultRepo().name).toBe("repo-a");
  });

  it("listRepos returns all entries", () => {
    const registry = new RepoRegistry("/repos", makeConfig(), logger);
    expect(registry.listRepos().map((r) => r.name).sort()).toEqual(["repo-a", "repo-b"]);
  });

  describe("resolveForIssue", () => {
    it("resolves by exact Linear project match first", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      const entry = registry.resolveForIssue("Project A", "TEAM-A");
      expect(entry.name).toBe("repo-a");
      expect(logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ project: "Project A", repo: "repo-a" }),
        expect.any(String),
      );
    });

    it("falls back to team-based routing when no project is given", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      const entry = registry.resolveForIssue(undefined, "TEAM-A");
      expect(entry.name).toBe("repo-a");
      expect(logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ team: "TEAM-A", repo: "repo-a" }),
        expect.any(String),
      );
    });

    it("falls back to team routing when project is given but does not match and team does", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      const entry = registry.resolveForIssue("Unmapped Project", "TEAM-A");
      expect(entry.name).toBe("repo-a");
    });

    it("throws when a project is given, unmatched, and no team is given", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      expect(() => registry.resolveForIssue("Unmapped Project", undefined)).toThrow(
        /No repo mapped to Linear project "Unmapped Project"/,
      );
    });

    it("falls back to the default repo when neither project nor team is given", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      const entry = registry.resolveForIssue();
      expect(entry.name).toBe("repo-a");
      expect(logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ fallback: "repo-a" }),
        expect.any(String),
      );
    });

    it("falls back to the default repo when project and team are both unmatched", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      const entry = registry.resolveForIssue("Unmapped", "UNMAPPED-TEAM");
      expect(entry.name).toBe("repo-a");
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("resolves relative directories against the repos root path", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      const entry = registry.getRepoByName("repo-a")!;
      expect(registry.resolveWorkingDirectory(entry)).toBe("/repos/repo-a");
    });

    it("returns absolute directories as-is (resolved)", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      const entry = registry.getRepoByName("repo-b")!;
      expect(registry.resolveWorkingDirectory(entry)).toBe("/abs/repo-b");
    });
  });

  describe("validateWorkingDirectory", () => {
    it("throws when the working directory does not exist", () => {
      fsMocks.existsSync.mockReturnValue(false);
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      expect(() => registry.validateWorkingDirectory("/repos/missing")).toThrow(
        /Working directory does not exist/,
      );
    });

    it("throws when there is no .git entry", () => {
      fsMocks.existsSync.mockImplementation((p: string) => !p.toString().endsWith(".git"));
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      expect(() => registry.validateWorkingDirectory("/repos/repo-a")).toThrow(
        /Working directory is not a git repository/,
      );
    });

    it("throws when .git exists but is neither a file nor a directory", () => {
      fsMocks.existsSync.mockReturnValue(true);
      fsMocks.statSync.mockImplementation((p: string) => {
        if (p.toString().endsWith(".git")) {
          return { isDirectory: () => false, isFile: () => false };
        }
        return { isDirectory: () => true, isFile: () => false };
      });
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      expect(() => registry.validateWorkingDirectory("/repos/repo-a")).toThrow(
        /Working directory has invalid .git entry/,
      );
    });

    it("throws when the working directory path itself is not a directory", () => {
      fsMocks.existsSync.mockReturnValue(true);
      fsMocks.statSync.mockImplementation((p: string) => {
        if (p.toString().endsWith(".git")) {
          return { isDirectory: () => true, isFile: () => false };
        }
        return { isDirectory: () => false, isFile: () => true };
      });
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      expect(() => registry.validateWorkingDirectory("/repos/repo-a")).toThrow(
        /Working directory path is not a directory/,
      );
    });

    it("passes for a valid directory with a .git directory", () => {
      fsMocks.existsSync.mockReturnValue(true);
      fsMocks.statSync.mockReturnValue({ isDirectory: () => true, isFile: () => false });
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      expect(() => registry.validateWorkingDirectory("/repos/repo-a")).not.toThrow();
    });

    it("passes for a valid directory with a .git file (worktree)", () => {
      fsMocks.existsSync.mockReturnValue(true);
      fsMocks.statSync.mockImplementation((p: string) => {
        if (p.toString().endsWith(".git")) {
          return { isDirectory: () => false, isFile: () => true };
        }
        return { isDirectory: () => true, isFile: () => false };
      });
      const registry = new RepoRegistry("/repos", makeConfig(), logger);
      expect(() => registry.validateWorkingDirectory("/repos/repo-a")).not.toThrow();
    });
  });
});

describe("loadRepoRegistry", () => {
  let logger: Logger;

  beforeEach(() => {
    logger = makeLogger();
    fsMocks.readFileSync.mockReset();
    fsMocks.existsSync.mockReset();
    fsMocks.statSync.mockReset();
  });

  it("loads and parses the config at the given path when it exists", () => {
    fsMocks.existsSync.mockImplementation((p: string) => p === "/repos.config.json");
    fsMocks.readFileSync.mockReturnValue(JSON.stringify(makeConfig()));

    const registry = loadRepoRegistry("/repos.config.json", "/repos", logger);

    expect(registry.getDefaultRepo().name).toBe("repo-a");
    expect(fsMocks.readFileSync).toHaveBeenCalledWith("/repos.config.json", "utf-8");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ configPath: "/repos.config.json", repoCount: 2 }),
      "Loaded repo registry",
    );
  });

  it("falls back to the .example.json file when the configured path is missing", () => {
    fsMocks.existsSync.mockImplementation((p: string) => p === "/repos.config.example.json");
    fsMocks.readFileSync.mockReturnValue(JSON.stringify(makeConfig()));

    const registry = loadRepoRegistry("/repos.config.json", "/repos", logger);

    expect(registry.getDefaultRepo().name).toBe("repo-a");
    expect(fsMocks.readFileSync).toHaveBeenCalledWith("/repos.config.example.json", "utf-8");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        expected: "/repos.config.json",
        fallback: "/repos.config.example.json",
      }),
      expect.stringContaining("repos.config.json not found"),
    );
  });

  it("throws when neither the configured path nor the example fallback exist", () => {
    fsMocks.existsSync.mockReturnValue(false);
    expect(() => loadRepoRegistry("/repos.config.json", "/repos", logger)).toThrow(
      /Repo config not found at \/repos.config.json and no example fallback/,
    );
  });

  it("throws a zod validation error when the config JSON is malformed", () => {
    fsMocks.existsSync.mockReturnValue(true);
    fsMocks.readFileSync.mockReturnValue(JSON.stringify({ repos: [], defaultRepo: "x" }));
    expect(() => loadRepoRegistry("/repos.config.json", "/repos", logger)).toThrow();
  });
});
