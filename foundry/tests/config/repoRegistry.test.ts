import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RepoRegistry,
  loadRepoRegistry,
  type ReposConfig,
  type RepoEntry,
} from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeConstraints() {
  return {
    requiredChecks: ["lint"],
    maxFilesChanged: 10,
    maxDiffLines: 100,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };
}

function makeEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "org/repo",
    directory: "repo",
    defaultBranch: "main",
    allowedPaths: [],
    protectedPaths: [],
    constraints: makeConstraints(),
    ...overrides,
  };
}

describe("RepoRegistry", () => {
  it("throws when the configured defaultRepo is not among the repo entries", () => {
    const config: ReposConfig = {
      repos: [makeEntry({ name: "a" })],
      defaultRepo: "missing-repo",
    };
    expect(() => new RepoRegistry("/base", config, makeLogger() as never)).toThrow(
      /Default repo "missing-repo" not found/,
    );
  });

  it("getRepoByName returns the matching entry and undefined for unknown names", () => {
    const entry = makeEntry({ name: "a" });
    const config: ReposConfig = { repos: [entry], defaultRepo: "a" };
    const registry = new RepoRegistry("/base", config, makeLogger() as never);

    expect(registry.getRepoByName("a")).toBe(entry);
    expect(registry.getRepoByName("nope")).toBeUndefined();
  });

  it("getDefaultRepo returns the resolved default entry", () => {
    const entry = makeEntry({ name: "a" });
    const config: ReposConfig = { repos: [entry], defaultRepo: "a" };
    const registry = new RepoRegistry("/base", config, makeLogger() as never);

    expect(registry.getDefaultRepo()).toBe(entry);
  });

  it("getRepoByLinearProject resolves by configured linearProject name", () => {
    const entry = makeEntry({ name: "a", linearProject: "ProjectA" });
    const config: ReposConfig = { repos: [entry], defaultRepo: "a" };
    const registry = new RepoRegistry("/base", config, makeLogger() as never);

    expect(registry.getRepoByLinearProject("ProjectA")).toBe(entry);
    expect(registry.getRepoByLinearProject("Unknown")).toBeUndefined();
  });

  it("listRepos returns all configured entries", () => {
    const a = makeEntry({ name: "a" });
    const b = makeEntry({ name: "b" });
    const config: ReposConfig = { repos: [a, b], defaultRepo: "a" };
    const registry = new RepoRegistry("/base", config, makeLogger() as never);

    expect(registry.listRepos()).toEqual([a, b]);
  });

  describe("resolveForIssue", () => {
    it("resolves by exact Linear project match first", () => {
      const a = makeEntry({ name: "a", linearProject: "ProjectA" });
      const b = makeEntry({ name: "b", linearTeam: "TeamB", assigneeMe: true });
      const config: ReposConfig = { repos: [a, b], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(registry.resolveForIssue("ProjectA", "TeamB")).toBe(a);
    });

    it("falls back to team-based routing when project is absent", () => {
      const a = makeEntry({ name: "a", linearProject: "ProjectA" });
      const b = makeEntry({ name: "b", linearTeam: "TeamB", assigneeMe: true });
      const config: ReposConfig = { repos: [a, b], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(registry.resolveForIssue(undefined, "TeamB")).toBe(b);
    });

    it("falls back to team-based routing when project is provided but unmatched and team matches", () => {
      const a = makeEntry({ name: "a", linearProject: "ProjectA" });
      const b = makeEntry({ name: "b", linearTeam: "TeamB", assigneeMe: true });
      const config: ReposConfig = { repos: [a, b], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(registry.resolveForIssue("UnknownProject", "TeamB")).toBe(b);
    });

    it("throws when project is given, unmatched, and no team is given", () => {
      const a = makeEntry({ name: "a", linearProject: "ProjectA" });
      const config: ReposConfig = { repos: [a], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(() => registry.resolveForIssue("UnknownProject", undefined)).toThrow(
        /No repo mapped to Linear project "UnknownProject"/,
      );
    });

    it("falls back to the default repo (no throw) when BOTH project and team are given but unmatched", () => {
      // The route only throws for unmatched project with NO team argument at all;
      // when a team argument is present (even if it doesn't match), it falls
      // through to the default-repo fallback instead.
      const a = makeEntry({ name: "a", linearProject: "ProjectA" });
      const config: ReposConfig = { repos: [a], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(registry.resolveForIssue("UnknownProject", "UnknownTeam")).toBe(a);
    });

    it("falls back to the default repo when neither project nor team is given", () => {
      const a = makeEntry({ name: "a" });
      const config: ReposConfig = { repos: [a], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(registry.resolveForIssue()).toBe(a);
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("resolves a relative directory against the repos root path", () => {
      const entry = makeEntry({ name: "a", directory: "sub/repo" });
      const config: ReposConfig = { repos: [entry], defaultRepo: "a" };
      const registry = new RepoRegistry("/base/root", config, makeLogger() as never);

      expect(registry.resolveWorkingDirectory(entry)).toBe(join("/base/root", "sub/repo"));
    });

    it("returns an absolute directory unchanged (resolved)", () => {
      const entry = makeEntry({ name: "a", directory: "/abs/path/repo" });
      const config: ReposConfig = { repos: [entry], defaultRepo: "a" };
      const registry = new RepoRegistry("/base/root", config, makeLogger() as never);

      expect(registry.resolveWorkingDirectory(entry)).toBe("/abs/path/repo");
    });
  });

  describe("validateWorkingDirectory", () => {
    let tmp: string;

    afterEach(() => {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    });

    it("passes for a directory containing a .git directory (normal clone)", () => {
      tmp = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
      mkdirSync(join(tmp, ".git"));
      const config: ReposConfig = { repos: [makeEntry({ name: "a" })], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(() => registry.validateWorkingDirectory(tmp)).not.toThrow();
    });

    it("passes for a directory containing a .git FILE (worktree)", () => {
      tmp = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
      writeFileSync(join(tmp, ".git"), "gitdir: /somewhere/else\n");
      const config: ReposConfig = { repos: [makeEntry({ name: "a" })], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(() => registry.validateWorkingDirectory(tmp)).not.toThrow();
    });

    it("throws when the working directory does not exist", () => {
      const config: ReposConfig = { repos: [makeEntry({ name: "a" })], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(() => registry.validateWorkingDirectory("/definitely/not/a/real/path")).toThrow(
        /Working directory does not exist/,
      );
    });

    it("throws when the directory exists but has no .git entry", () => {
      tmp = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
      const config: ReposConfig = { repos: [makeEntry({ name: "a" })], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(() => registry.validateWorkingDirectory(tmp)).toThrow(
        /not a git repository/,
      );
    });

    it("throws when .git exists but is neither a file nor a directory (symlink to nowhere)", () => {
      tmp = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
      symlinkSync("/nonexistent/target", join(tmp, ".git"));
      const config: ReposConfig = { repos: [makeEntry({ name: "a" })], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      // A dangling symlink makes existsSync(gitDir) false (it follows the link),
      // so this is treated the same as "no .git entry at all".
      expect(() => registry.validateWorkingDirectory(tmp)).toThrow(/not a git repository/);
    });

    it("throws when .git exists but is a FIFO (neither a regular file nor a directory)", () => {
      tmp = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
      const gitPath = join(tmp, ".git");
      try {
        execFileSync("mkfifo", [gitPath]);
      } catch {
        // mkfifo unavailable on this platform/runner -- skip this boundary case.
        return;
      }
      const config: ReposConfig = { repos: [makeEntry({ name: "a" })], defaultRepo: "a" };
      const registry = new RepoRegistry("/base", config, makeLogger() as never);

      expect(() => registry.validateWorkingDirectory(tmp)).toThrow(
        /invalid \.git entry/,
      );
    });
  });
});

describe("loadRepoRegistry", () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("loads a valid repos.config.json from the given path", () => {
    dir = mkdtempSync(join(tmpdir(), "load-repo-registry-test-"));
    const configPath = join(dir, "repos.config.json");
    const config = {
      repos: [
        {
          name: "org/repo",
          directory: "repo",
          allowedPaths: [],
          protectedPaths: [],
          constraints: makeConstraints(),
        },
      ],
      defaultRepo: "org/repo",
    };
    writeFileSync(configPath, JSON.stringify(config));
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, dir, logger as never);

    expect(registry.getDefaultRepo().name).toBe("org/repo");
    // defaultBranch has a schema default of "main" when omitted
    expect(registry.getDefaultRepo().defaultBranch).toBe("main");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repoCount: 1, defaultRepo: "org/repo" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the *.example.json template when the configured path is missing", () => {
    dir = mkdtempSync(join(tmpdir(), "load-repo-registry-test-"));
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    const config = {
      repos: [
        {
          name: "example/repo",
          directory: "repo",
          allowedPaths: [],
          protectedPaths: [],
          constraints: makeConstraints(),
        },
      ],
      defaultRepo: "example/repo",
    };
    writeFileSync(examplePath, JSON.stringify(config));
    const logger = makeLogger();

    const registry = loadRepoRegistry(configPath, dir, logger as never);

    expect(registry.getDefaultRepo().name).toBe("example/repo");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ expected: configPath, fallback: examplePath }),
      expect.stringContaining("falling back to the committed example"),
    );
  });

  it("throws when neither the configured path nor the example fallback exists", () => {
    dir = mkdtempSync(join(tmpdir(), "load-repo-registry-test-"));
    const configPath = join(dir, "repos.config.json");
    const logger = makeLogger();

    expect(() => loadRepoRegistry(configPath, dir, logger as never)).toThrow(
      /Repo config not found/,
    );
  });

  it("throws (zod validation error) when the config file is structurally invalid", () => {
    dir = mkdtempSync(join(tmpdir(), "load-repo-registry-test-"));
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "x" }));
    const logger = makeLogger();

    // repos must have at least 1 entry (z.array(...).min(1))
    expect(() => loadRepoRegistry(configPath, dir, logger as never)).toThrow();
  });

  it("throws a JSON parse error when the config file is not valid JSON", () => {
    dir = mkdtempSync(join(tmpdir(), "load-repo-registry-test-"));
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, "{ not valid json");
    const logger = makeLogger();

    expect(() => loadRepoRegistry(configPath, dir, logger as never)).toThrow();
  });
});
