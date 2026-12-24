import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RepoRegistry, loadRepoRegistry, type ReposConfig } from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeConfig(overrides: Partial<ReposConfig> = {}): ReposConfig {
  return {
    defaultRepo: "main-repo",
    repos: [
      {
        name: "main-repo",
        directory: "main-repo",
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
      {
        name: "project-repo",
        directory: "project-repo",
        linearProject: "Proj A",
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
      {
        name: "team-repo",
        directory: "team-repo",
        linearTeam: "Team B",
        assigneeMe: true,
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
    ...overrides,
  };
}

describe("RepoRegistry", () => {
  it("throws at construction when defaultRepo does not match any configured repo", () => {
    expect(
      () => new RepoRegistry("/root", makeConfig({ defaultRepo: "missing" }), makeLogger() as never),
    ).toThrow('Default repo "missing" not found in registry');
  });

  it("getRepoByName() / getDefaultRepo() / listRepos() reflect the configured entries", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);

    expect(registry.getRepoByName("main-repo")?.name).toBe("main-repo");
    expect(registry.getRepoByName("missing")).toBeUndefined();
    expect(registry.getDefaultRepo().name).toBe("main-repo");
    expect(registry.listRepos()).toHaveLength(3);
  });

  it("resolveForIssue() matches by Linear project first", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(registry.resolveForIssue("Proj A", undefined).name).toBe("project-repo");
  });

  it("resolveForIssue() falls back to team-based routing when there's no project match", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(registry.resolveForIssue(undefined, "Team B").name).toBe("team-repo");
  });

  it("resolveForIssue() prefers project match over team when both are given and project resolves", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(registry.resolveForIssue("Proj A", "Team B").name).toBe("project-repo");
  });

  it("resolveForIssue() throws when a project is given but unmatched and there's no team fallback", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(() => registry.resolveForIssue("Unknown Project", undefined)).toThrow(
      'No repo mapped to Linear project "Unknown Project"',
    );
  });

  it("resolveForIssue() falls back to the default repo when project is unmatched but a team is also given", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(registry.resolveForIssue("Unknown Project", "Unknown Team").name).toBe("main-repo");
  });

  it("resolveForIssue() falls back to the default repo when neither project nor team is given", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(registry.resolveForIssue(undefined, undefined).name).toBe("main-repo");
  });

  it("resolveWorkingDirectory() joins a relative directory under the repos root", () => {
    const registry = new RepoRegistry("/repos-root", makeConfig(), makeLogger() as never);
    const entry = registry.getRepoByName("main-repo")!;
    expect(registry.resolveWorkingDirectory(entry)).toBe(join("/repos-root", "main-repo"));
  });

  it("resolveWorkingDirectory() returns an absolute directory unchanged (not joined under the root)", () => {
    const registry = new RepoRegistry(
      "/repos-root",
      makeConfig({
        repos: [
          {
            name: "abs-repo",
            directory: "/elsewhere/abs-repo",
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
        defaultRepo: "abs-repo",
      }),
      makeLogger() as never,
    );
    expect(registry.resolveWorkingDirectory(registry.getDefaultRepo())).toBe("/elsewhere/abs-repo");
  });
});

describe("RepoRegistry.validateWorkingDirectory", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("throws when the working directory does not exist", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory(join(dir, "missing"))).toThrow(
      "Working directory does not exist",
    );
  });

  it("throws when the directory exists but has no .git entry", () => {
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory(dir)).toThrow("is not a git repository");
  });

  it("passes when .git is a directory (a normal clone)", () => {
    mkdirSync(join(dir, ".git"));
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
  });

  it("passes when .git is a file (a worktree)", () => {
    writeFileSync(join(dir, ".git"), "gitdir: /somewhere/else\n");
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory(dir)).not.toThrow();
  });

  it("throws when the given path is a file rather than a directory", () => {
    const filePath = join(dir, "not-a-dir");
    writeFileSync(filePath, "content");
    const registry = new RepoRegistry("/root", makeConfig(), makeLogger() as never);
    // existsSync(filePath/.git) is false, so this surfaces as the "not a git repository" branch.
    expect(() => registry.validateWorkingDirectory(filePath)).toThrow("is not a git repository");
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

  it("loads and parses the config file at the given path", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify(makeConfig()));
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, "/repos-root", logger as never);

    expect(registry.getDefaultRepo().name).toBe("main-repo");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repoCount: 3, defaultRepo: "main-repo" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the *.example.json template when the configured path is missing but an example exists", () => {
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    writeFileSync(examplePath, JSON.stringify(makeConfig()));
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, "/repos-root", logger as never);

    expect(registry.getDefaultRepo().name).toBe("main-repo");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ expected: configPath, fallback: examplePath }),
      expect.stringContaining("repos.config.json not found"),
    );
  });

  it("throws when neither the configured path nor an example fallback exists", () => {
    const configPath = join(dir, "repos.config.json");
    expect(() => loadRepoRegistry(configPath, "/repos-root", makeLogger() as never)).toThrow(
      "Repo config not found",
    );
  });

  it("throws when the config file contains JSON that fails schema validation", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "x" }));
    expect(() => loadRepoRegistry(configPath, "/repos-root", makeLogger() as never)).toThrow();
  });
});
