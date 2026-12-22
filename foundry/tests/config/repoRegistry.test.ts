import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RepoRegistry,
  loadRepoRegistry,
  type ReposConfig,
  type RepoEntry,
} from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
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

function makeEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-a",
    directory: "repo-a",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [],
    constraints: makeConstraints(),
    ...overrides,
  };
}

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "repoRegistry-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("RepoRegistry construction", () => {
  it("throws when defaultRepo does not match any configured repo", () => {
    const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "does-not-exist" };
    expect(() => new RepoRegistry("/repos", config, makeLogger())).toThrow(
      /Default repo "does-not-exist" not found/,
    );
  });

  it("indexes repos by name, linearProject, and linearTeam", () => {
    const config: ReposConfig = {
      repos: [
        makeEntry({ name: "repo-a", linearProject: "Project A" }),
        makeEntry({ name: "repo-b", directory: "repo-b", linearTeam: "TEAM-B", assigneeMe: true }),
      ],
      defaultRepo: "repo-a",
    };
    const registry = new RepoRegistry("/repos", config, makeLogger());
    expect(registry.getRepoByName("repo-a")?.name).toBe("repo-a");
    expect(registry.getRepoByLinearProject("Project A")?.name).toBe("repo-a");
    expect(registry.getRepoByName("missing")).toBeUndefined();
    expect(registry.listRepos()).toHaveLength(2);
    expect(registry.getDefaultRepo().name).toBe("repo-a");
  });
});

describe("RepoRegistry.resolveForIssue", () => {
  function buildRegistry() {
    const config: ReposConfig = {
      repos: [
        makeEntry({ name: "repo-a", linearProject: "Project A" }),
        makeEntry({ name: "repo-b", directory: "repo-b", linearTeam: "TEAM-B" }),
        makeEntry({ name: "repo-default", directory: "repo-default" }),
      ],
      defaultRepo: "repo-default",
    };
    const logger = makeLogger();
    return { registry: new RepoRegistry("/repos", config, logger), logger };
  }

  it("resolves by exact Linear project match first", () => {
    const { registry, logger } = buildRegistry();
    const entry = registry.resolveForIssue("Project A", "TEAM-B");
    expect(entry.name).toBe("repo-a");
    expect(logger.debug).toHaveBeenCalledWith(
      { project: "Project A", repo: "repo-a" },
      "Resolved repo from Linear project",
    );
  });

  it("falls back to team-based routing when project is absent", () => {
    const { registry, logger } = buildRegistry();
    const entry = registry.resolveForIssue(undefined, "TEAM-B");
    expect(entry.name).toBe("repo-b");
    expect(logger.debug).toHaveBeenCalledWith(
      { team: "TEAM-B", repo: "repo-b" },
      "Resolved repo from Linear team",
    );
  });

  it("falls back to team-based routing when the project is unmatched but a team is given", () => {
    const { registry } = buildRegistry();
    const entry = registry.resolveForIssue("Unknown Project", "TEAM-B");
    expect(entry.name).toBe("repo-b");
  });

  it("throws when a project is given, unmatched, and no team is provided", () => {
    const { registry } = buildRegistry();
    expect(() => registry.resolveForIssue("Unknown Project", undefined)).toThrow(
      /No repo mapped to Linear project "Unknown Project"/,
    );
  });

  it("falls back to the default repo when project and team are both unmatched", () => {
    const { registry, logger } = buildRegistry();
    const entry = registry.resolveForIssue("Unknown Project", "Unknown Team");
    expect(entry.name).toBe("repo-default");
    expect(logger.debug).toHaveBeenCalledWith(
      { fallback: "repo-default" },
      "Issue has no Linear project or team match, using default repo",
    );
  });

  it("falls back to the default repo when neither project nor team are given", () => {
    const { registry } = buildRegistry();
    expect(registry.resolveForIssue().name).toBe("repo-default");
  });
});

describe("RepoRegistry.resolveWorkingDirectory", () => {
  it("resolves an absolute directory as-is", () => {
    const config: ReposConfig = {
      repos: [makeEntry({ directory: "/abs/path/repo" })],
      defaultRepo: "repo-a",
    };
    const registry = new RepoRegistry("/repos-root", config, makeLogger());
    expect(registry.resolveWorkingDirectory(registry.getDefaultRepo())).toBe("/abs/path/repo");
  });

  it("joins a relative directory onto the repos root path", () => {
    const config: ReposConfig = {
      repos: [makeEntry({ directory: "repo-a" })],
      defaultRepo: "repo-a",
    };
    const registry = new RepoRegistry("/repos-root", config, makeLogger());
    expect(registry.resolveWorkingDirectory(registry.getDefaultRepo())).toBe("/repos-root/repo-a");
  });
});

describe("RepoRegistry.validateWorkingDirectory", () => {
  const config: ReposConfig = { repos: [makeEntry()], defaultRepo: "repo-a" };
  const registry = new RepoRegistry("/repos-root", config, makeLogger());

  it("throws when the working directory does not exist", () => {
    expect(() => registry.validateWorkingDirectory("/no/such/path/at/all")).toThrow(
      /Working directory does not exist/,
    );
  });

  it("throws when the directory exists but has no .git entry", () => {
    const dir = makeTempDir();
    expect(() => registry.validateWorkingDirectory(dir)).toThrow(
      /Working directory is not a git repository/,
    );
  });

  it("passes when .git is a directory (a normal clone)", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, ".git"));
    expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
  });

  it("passes when .git is a file (a worktree pointer)", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, ".git"), "gitdir: /somewhere/else\n");
    expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
  });
});

describe("loadRepoRegistry", () => {
  function writeConfig(path: string, overrides: Partial<ReposConfig> = {}) {
    const config: ReposConfig = {
      repos: [makeEntry()],
      defaultRepo: "repo-a",
      ...overrides,
    };
    writeFileSync(path, JSON.stringify(config), "utf-8");
  }

  it("loads and parses a valid config file into a RepoRegistry", () => {
    const dir = makeTempDir();
    const configPath = join(dir, "repos.config.json");
    writeConfig(configPath);
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, dir, logger);

    expect(registry.getDefaultRepo().name).toBe("repo-a");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repoCount: 1, defaultRepo: "repo-a" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the .example.json file when the configured path is missing, and warns", () => {
    const dir = makeTempDir();
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    writeConfig(examplePath);
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, dir, logger);

    expect(registry.getDefaultRepo().name).toBe("repo-a");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ expected: configPath, fallback: examplePath }),
      expect.stringContaining("repos.config.json not found"),
    );
  });

  it("throws when neither the config nor the example fallback exist", () => {
    const dir = makeTempDir();
    const configPath = join(dir, "repos.config.json");
    expect(() => loadRepoRegistry(configPath, dir, makeLogger())).toThrow(
      /Repo config not found/,
    );
  });

  it("propagates a schema validation error for a malformed config file", () => {
    const dir = makeTempDir();
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "x" }), "utf-8");
    expect(() => loadRepoRegistry(configPath, dir, makeLogger())).toThrow();
  });
});
