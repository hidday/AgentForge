import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRepoRegistry, RepoRegistry, type ReposConfig } from "../../src/config/repoRegistry.js";

function makeLogger() {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } as unknown as import("../../src/utils/logger.js").Logger;
}

const baseConstraints = {
  requiredChecks: [],
  maxFilesChanged: 10,
  maxDiffLines: 500,
  forbiddenPatterns: [],
  mustNotTouch: [],
};

function makeConfig(overrides: Partial<ReposConfig> = {}): ReposConfig {
  return {
    repos: [
      {
        name: "repo-a",
        directory: "repo-a",
        linearProject: "Project A",
        defaultBranch: "main",
        allowedPaths: ["src/"],
        protectedPaths: [],
        constraints: baseConstraints,
      },
      {
        name: "repo-b",
        directory: "repo-b",
        linearTeam: "Team B",
        assigneeMe: true,
        defaultBranch: "main",
        allowedPaths: ["src/"],
        protectedPaths: [],
        constraints: baseConstraints,
      },
    ],
    defaultRepo: "repo-a",
    ...overrides,
  };
}

describe("RepoRegistry", () => {
  it("throws if the configured default repo is not present in the repos list", () => {
    const logger = makeLogger();
    expect(() => new RepoRegistry("/root", makeConfig({ defaultRepo: "missing" }), logger)).toThrow(
      /Default repo "missing" not found in registry/,
    );
  });

  it("getRepoByName / getRepoByLinearProject / getDefaultRepo return the right entries", () => {
    const logger = makeLogger();
    const registry = new RepoRegistry("/root", makeConfig(), logger);
    expect(registry.getRepoByName("repo-a")?.name).toBe("repo-a");
    expect(registry.getRepoByName("nope")).toBeUndefined();
    expect(registry.getRepoByLinearProject("Project A")?.name).toBe("repo-a");
    expect(registry.getDefaultRepo().name).toBe("repo-a");
  });

  it("listRepos returns every configured entry", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
    expect(registry.listRepos().map((r) => r.name).sort()).toEqual(["repo-a", "repo-b"]);
  });

  describe("resolveForIssue", () => {
    it("resolves by exact Linear project match first", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      expect(registry.resolveForIssue("Project A", "Team B").name).toBe("repo-a");
    });

    it("falls back to team-based routing when project doesn't match", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      expect(registry.resolveForIssue(undefined, "Team B").name).toBe("repo-b");
    });

    it("throws when a project is provided but unmatched and no team is given", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      expect(() => registry.resolveForIssue("Unknown Project", undefined)).toThrow(
        /No repo mapped to Linear project "Unknown Project"/,
      );
    });

    it("falls back to the default repo when neither project nor team match and no project given", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      expect(registry.resolveForIssue(undefined, "Unknown Team").name).toBe("repo-a");
    });

    it("falls back to the default repo when project is unmatched but a team is also given and matches nothing", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      expect(registry.resolveForIssue("Unknown", "Unknown Team").name).toBe("repo-a");
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("resolves a relative directory against reposRootPath", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      const entry = registry.getRepoByName("repo-a")!;
      expect(registry.resolveWorkingDirectory(entry)).toBe(join("/root", "repo-a"));
    });

    it("returns an absolute directory unchanged (resolved)", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      const entry = { ...registry.getRepoByName("repo-a")!, directory: "/elsewhere/repo-a" };
      expect(registry.resolveWorkingDirectory(entry)).toBe("/elsewhere/repo-a");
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

    it("throws when the directory does not exist", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      expect(() => registry.validateWorkingDirectory(join(dir, "nope"))).toThrow(
        /Working directory does not exist/,
      );
    });

    it("throws when the directory has no .git entry", () => {
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      expect(() => registry.validateWorkingDirectory(dir)).toThrow(
        /Working directory is not a git repository/,
      );
    });

    it("succeeds when .git is a directory (normal clone)", () => {
      mkdirSync(join(dir, ".git"));
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
      expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
    });

    it("succeeds when .git is a file (worktree)", () => {
      writeFileSync(join(dir, ".git"), "gitdir: /somewhere/.git/worktrees/x");
      const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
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

  it("loads and parses a valid config file", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify(makeConfig()));
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, "/root", logger);

    expect(registry.getDefaultRepo().name).toBe("repo-a");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repoCount: 2, defaultRepo: "repo-a" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the *.example.json template when the configured path is missing", () => {
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    writeFileSync(examplePath, JSON.stringify(makeConfig({ defaultRepo: "repo-b" })));
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, "/root", logger);

    expect(registry.getDefaultRepo().name).toBe("repo-b");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ expected: configPath, fallback: examplePath }),
      expect.stringContaining("falling back to the committed example"),
    );
  });

  it("throws when neither the config path nor the example fallback exist", () => {
    const configPath = join(dir, "repos.config.json");
    expect(() => loadRepoRegistry(configPath, "/root", makeLogger())).toThrow(
      /Repo config not found/,
    );
  });

  it("throws when the config file contents fail schema validation", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "repo-a" }));
    expect(() => loadRepoRegistry(configPath, "/root", makeLogger())).toThrow();
  });
});
