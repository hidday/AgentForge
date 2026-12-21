import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RepoRegistry,
  loadRepoRegistry,
  type ReposConfig,
  type RepoConstraints,
} from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeConstraints(): RepoConstraints {
  return {
    requiredChecks: [],
    maxFilesChanged: 20,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };
}

function makeConfig(overrides: Partial<ReposConfig> = {}): ReposConfig {
  return {
    repos: [
      {
        name: "widgets",
        directory: "widgets",
        defaultBranch: "main",
        allowedPaths: ["src"],
        protectedPaths: [],
        constraints: makeConstraints(),
      },
      {
        name: "gadgets",
        directory: "gadgets",
        linearProject: "Gadgets Project",
        linearTeam: "GAD",
        assigneeMe: true,
        defaultBranch: "main",
        allowedPaths: ["src"],
        protectedPaths: [],
        constraints: makeConstraints(),
      },
    ],
    defaultRepo: "widgets",
    ...overrides,
  };
}

describe("RepoRegistry constructor", () => {
  it("throws when defaultRepo does not match any configured repo", () => {
    expect(
      () => new RepoRegistry("/repos", makeConfig({ defaultRepo: "missing" }), makeLogger() as never),
    ).toThrow(/Default repo "missing" not found/);
  });
});

describe("RepoRegistry lookups", () => {
  let registry: RepoRegistry;

  beforeEach(() => {
    registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
  });

  it("getRepoByName returns the matching entry", () => {
    expect(registry.getRepoByName("gadgets")?.name).toBe("gadgets");
  });

  it("getRepoByName returns undefined for an unknown name", () => {
    expect(registry.getRepoByName("nope")).toBeUndefined();
  });

  it("getRepoByLinearProject returns the matching entry", () => {
    expect(registry.getRepoByLinearProject("Gadgets Project")?.name).toBe("gadgets");
  });

  it("getDefaultRepo returns the configured default", () => {
    expect(registry.getDefaultRepo().name).toBe("widgets");
  });

  it("listRepos returns all configured entries", () => {
    expect(registry.listRepos().map((r) => r.name).sort()).toEqual(["gadgets", "widgets"]);
  });
});

describe("RepoRegistry.resolveForIssue", () => {
  let registry: RepoRegistry;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    logger = makeLogger();
    registry = new RepoRegistry("/repos", makeConfig(), logger as never);
  });

  it("resolves by exact Linear project name match", () => {
    expect(registry.resolveForIssue("Gadgets Project").name).toBe("gadgets");
  });

  it("resolves by team when no project is given", () => {
    expect(registry.resolveForIssue(undefined, "GAD").name).toBe("gadgets");
  });

  it("prefers project match over team when both are given and project matches", () => {
    expect(registry.resolveForIssue("Gadgets Project", "GAD").name).toBe("gadgets");
  });

  it("throws when a project is given, unmatched, and no team is given", () => {
    expect(() => registry.resolveForIssue("Unknown Project")).toThrow(
      /No repo mapped to Linear project "Unknown Project"/,
    );
  });

  it("falls back to team when project is given but unmatched and team matches", () => {
    expect(registry.resolveForIssue("Unknown Project", "GAD").name).toBe("gadgets");
  });

  it("falls back to the default repo when neither project nor team is given", () => {
    expect(registry.resolveForIssue().name).toBe("widgets");
    expect(logger.debug).toHaveBeenCalled();
  });

  it("falls back to the default repo when team is given but unmatched", () => {
    expect(registry.resolveForIssue(undefined, "UNKNOWN").name).toBe("widgets");
  });
});

describe("RepoRegistry.resolveWorkingDirectory", () => {
  let registry: RepoRegistry;

  beforeEach(() => {
    registry = new RepoRegistry("/repos/root", makeConfig(), makeLogger() as never);
  });

  it("resolves a relative directory under the repos root path", () => {
    const entry = registry.getRepoByName("widgets")!;
    expect(registry.resolveWorkingDirectory(entry)).toBe(join("/repos/root", "widgets"));
  });

  it("resolves an absolute directory as-is", () => {
    const entry = { ...registry.getRepoByName("widgets")!, directory: "/absolute/widgets" };
    expect(registry.resolveWorkingDirectory(entry)).toBe("/absolute/widgets");
  });
});

describe("RepoRegistry.validateWorkingDirectory", () => {
  let dir: string;
  let registry: RepoRegistry;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
    registry = new RepoRegistry(dir, makeConfig(), makeLogger() as never);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("throws when the working directory does not exist", () => {
    expect(() => registry.validateWorkingDirectory(join(dir, "missing"))).toThrow(
      /Working directory does not exist/,
    );
  });

  it("throws when the directory exists but has no .git entry", () => {
    const repoDir = join(dir, "no-git");
    mkdirSync(repoDir);
    expect(() => registry.validateWorkingDirectory(repoDir)).toThrow(
      /Working directory is not a git repository/,
    );
  });

  it("succeeds when .git is a directory (a normal clone)", () => {
    const repoDir = join(dir, "clone-repo");
    mkdirSync(join(repoDir, ".git"), { recursive: true });
    expect(() => registry.validateWorkingDirectory(repoDir)).not.toThrow();
  });

  it("succeeds when .git is a file (a worktree)", () => {
    const repoDir = join(dir, "worktree-repo");
    mkdirSync(repoDir);
    writeFileSync(join(repoDir, ".git"), "gitdir: /somewhere/else\n");
    expect(() => registry.validateWorkingDirectory(repoDir)).not.toThrow();
  });

  it("throws when the working directory path is actually a file (no .git entry reachable)", () => {
    const filePath = join(dir, "not-a-dir");
    writeFileSync(filePath, "not a directory");
    expect(() => registry.validateWorkingDirectory(filePath)).toThrow(
      /Working directory is not a git repository/,
    );
  });
});

describe("loadRepoRegistry", () => {
  let dir: string;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "repo-registry-load-test-"));
    logger = makeLogger();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("loads a valid config file from disk", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify(makeConfig()));

    const registry = loadRepoRegistry(configPath, dir, logger as never);

    expect(registry.getDefaultRepo().name).toBe("widgets");
    expect(logger.info).toHaveBeenCalled();
  });

  it("falls back to the .example.json file when the configured path is missing", () => {
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    writeFileSync(examplePath, JSON.stringify(makeConfig()));

    const registry = loadRepoRegistry(configPath, dir, logger as never);

    expect(registry.getDefaultRepo().name).toBe("widgets");
    expect(logger.warn).toHaveBeenCalled();
  });

  it("throws when neither the config file nor its example fallback exist", () => {
    const configPath = join(dir, "repos.config.json");
    expect(() => loadRepoRegistry(configPath, dir, logger as never)).toThrow(
      /Repo config not found/,
    );
  });

  it("throws when the config file contains invalid JSON schema", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "widgets" }));
    expect(() => loadRepoRegistry(configPath, dir, logger as never)).toThrow();
  });

  it("applies the default defaultBranch of 'main' when omitted from a repo entry", () => {
    const configPath = join(dir, "repos.config.json");
    const config = {
      repos: [
        {
          name: "widgets",
          directory: "widgets",
          allowedPaths: [],
          protectedPaths: [],
          constraints: makeConstraints(),
        },
      ],
      defaultRepo: "widgets",
    };
    writeFileSync(configPath, JSON.stringify(config));

    const registry = loadRepoRegistry(configPath, dir, logger as never);

    expect(registry.getDefaultRepo().defaultBranch).toBe("main");
  });
});
