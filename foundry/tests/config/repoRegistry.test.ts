import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RepoRegistry, loadRepoRegistry, type ReposConfig } from "../../src/config/repoRegistry.js";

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

function makeConfig(overrides: Partial<ReposConfig> = {}): ReposConfig {
  return {
    defaultRepo: "main-repo",
    repos: [
      {
        name: "main-repo",
        directory: "main-repo",
        linearProject: "Roadmap",
        defaultBranch: "main",
        allowedPaths: ["src/"],
        protectedPaths: [],
        constraints: makeConstraints(),
      },
      {
        name: "team-repo",
        directory: "team-repo",
        linearTeam: "Engineering",
        assigneeMe: true,
        defaultBranch: "main",
        allowedPaths: ["src/"],
        protectedPaths: [],
        constraints: makeConstraints(),
      },
    ],
    ...overrides,
  };
}

describe("RepoRegistry", () => {
  it("throws when the default repo is not present among the configured repos", () => {
    const config = makeConfig({ defaultRepo: "missing-repo" });
    expect(() => new RepoRegistry("/repos", config, makeLogger() as never)).toThrow(
      /Default repo "missing-repo" not found/,
    );
  });

  describe("getRepoByName / getDefaultRepo / listRepos", () => {
    it("looks up repos by name and exposes the default and full list", () => {
      const config = makeConfig();
      const registry = new RepoRegistry("/repos", config, makeLogger() as never);

      expect(registry.getRepoByName("team-repo")?.name).toBe("team-repo");
      expect(registry.getRepoByName("nope")).toBeUndefined();
      expect(registry.getDefaultRepo().name).toBe("main-repo");
      expect(registry.listRepos()).toHaveLength(2);
    });
  });

  describe("getRepoByLinearProject", () => {
    it("returns the repo mapped to a Linear project", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
      expect(registry.getRepoByLinearProject("Roadmap")?.name).toBe("main-repo");
    });

    it("returns undefined for an unmapped project", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
      expect(registry.getRepoByLinearProject("Unknown")).toBeUndefined();
    });
  });

  describe("resolveForIssue", () => {
    it("resolves by exact Linear project match first", () => {
      const logger = makeLogger();
      const registry = new RepoRegistry("/repos", makeConfig(), logger as never);

      const repo = registry.resolveForIssue("Roadmap", "Engineering");

      expect(repo.name).toBe("main-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { project: "Roadmap", repo: "main-repo" },
        "Resolved repo from Linear project",
      );
    });

    it("falls back to team-based routing when project doesn't match", () => {
      const logger = makeLogger();
      const registry = new RepoRegistry("/repos", makeConfig(), logger as never);

      const repo = registry.resolveForIssue(undefined, "Engineering");

      expect(repo.name).toBe("team-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { team: "Engineering", repo: "team-repo" },
        "Resolved repo from Linear team",
      );
    });

    it("throws when a project is given but unmatched and there is no team fallback", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);

      expect(() => registry.resolveForIssue("Unknown Project")).toThrow(
        /No repo mapped to Linear project "Unknown Project"/,
      );
    });

    it("falls back to the default repo when neither project nor team is given", () => {
      const logger = makeLogger();
      const registry = new RepoRegistry("/repos", makeConfig(), logger as never);

      const repo = registry.resolveForIssue();

      expect(repo.name).toBe("main-repo");
      expect(logger.debug).toHaveBeenCalledWith(
        { fallback: "main-repo" },
        "Issue has no Linear project or team match, using default repo",
      );
    });

    it("falls back to the default repo when project is unmatched but a team is also given (no throw)", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);

      const repo = registry.resolveForIssue("Unknown Project", "Unknown Team");

      expect(repo.name).toBe("main-repo");
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("resolves a relative directory against reposRootPath", () => {
      const registry = new RepoRegistry("/repos-root", makeConfig(), makeLogger() as never);
      const entry = registry.getRepoByName("main-repo")!;

      expect(registry.resolveWorkingDirectory(entry)).toBe(join("/repos-root", "main-repo"));
    });

    it("uses an absolute directory as-is", () => {
      const config = makeConfig();
      config.repos[0]!.directory = "/absolute/path/repo";
      const registry = new RepoRegistry("/repos-root", config, makeLogger() as never);
      const entry = registry.getRepoByName("main-repo")!;

      expect(registry.resolveWorkingDirectory(entry)).toBe("/absolute/path/repo");
    });
  });

  describe("validateWorkingDirectory", () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it("throws when the working directory does not exist", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
      expect(() => registry.validateWorkingDirectory(join(dir, "missing"))).toThrow(
        /does not exist/,
      );
    });

    it("throws when the directory has no .git entry", () => {
      const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
      expect(() => registry.validateWorkingDirectory(dir)).toThrow(/is not a git repository/);
    });

    it("passes when .git is a directory (a normal clone)", () => {
      mkdirSync(join(dir, ".git"));
      const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
      expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
    });

    it("passes when .git is a file (a worktree)", () => {
      writeFileSync(join(dir, ".git"), "gitdir: /somewhere/else");
      const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
      expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
    });
  });
});

describe("loadRepoRegistry", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "repo-registry-load-test-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("loads and parses a valid repos.config.json", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify(makeConfig()));
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, "/repos-root", logger as never);

    expect(registry.getDefaultRepo().name).toBe("main-repo");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ configPath, repoCount: 2, defaultRepo: "main-repo" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the .example.json file when the configured path is missing", () => {
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    writeFileSync(examplePath, JSON.stringify(makeConfig()));
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, "/repos-root", logger as never);

    expect(registry.getDefaultRepo().name).toBe("main-repo");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ expected: configPath, fallback: examplePath }),
      expect.stringContaining("falling back to the committed example"),
    );
  });

  it("throws when neither the config nor an example fallback exists", () => {
    const configPath = join(dir, "repos.config.json");

    expect(() => loadRepoRegistry(configPath, "/repos-root", makeLogger() as never)).toThrow(
      /Repo config not found/,
    );
  });

  it("throws when the config file contains invalid JSON against the schema", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "x" }));

    expect(() => loadRepoRegistry(configPath, "/repos-root", makeLogger() as never)).toThrow();
  });
});
