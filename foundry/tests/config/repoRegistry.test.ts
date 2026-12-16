import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  RepoRegistry,
  loadRepoRegistry,
  type RepoEntry,
  type ReposConfig,
} from "../../src/config/repoRegistry.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

const constraints = {
  requiredChecks: ["lint"],
  maxFilesChanged: 10,
  maxDiffLines: 500,
  forbiddenPatterns: [],
  mustNotTouch: [],
};

function makeEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-a",
    directory: "repo-a",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [".github/"],
    constraints,
    ...overrides,
  };
}

describe("RepoRegistry", () => {
  let logger: ReturnType<typeof makeMockLogger>;

  beforeEach(() => {
    logger = makeMockLogger();
  });

  describe("constructor", () => {
    it("throws when defaultRepo does not match any configured repo", () => {
      const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "missing-repo" };

      expect(() => new RepoRegistry("/repos", config, logger as never)).toThrow(
        'Default repo "missing-repo" not found in registry. Available: repo-a',
      );
    });

    it("builds the projectMap and teamMap only from entries that declare them", () => {
      const withProject = makeEntry({ name: "repo-a", linearProject: "Platform" });
      const withTeam = makeEntry({
        name: "repo-b",
        directory: "repo-b",
        linearTeam: "ENG",
        assigneeMe: true,
      });
      const withNeither = makeEntry({ name: "repo-c", directory: "repo-c" });

      const config: ReposConfig = {
        repos: [withProject, withTeam, withNeither],
        defaultRepo: "repo-c",
      };
      const registry = new RepoRegistry("/repos", config, logger as never);

      expect(registry.getRepoByLinearProject("Platform")?.name).toBe("repo-a");
      expect(registry.getRepoByLinearProject("nonexistent")).toBeUndefined();
      expect(registry.resolveForIssue(undefined, "ENG").name).toBe("repo-b");
    });
  });

  describe("getRepoByName / getDefaultRepo / listRepos", () => {
    it("looks up repos by name and returns undefined for unknown names", () => {
      const a = makeEntry({ name: "repo-a" });
      const config: ReposConfig = { repos: [a], defaultRepo: "repo-a" };
      const registry = new RepoRegistry("/repos", config, logger as never);

      expect(registry.getRepoByName("repo-a")).toBe(a);
      expect(registry.getRepoByName("nope")).toBeUndefined();
      expect(registry.getDefaultRepo()).toBe(a);
      expect(registry.listRepos()).toEqual([a]);
    });
  });

  describe("resolveForIssue", () => {
    const projectRepo = makeEntry({
      name: "project-repo",
      directory: "p",
      linearProject: "Platform",
    });
    const teamRepo = makeEntry({ name: "team-repo", directory: "t", linearTeam: "ENG" });
    const defaultRepo = makeEntry({ name: "default-repo", directory: "d" });

    function registry() {
      const config: ReposConfig = {
        repos: [projectRepo, teamRepo, defaultRepo],
        defaultRepo: "default-repo",
      };
      return new RepoRegistry("/repos", config, logger as never);
    }

    it("resolves by exact Linear project match first", () => {
      const r = registry();
      expect(r.resolveForIssue("Platform", "ENG").name).toBe("project-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { project: "Platform", repo: "project-repo" },
        "Resolved repo from Linear project",
      );
    });

    it("falls back to team-based routing when the project does not match but the team does", () => {
      const r = registry();
      expect(r.resolveForIssue("Unmapped Project", "ENG").name).toBe("team-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { team: "ENG", repo: "team-repo" },
        "Resolved repo from Linear team",
      );
    });

    it("resolves by team alone when no project is given", () => {
      const r = registry();
      expect(r.resolveForIssue(undefined, "ENG").name).toBe("team-repo");
    });

    it("throws when a project is given, unmatched, and no team is provided", () => {
      const r = registry();
      expect(() => r.resolveForIssue("Unmapped Project", undefined)).toThrow(
        'No repo mapped to Linear project "Unmapped Project". Configured projects: [Platform]. ' +
          'Add a matching "linearProject" entry in repos.config.json.',
      );
    });

    it("falls back to the default repo when both project and team are given but unmatched", () => {
      const r = registry();
      expect(r.resolveForIssue("Unmapped Project", "UNMAPPED_TEAM").name).toBe("default-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { fallback: "default-repo" },
        "Issue has no Linear project or team match, using default repo",
      );
    });

    it("falls back to the default repo when neither project nor team are given", () => {
      const r = registry();
      expect(r.resolveForIssue().name).toBe("default-repo");
    });

    it("falls back to the default repo when only an unmatched team is given", () => {
      const r = registry();
      expect(r.resolveForIssue(undefined, "UNMAPPED_TEAM").name).toBe("default-repo");
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("resolves a relative directory against the repos root path", () => {
      const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "repo-a" };
      const registry = new RepoRegistry("/repos-root", config, logger as never);
      const entry = makeEntry({ directory: "sub/dir" });

      expect(registry.resolveWorkingDirectory(entry)).toBe(resolve(join("/repos-root", "sub/dir")));
    });

    it("returns an absolute directory unchanged (resolved)", () => {
      const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "repo-a" };
      const registry = new RepoRegistry("/repos-root", config, logger as never);
      const entry = makeEntry({ directory: "/absolute/path" });

      expect(registry.resolveWorkingDirectory(entry)).toBe(resolve("/absolute/path"));
    });
  });

  describe("validateWorkingDirectory", () => {
    let tmpRoot: string;

    beforeEach(() => {
      tmpRoot = mkdtempSync(join(tmpdir(), "repo-registry-validate-"));
    });

    afterEach(() => {
      rmSync(tmpRoot, { recursive: true, force: true });
    });

    function registry() {
      const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "repo-a" };
      return new RepoRegistry(tmpRoot, config, logger as never);
    }

    it("throws when the working directory does not exist", () => {
      const r = registry();
      const missing = join(tmpRoot, "does-not-exist");

      expect(() => r.validateWorkingDirectory(missing)).toThrow(
        `Working directory does not exist: ${missing}. Ensure the repository is cloned at this path, or update repos.config.json and REPOS_ROOT_PATH.`,
      );
    });

    it("throws when the directory exists but has no .git entry", () => {
      const r = registry();
      const dir = join(tmpRoot, "no-git");
      mkdirSync(dir);

      expect(() => r.validateWorkingDirectory(dir)).toThrow(
        `Working directory is not a git repository: ${dir}. Expected a .git entry at ${join(dir, ".git")}.`,
      );
    });

    it("accepts a directory with a .git subdirectory (a normal clone)", () => {
      const r = registry();
      const dir = join(tmpRoot, "normal-clone");
      mkdirSync(join(dir, ".git"), { recursive: true });

      expect(() => r.validateWorkingDirectory(dir)).not.toThrow();
    });

    it("accepts a directory with a .git file (a worktree)", () => {
      const r = registry();
      const dir = join(tmpRoot, "worktree-clone");
      mkdirSync(dir);
      writeFileSync(join(dir, ".git"), "gitdir: /elsewhere/.git\n");

      expect(() => r.validateWorkingDirectory(dir)).not.toThrow();
    });

    it("throws when .git exists but is neither a file nor a directory", () => {
      const r = registry();
      const dir = join(tmpRoot, "weird-git");
      mkdirSync(dir);
      const gitDir = join(dir, ".git");
      // A FIFO is neither a regular file nor a directory, exercising the
      // defensive "invalid .git entry" branch.
      execFileSync("mkfifo", [gitDir]);

      expect(() => r.validateWorkingDirectory(dir)).toThrow(
        `Working directory has invalid .git entry: ${gitDir}. Expected a directory (clone) or file (worktree).`,
      );
    });
  });
});

describe("loadRepoRegistry", () => {
  let tmpRoot: string;
  let logger: ReturnType<typeof makeMockLogger>;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "repo-registry-load-"));
    logger = makeMockLogger();
  });

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  function writeConfig(path: string, config: unknown) {
    writeFileSync(path, JSON.stringify(config), "utf-8");
  }

  it("loads and parses a valid config file, applying schema defaults", () => {
    const configPath = join(tmpRoot, "repos.config.json");
    writeConfig(configPath, {
      repos: [
        {
          name: "repo-a",
          directory: "repo-a",
          allowedPaths: ["src/"],
          protectedPaths: [],
          constraints,
        },
      ],
      defaultRepo: "repo-a",
    });

    const registry = loadRepoRegistry(configPath, tmpRoot, logger as never);

    expect(registry.getDefaultRepo().name).toBe("repo-a");
    expect(registry.getDefaultRepo().defaultBranch).toBe("main");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ configPath, repoCount: 1, defaultRepo: "repo-a" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the *.example.json file when the configured path is missing", () => {
    const configPath = join(tmpRoot, "repos.config.json");
    const examplePath = join(tmpRoot, "repos.config.example.json");
    writeConfig(examplePath, {
      repos: [
        {
          name: "example-repo",
          directory: "example-repo",
          allowedPaths: ["src/"],
          protectedPaths: [],
          constraints,
        },
      ],
      defaultRepo: "example-repo",
    });

    const registry = loadRepoRegistry(configPath, tmpRoot, logger as never);

    expect(registry.getDefaultRepo().name).toBe("example-repo");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ expected: configPath, fallback: examplePath }),
      expect.stringContaining("repos.config.json not found"),
    );
  });

  it("throws when neither the configured path nor the example fallback exist", () => {
    const configPath = join(tmpRoot, "repos.config.json");

    expect(() => loadRepoRegistry(configPath, tmpRoot, logger as never)).toThrow(
      /Repo config not found at .*repos\.config\.json and no example fallback at .*repos\.config\.example\.json\./,
    );
  });

  it("throws a zod validation error when the config file's contents are malformed", () => {
    const configPath = join(tmpRoot, "repos.config.json");
    writeConfig(configPath, { repos: [], defaultRepo: "x" });

    // repos must have at least 1 entry (z.array(...).min(1))
    expect(() => loadRepoRegistry(configPath, tmpRoot, logger as never)).toThrow();
  });
});
