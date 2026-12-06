import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import {
  RepoRegistry,
  loadRepoRegistry,
  type ReposConfig,
  type RepoEntry,
} from "../../src/config/repoRegistry.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

function makeEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "org/repo-a",
    directory: "repo-a",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [".github/"],
    constraints: {
      requiredChecks: ["tests"],
      maxFilesChanged: 30,
      maxDiffLines: 2000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

describe("RepoRegistry", () => {
  describe("constructor", () => {
    it("throws when defaultRepo does not match any configured repo", () => {
      const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "does/not-exist" };
      expect(() => new RepoRegistry("/root", config, makeMockLogger() as never)).toThrow(
        /Default repo "does\/not-exist" not found in registry\. Available: org\/repo-a/,
      );
    });

    it("builds successfully when defaultRepo is present", () => {
      const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "org/repo-a" };
      const registry = new RepoRegistry("/root", config, makeMockLogger() as never);
      expect(registry.getDefaultRepo().name).toBe("org/repo-a");
    });
  });

  describe("getRepoByName", () => {
    it("returns the matching entry", () => {
      const entry = makeEntry();
      const registry = new RepoRegistry(
        "/root",
        { repos: [entry], defaultRepo: "org/repo-a" },
        makeMockLogger() as never,
      );
      expect(registry.getRepoByName("org/repo-a")).toEqual(entry);
    });

    it("returns undefined for an unknown name", () => {
      const registry = new RepoRegistry(
        "/root",
        { repos: [makeEntry()], defaultRepo: "org/repo-a" },
        makeMockLogger() as never,
      );
      expect(registry.getRepoByName("org/nope")).toBeUndefined();
    });
  });

  describe("getRepoByLinearProject", () => {
    it("returns the entry mapped to the linear project", () => {
      const entry = makeEntry({ linearProject: "PROJ" });
      const registry = new RepoRegistry(
        "/root",
        { repos: [entry], defaultRepo: "org/repo-a" },
        makeMockLogger() as never,
      );
      expect(registry.getRepoByLinearProject("PROJ")).toEqual(entry);
    });

    it("returns undefined when no repo maps to that project", () => {
      const registry = new RepoRegistry(
        "/root",
        { repos: [makeEntry()], defaultRepo: "org/repo-a" },
        makeMockLogger() as never,
      );
      expect(registry.getRepoByLinearProject("UNKNOWN")).toBeUndefined();
    });
  });

  describe("resolveForIssue", () => {
    const projectEntry = makeEntry({ name: "org/project-repo", linearProject: "PROJ" });
    const teamEntry = makeEntry({
      name: "org/team-repo",
      linearTeam: "TEAM",
      assigneeMe: true,
    });
    const defaultEntry = makeEntry({ name: "org/default-repo" });
    const config: ReposConfig = {
      repos: [projectEntry, teamEntry, defaultEntry],
      defaultRepo: "org/default-repo",
    };

    it("resolves by exact linear project match first", () => {
      const logger = makeMockLogger();
      const registry = new RepoRegistry("/root", config, logger as never);
      const result = registry.resolveForIssue("PROJ", "TEAM");
      expect(result.name).toBe("org/project-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { project: "PROJ", repo: "org/project-repo" },
        "Resolved repo from Linear project",
      );
    });

    it("falls back to team-based routing when project is absent", () => {
      const logger = makeMockLogger();
      const registry = new RepoRegistry("/root", config, logger as never);
      const result = registry.resolveForIssue(undefined, "TEAM");
      expect(result.name).toBe("org/team-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { team: "TEAM", repo: "org/team-repo" },
        "Resolved repo from Linear team",
      );
    });

    it("falls back to team-based routing when project is provided but unmatched and a team matches", () => {
      const registry = new RepoRegistry("/root", config, makeMockLogger() as never);
      const result = registry.resolveForIssue("UNKNOWN_PROJECT", "TEAM");
      expect(result.name).toBe("org/team-repo");
    });

    it("throws when project is provided, unmatched, and no team is given", () => {
      const registry = new RepoRegistry("/root", config, makeMockLogger() as never);
      expect(() => registry.resolveForIssue("UNKNOWN_PROJECT", undefined)).toThrow(
        /No repo mapped to Linear project "UNKNOWN_PROJECT"/,
      );
      expect(() => registry.resolveForIssue("UNKNOWN_PROJECT", undefined)).toThrow(/PROJ/);
    });

    it("falls back to the default repo when project and team are both unmatched", () => {
      const logger = makeMockLogger();
      const registry = new RepoRegistry("/root", config, logger as never);
      const result = registry.resolveForIssue("UNKNOWN_PROJECT", "UNKNOWN_TEAM");
      expect(result.name).toBe("org/default-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { fallback: "org/default-repo" },
        "Issue has no Linear project or team match, using default repo",
      );
    });

    it("falls back to the default repo when neither project nor team is given", () => {
      const registry = new RepoRegistry("/root", config, makeMockLogger() as never);
      const result = registry.resolveForIssue();
      expect(result.name).toBe("org/default-repo");
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("resolves an absolute directory as-is", () => {
      const registry = new RepoRegistry(
        "/repos-root",
        { repos: [makeEntry()], defaultRepo: "org/repo-a" },
        makeMockLogger() as never,
      );
      const entry = makeEntry({ directory: "/absolute/path/to/repo" });
      expect(registry.resolveWorkingDirectory(entry)).toBe("/absolute/path/to/repo");
    });

    it("joins a relative directory onto the repos root path", () => {
      const registry = new RepoRegistry(
        "/repos-root",
        { repos: [makeEntry()], defaultRepo: "org/repo-a" },
        makeMockLogger() as never,
      );
      const entry = makeEntry({ directory: "relative-repo" });
      expect(registry.resolveWorkingDirectory(entry)).toBe(join("/repos-root", "relative-repo"));
    });
  });

  describe("validateWorkingDirectory", () => {
    let base: string;
    let registry: RepoRegistry;

    beforeEach(() => {
      base = mkdtempSync(join(tmpdir(), "reporegistry-test-"));
      registry = new RepoRegistry(
        "/repos-root",
        { repos: [makeEntry()], defaultRepo: "org/repo-a" },
        makeMockLogger() as never,
      );
    });

    afterEach(() => {
      rmSync(base, { recursive: true, force: true });
    });

    it("throws when the working directory does not exist", () => {
      const missing = join(base, "missing");
      expect(() => registry.validateWorkingDirectory(missing)).toThrow(
        /Working directory does not exist/,
      );
    });

    it("throws when the directory exists but has no .git entry", () => {
      expect(() => registry.validateWorkingDirectory(base)).toThrow(
        /Working directory is not a git repository/,
      );
    });

    it("succeeds when .git is a directory (a normal clone)", () => {
      mkdirSync(join(base, ".git"));
      expect(() => registry.validateWorkingDirectory(base)).not.toThrow();
    });

    it("succeeds when .git is a file (a worktree)", () => {
      writeFileSync(join(base, ".git"), "gitdir: /elsewhere/.git/worktrees/base\n");
      expect(() => registry.validateWorkingDirectory(base)).not.toThrow();
    });

    it("throws when .git exists but is neither a file nor a directory", () => {
      const gitPath = join(base, ".git");
      execFileSync("mkfifo", [gitPath]);
      try {
        expect(() => registry.validateWorkingDirectory(base)).toThrow(
          /Working directory has invalid \.git entry/,
        );
      } finally {
        rmSync(gitPath, { force: true });
      }
    });
  });

  describe("listRepos", () => {
    it("returns all configured repo entries", () => {
      const a = makeEntry({ name: "org/a" });
      const b = makeEntry({ name: "org/b" });
      const registry = new RepoRegistry(
        "/root",
        { repos: [a, b], defaultRepo: "org/a" },
        makeMockLogger() as never,
      );
      expect(registry.listRepos()).toEqual([a, b]);
    });
  });
});

describe("loadRepoRegistry", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "reporegistry-load-test-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const validConfig = {
    repos: [
      {
        name: "org/repo-a",
        directory: "repo-a",
        allowedPaths: ["src/"],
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
    defaultRepo: "org/repo-a",
  };

  it("loads a valid config file and returns a working registry", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify(validConfig));
    const logger = makeMockLogger();

    const registry = loadRepoRegistry(configPath, "/repos-root", logger as never);

    expect(registry.getDefaultRepo().name).toBe("org/repo-a");
    // defaultBranch applies its schema default of "main"
    expect(registry.getDefaultRepo().defaultBranch).toBe("main");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ configPath, repoCount: 1, defaultRepo: "org/repo-a" }),
      "Loaded repo registry",
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("falls back to the *.example.json file when the configured path is missing", () => {
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    writeFileSync(examplePath, JSON.stringify(validConfig));
    const logger = makeMockLogger();

    const registry = loadRepoRegistry(configPath, "/repos-root", logger as never);

    expect(registry.getDefaultRepo().name).toBe("org/repo-a");
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [fields] = logger.warn.mock.calls[0]!;
    expect(fields).toEqual({ expected: configPath, fallback: examplePath });
  });

  it("throws when neither the configured path nor an example fallback exists", () => {
    const configPath = join(dir, "repos.config.json");
    expect(() => loadRepoRegistry(configPath, "/repos-root", makeMockLogger() as never)).toThrow(
      /Repo config not found/,
    );
  });

  it("throws a ZodError when the config file's JSON does not satisfy the schema", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "x" }));
    expect(() => loadRepoRegistry(configPath, "/repos-root", makeMockLogger() as never)).toThrow(
      z.ZodError,
    );
  });

  it("propagates a JSON parse error for malformed config files", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, "{ not valid json");
    expect(() => loadRepoRegistry(configPath, "/repos-root", makeMockLogger() as never)).toThrow();
  });
});
