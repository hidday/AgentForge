import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RepoRegistry,
  loadRepoRegistry,
  type RepoEntry,
  type ReposConfig,
} from "../../src/config/repoRegistry.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeConstraints() {
  return {
    requiredChecks: ["lint", "test"],
    maxFilesChanged: 10,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };
}

function makeEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-a",
    directory: "repo-a",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [".github/"],
    constraints: makeConstraints(),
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
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("RepoRegistry", () => {
  it("throws when defaultRepo does not match any configured repo", () => {
    const logger = makeMockLogger();
    const config: ReposConfig = {
      repos: [makeEntry({ name: "repo-a" })],
      defaultRepo: "does-not-exist",
    };

    expect(() => new RepoRegistry("/base", config, logger as never)).toThrow(
      /Default repo "does-not-exist" not found in registry. Available: repo-a/,
    );
  });

  it("getRepoByName returns the matching entry or undefined", () => {
    const logger = makeMockLogger();
    const entryA = makeEntry({ name: "repo-a" });
    const registry = new RepoRegistry(
      "/base",
      { repos: [entryA], defaultRepo: "repo-a" },
      logger as never,
    );

    expect(registry.getRepoByName("repo-a")).toBe(entryA);
    expect(registry.getRepoByName("missing")).toBeUndefined();
  });

  it("getRepoByLinearProject indexes only entries with a linearProject", () => {
    const logger = makeMockLogger();
    const withProject = makeEntry({ name: "repo-a", linearProject: "Proj A" });
    const withoutProject = makeEntry({ name: "repo-b" });
    const registry = new RepoRegistry(
      "/base",
      { repos: [withProject, withoutProject], defaultRepo: "repo-a" },
      logger as never,
    );

    expect(registry.getRepoByLinearProject("Proj A")).toBe(withProject);
    expect(registry.getRepoByLinearProject("repo-b")).toBeUndefined();
  });

  it("getDefaultRepo returns the configured default entry", () => {
    const logger = makeMockLogger();
    const entryA = makeEntry({ name: "repo-a" });
    const registry = new RepoRegistry(
      "/base",
      { repos: [entryA], defaultRepo: "repo-a" },
      logger as never,
    );

    expect(registry.getDefaultRepo()).toBe(entryA);
  });

  it("listRepos returns all configured entries", () => {
    const logger = makeMockLogger();
    const entryA = makeEntry({ name: "repo-a" });
    const entryB = makeEntry({ name: "repo-b" });
    const registry = new RepoRegistry(
      "/base",
      { repos: [entryA, entryB], defaultRepo: "repo-a" },
      logger as never,
    );

    expect(registry.listRepos()).toEqual([entryA, entryB]);
  });

  describe("resolveForIssue", () => {
    it("resolves by exact Linear project match first", () => {
      const logger = makeMockLogger();
      const projectEntry = makeEntry({ name: "repo-a", linearProject: "Proj A" });
      const teamEntry = makeEntry({ name: "repo-b", linearTeam: "Team B" });
      const registry = new RepoRegistry(
        "/base",
        { repos: [projectEntry, teamEntry], defaultRepo: "repo-a" },
        logger as never,
      );

      expect(registry.resolveForIssue("Proj A", "Team B")).toBe(projectEntry);
      expect(logger.debug).toHaveBeenCalledWith(
        { project: "Proj A", repo: "repo-a" },
        "Resolved repo from Linear project",
      );
    });

    it("falls back to team-based routing when project does not match", () => {
      const logger = makeMockLogger();
      const teamEntry = makeEntry({ name: "repo-b", linearTeam: "Team B" });
      const registry = new RepoRegistry(
        "/base",
        { repos: [teamEntry], defaultRepo: "repo-b" },
        logger as never,
      );

      expect(registry.resolveForIssue(undefined, "Team B")).toBe(teamEntry);
      expect(logger.debug).toHaveBeenCalledWith(
        { team: "Team B", repo: "repo-b" },
        "Resolved repo from Linear team",
      );
    });

    it("throws when a project is provided, unmatched, and no team is given", () => {
      const logger = makeMockLogger();
      const projectEntry = makeEntry({ name: "repo-a", linearProject: "Proj A" });
      const registry = new RepoRegistry(
        "/base",
        { repos: [projectEntry], defaultRepo: "repo-a" },
        logger as never,
      );

      expect(() => registry.resolveForIssue("Unknown Project")).toThrow(
        /No repo mapped to Linear project "Unknown Project"\. Configured projects: \[Proj A\]/,
      );
    });

    it("falls back to the default repo when project is unmatched but a team is also given and unmatched", () => {
      const logger = makeMockLogger();
      const projectEntry = makeEntry({ name: "repo-a", linearProject: "Proj A" });
      const registry = new RepoRegistry(
        "/base",
        { repos: [projectEntry], defaultRepo: "repo-a" },
        logger as never,
      );

      expect(registry.resolveForIssue("Unknown Project", "Unknown Team")).toBe(projectEntry);
      expect(logger.debug).toHaveBeenCalledWith(
        { fallback: "repo-a" },
        "Issue has no Linear project or team match, using default repo",
      );
    });

    it("falls back to the default repo when neither project nor team is given", () => {
      const logger = makeMockLogger();
      const defaultEntry = makeEntry({ name: "repo-a" });
      const registry = new RepoRegistry(
        "/base",
        { repos: [defaultEntry], defaultRepo: "repo-a" },
        logger as never,
      );

      expect(registry.resolveForIssue()).toBe(defaultEntry);
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("returns the directory unchanged (resolved) when it is absolute", () => {
      const logger = makeMockLogger();
      const entry = makeEntry({ directory: "/abs/path/repo" });
      const registry = new RepoRegistry(
        "/base",
        { repos: [entry], defaultRepo: "repo-a" },
        logger as never,
      );

      expect(registry.resolveWorkingDirectory(entry)).toBe("/abs/path/repo");
    });

    it("joins the repos root path with a relative directory", () => {
      const logger = makeMockLogger();
      const entry = makeEntry({ directory: "repo-a" });
      const registry = new RepoRegistry(
        "/base/root",
        { repos: [entry], defaultRepo: "repo-a" },
        logger as never,
      );

      expect(registry.resolveWorkingDirectory(entry)).toBe(join("/base/root", "repo-a"));
    });
  });

  describe("validateWorkingDirectory", () => {
    it("throws when the working directory does not exist", () => {
      const logger = makeMockLogger();
      const registry = new RepoRegistry(
        "/base",
        { repos: [makeEntry()], defaultRepo: "repo-a" },
        logger as never,
      );

      const missing = join(tmpdir(), "repoRegistry-does-not-exist-xyz");
      expect(() => registry.validateWorkingDirectory(missing)).toThrow(
        /Working directory does not exist/,
      );
    });

    it("throws when the working directory has no .git entry", () => {
      const logger = makeMockLogger();
      const registry = new RepoRegistry(
        "/base",
        { repos: [makeEntry()], defaultRepo: "repo-a" },
        logger as never,
      );

      const dir = makeTempDir("repoRegistry-no-git-");
      expect(() => registry.validateWorkingDirectory(dir)).toThrow(
        /Working directory is not a git repository/,
      );
    });

    it("accepts a working directory whose .git entry is a directory (normal clone)", () => {
      const logger = makeMockLogger();
      const registry = new RepoRegistry(
        "/base",
        { repos: [makeEntry()], defaultRepo: "repo-a" },
        logger as never,
      );

      const dir = makeTempDir("repoRegistry-git-dir-");
      mkdirSync(join(dir, ".git"));

      expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
    });

    it("accepts a working directory whose .git entry is a file (worktree)", () => {
      const logger = makeMockLogger();
      const registry = new RepoRegistry(
        "/base",
        { repos: [makeEntry()], defaultRepo: "repo-a" },
        logger as never,
      );

      const dir = makeTempDir("repoRegistry-git-file-");
      writeFileSync(join(dir, ".git"), "gitdir: /elsewhere/.git/worktrees/dir\n");

      expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
    });
  });
});

describe("loadRepoRegistry", () => {
  it("loads a repo registry from a valid config file", () => {
    const logger = makeMockLogger();
    const dir = makeTempDir("repoRegistry-load-");
    const configPath = join(dir, "repos.config.json");
    const config: ReposConfig = { repos: [makeEntry({ name: "repo-a" })], defaultRepo: "repo-a" };
    writeFileSync(configPath, JSON.stringify(config));

    const registry = loadRepoRegistry(configPath, dir, logger as never);

    expect(registry.getRepoByName("repo-a")).toBeDefined();
    expect(logger.info).toHaveBeenCalledWith(
      { configPath, repoCount: 1, defaultRepo: "repo-a" },
      "Loaded repo registry",
    );
  });

  it("falls back to the .example.json template when the config file is missing", () => {
    const logger = makeMockLogger();
    const dir = makeTempDir("repoRegistry-example-");
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    const config: ReposConfig = {
      repos: [makeEntry({ name: "example-repo" })],
      defaultRepo: "example-repo",
    };
    writeFileSync(examplePath, JSON.stringify(config));

    const registry = loadRepoRegistry(configPath, dir, logger as never);

    expect(registry.getRepoByName("example-repo")).toBeDefined();
    expect(logger.warn).toHaveBeenCalledWith(
      { expected: configPath, fallback: examplePath },
      expect.stringContaining("repos.config.json not found"),
    );
  });

  it("throws when neither the config file nor the example fallback exists", () => {
    const logger = makeMockLogger();
    const dir = makeTempDir("repoRegistry-missing-");
    const configPath = join(dir, "repos.config.json");

    expect(() => loadRepoRegistry(configPath, dir, logger as never)).toThrow(
      /Repo config not found at .* and no example fallback at/,
    );
  });

  it("throws when the config file contains invalid JSON per the schema", () => {
    const logger = makeMockLogger();
    const dir = makeTempDir("repoRegistry-invalid-");
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "repo-a" }));

    expect(() => loadRepoRegistry(configPath, dir, logger as never)).toThrow();
  });
});
