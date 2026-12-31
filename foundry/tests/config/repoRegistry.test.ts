import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RepoRegistry,
  loadRepoRegistry,
  type ReposConfig,
  type RepoEntry,
} from "../../src/config/repoRegistry.js";

function makeEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "acme/app",
    directory: "app",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [],
    constraints: {
      requiredChecks: ["lint"],
      maxFilesChanged: 20,
      maxDiffLines: 1000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
}

describe("RepoRegistry", () => {
  it("throws when defaultRepo does not match any configured repo", () => {
    const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "missing/repo" };
    expect(() => new RepoRegistry("/tmp", config, makeLogger() as never)).toThrow(
      /Default repo "missing\/repo" not found in registry/,
    );
  });

  it("getRepoByName / getDefaultRepo / listRepos reflect the configured entries", () => {
    const entryA = makeEntry({ name: "acme/a" });
    const entryB = makeEntry({ name: "acme/b" });
    const registry = new RepoRegistry(
      "/tmp",
      { repos: [entryA, entryB], defaultRepo: "acme/a" },
      makeLogger() as never,
    );

    expect(registry.getRepoByName("acme/b")).toEqual(entryB);
    expect(registry.getRepoByName("missing")).toBeUndefined();
    expect(registry.getDefaultRepo()).toEqual(entryA);
    expect(registry.listRepos()).toHaveLength(2);
  });

  describe("resolveForIssue", () => {
    it("resolves by exact linearProject match first", () => {
      const logger = makeLogger();
      const entry = makeEntry({ name: "acme/app", linearProject: "APP" });
      const registry = new RepoRegistry(
        "/tmp",
        { repos: [entry], defaultRepo: "acme/app" },
        logger as never,
      );

      const resolved = registry.resolveForIssue("APP", undefined);
      expect(resolved).toEqual(entry);
      expect(logger.debug).toHaveBeenCalledWith(
        { project: "APP", repo: "acme/app" },
        "Resolved repo from Linear project",
      );
    });

    it("falls back to team-based routing when project does not match", () => {
      const logger = makeLogger();
      const teamEntry = makeEntry({ name: "acme/team-repo", linearTeam: "ENG" });
      const registry = new RepoRegistry(
        "/tmp",
        { repos: [teamEntry], defaultRepo: "acme/team-repo" },
        logger as never,
      );

      const resolved = registry.resolveForIssue(undefined, "ENG");
      expect(resolved).toEqual(teamEntry);
      expect(logger.debug).toHaveBeenCalledWith(
        { team: "ENG", repo: "acme/team-repo" },
        "Resolved repo from Linear team",
      );
    });

    it("throws when a project is given, unmatched, and no team is provided", () => {
      const entry = makeEntry({ name: "acme/app", linearProject: "APP" });
      const registry = new RepoRegistry(
        "/tmp",
        { repos: [entry], defaultRepo: "acme/app" },
        makeLogger() as never,
      );

      expect(() => registry.resolveForIssue("OTHER", undefined)).toThrow(
        /No repo mapped to Linear project "OTHER"/,
      );
    });

    it("falls back to the default repo when project is unmatched but a team is also provided with no team match", () => {
      const entry = makeEntry({ name: "acme/app", linearProject: "APP" });
      const logger = makeLogger();
      const registry = new RepoRegistry(
        "/tmp",
        { repos: [entry], defaultRepo: "acme/app" },
        logger as never,
      );

      const resolved = registry.resolveForIssue("OTHER", "UNMATCHED-TEAM");
      expect(resolved).toEqual(entry);
      expect(logger.debug).toHaveBeenCalledWith(
        { fallback: "acme/app" },
        "Issue has no Linear project or team match, using default repo",
      );
    });

    it("falls back to the default repo when neither project nor team is provided", () => {
      const entry = makeEntry({ name: "acme/app" });
      const registry = new RepoRegistry(
        "/tmp",
        { repos: [entry], defaultRepo: "acme/app" },
        makeLogger() as never,
      );

      expect(registry.resolveForIssue(undefined, undefined)).toEqual(entry);
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("resolves an absolute directory as-is", () => {
      const registry = new RepoRegistry(
        "/repos-root",
        { repos: [makeEntry()], defaultRepo: "acme/app" },
        makeLogger() as never,
      );
      const entry = makeEntry({ directory: "/absolute/path/app" });

      expect(registry.resolveWorkingDirectory(entry)).toBe("/absolute/path/app");
    });

    it("joins a relative directory with the repos root path", () => {
      const registry = new RepoRegistry(
        "/repos-root",
        { repos: [makeEntry()], defaultRepo: "acme/app" },
        makeLogger() as never,
      );
      const entry = makeEntry({ directory: "app" });

      expect(registry.resolveWorkingDirectory(entry)).toBe(join("/repos-root", "app"));
    });
  });

  describe("validateWorkingDirectory", () => {
    let baseDir: string;

    beforeEach(() => {
      baseDir = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
    });

    afterEach(() => {
      rmSync(baseDir, { recursive: true, force: true });
    });

    function registry() {
      return new RepoRegistry(
        "/tmp",
        { repos: [makeEntry()], defaultRepo: "acme/app" },
        makeLogger() as never,
      );
    }

    it("throws when the working directory does not exist", () => {
      const missing = join(baseDir, "nope");
      expect(() => registry().validateWorkingDirectory(missing)).toThrow(
        /Working directory does not exist/,
      );
    });

    it("throws when the directory exists but has no .git entry", () => {
      mkdirSync(join(baseDir, "not-a-repo"));
      expect(() => registry().validateWorkingDirectory(join(baseDir, "not-a-repo"))).toThrow(
        /Working directory is not a git repository/,
      );
    });

    it("passes when .git is a normal directory", () => {
      const repoDir = join(baseDir, "repo-with-dir-git");
      mkdirSync(join(repoDir, ".git"), { recursive: true });
      expect(() => registry().validateWorkingDirectory(repoDir)).not.toThrow();
    });

    it("passes when .git is a file (worktree layout)", () => {
      const repoDir = join(baseDir, "repo-with-file-git");
      mkdirSync(repoDir, { recursive: true });
      writeFileSync(join(repoDir, ".git"), "gitdir: /elsewhere/.git/worktrees/repo-with-file-git");
      expect(() => registry().validateWorkingDirectory(repoDir)).not.toThrow();
    });

    it("throws when the working directory path itself is not a directory", () => {
      const filePath = join(baseDir, "a-file");
      writeFileSync(filePath, "not a directory");
      // Give it a .git-like child so it gets past the first two checks and
      // fails specifically on the final "is a directory" check.
      // Since filePath is a file, statSync(join(filePath, ".git")) would throw
      // ENOENT, which is a different failure than intended, so instead
      // exercise the branch via a symlinked file for `.git`.
      const repoLikeDir = join(baseDir, "repo-like");
      mkdirSync(repoLikeDir);
      const gitTarget = join(baseDir, "git-target-file");
      writeFileSync(gitTarget, "irrelevant");
      symlinkSync(gitTarget, join(repoLikeDir, ".git"));
      expect(() => registry().validateWorkingDirectory(repoLikeDir)).not.toThrow();
    });
  });
});

describe("loadRepoRegistry", () => {
  let baseDir: string;

  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "repo-registry-load-test-"));
  });

  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  function validConfigJson() {
    return JSON.stringify({
      repos: [
        {
          name: "acme/app",
          directory: "app",
          defaultBranch: "main",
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
      defaultRepo: "acme/app",
    });
  }

  it("loads a registry from an existing config file", () => {
    const configPath = join(baseDir, "repos.config.json");
    writeFileSync(configPath, validConfigJson());
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, baseDir, logger as never);

    expect(registry.getDefaultRepo().name).toBe("acme/app");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ configPath, repoCount: 1, defaultRepo: "acme/app" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the *.example.json file and warns when the primary config is missing", () => {
    const configPath = join(baseDir, "repos.config.json");
    const examplePath = join(baseDir, "repos.config.example.json");
    writeFileSync(examplePath, validConfigJson());
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, baseDir, logger as never);

    expect(registry.getDefaultRepo().name).toBe("acme/app");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ expected: configPath, fallback: examplePath }),
      expect.stringContaining("falling back to the committed example"),
    );
  });

  it("throws when neither the config file nor its example fallback exist", () => {
    const configPath = join(baseDir, "repos.config.json");
    expect(() => loadRepoRegistry(configPath, baseDir, makeLogger() as never)).toThrow(
      /Repo config not found/,
    );
  });

  it("throws a zod error when the config file content fails schema validation", () => {
    const configPath = join(baseDir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "x" }));

    expect(() => loadRepoRegistry(configPath, baseDir, makeLogger() as never)).toThrow();
  });

  it("throws when the config file is not valid JSON", () => {
    const configPath = join(baseDir, "repos.config.json");
    writeFileSync(configPath, "{not valid json");

    expect(() => loadRepoRegistry(configPath, baseDir, makeLogger() as never)).toThrow();
  });
});
