import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolve, join } from "node:path";
import {
  RepoRegistry,
  loadRepoRegistry,
  type ReposConfig,
  type RepoEntry,
} from "../../src/config/repoRegistry.js";

const fsMocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
  statSync: vi.fn(),
  readFileSync: vi.fn(),
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    existsSync: fsMocks.existsSync,
    statSync: fsMocks.statSync,
    readFileSync: fsMocks.readFileSync,
  };
});

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-1",
    directory: "repo-1",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: ["src/secrets/"],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
      maxDiffLines: 1000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

function makeConfig(repos: RepoEntry[], defaultRepo: string): ReposConfig {
  return { repos, defaultRepo };
}

beforeEach(() => {
  fsMocks.existsSync.mockReset();
  fsMocks.statSync.mockReset();
  fsMocks.readFileSync.mockReset();
});

describe("RepoRegistry", () => {
  it("throws when the configured default repo is not present among the entries", () => {
    const config = makeConfig([makeEntry({ name: "repo-1" })], "nonexistent");

    expect(() => new RepoRegistry("/repos", config, makeLogger() as never)).toThrow(
      'Default repo "nonexistent" not found in registry. Available: repo-1',
    );
  });

  it("looks up repos by name and by linear project", () => {
    const config = makeConfig(
      [
        makeEntry({ name: "repo-1", linearProject: "Alpha" }),
        makeEntry({ name: "repo-2" }),
      ],
      "repo-1",
    );
    const registry = new RepoRegistry("/repos", config, makeLogger() as never);

    expect(registry.getRepoByName("repo-2")?.name).toBe("repo-2");
    expect(registry.getRepoByName("missing")).toBeUndefined();
    expect(registry.getRepoByLinearProject("Alpha")?.name).toBe("repo-1");
    expect(registry.getDefaultRepo().name).toBe("repo-1");
    expect(registry.listRepos().map((r) => r.name).sort()).toEqual(["repo-1", "repo-2"]);
  });

  describe("resolveForIssue", () => {
    it("resolves by exact Linear project match first", () => {
      const config = makeConfig(
        [
          makeEntry({ name: "repo-1", linearProject: "Alpha", linearTeam: "ENG" }),
          makeEntry({ name: "default-repo" }),
        ],
        "default-repo",
      );
      const registry = new RepoRegistry("/repos", config, makeLogger() as never);

      expect(registry.resolveForIssue("Alpha", "ENG").name).toBe("repo-1");
    });

    it("falls back to team-based routing when the project does not match", () => {
      const config = makeConfig(
        [
          makeEntry({ name: "repo-team", linearTeam: "ENG" }),
          makeEntry({ name: "default-repo" }),
        ],
        "default-repo",
      );
      const registry = new RepoRegistry("/repos", config, makeLogger() as never);

      expect(registry.resolveForIssue(undefined, "ENG").name).toBe("repo-team");
    });

    it("throws when a project is given, unmatched, and no team is given", () => {
      const config = makeConfig(
        [makeEntry({ name: "repo-1", linearProject: "Alpha" }), makeEntry({ name: "default-repo" })],
        "default-repo",
      );
      const registry = new RepoRegistry("/repos", config, makeLogger() as never);

      expect(() => registry.resolveForIssue("Unmapped")).toThrow(
        'No repo mapped to Linear project "Unmapped"',
      );
    });

    it("falls back to the default repo when neither project nor team match", () => {
      const config = makeConfig(
        [makeEntry({ name: "repo-1", linearProject: "Alpha", linearTeam: "ENG" }), makeEntry({ name: "default-repo" })],
        "default-repo",
      );
      const registry = new RepoRegistry("/repos", config, makeLogger() as never);

      expect(registry.resolveForIssue("Unmapped", "OtherTeam").name).toBe("default-repo");
    });

    it("falls back to the default repo when neither project nor team are given", () => {
      const config = makeConfig([makeEntry({ name: "default-repo" })], "default-repo");
      const registry = new RepoRegistry("/repos", config, makeLogger() as never);

      expect(registry.resolveForIssue().name).toBe("default-repo");
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("resolves an absolute directory as-is", () => {
      const config = makeConfig([makeEntry({ name: "repo-1", directory: "/abs/repo-1" })], "repo-1");
      const registry = new RepoRegistry("/repos", config, makeLogger() as never);

      expect(registry.resolveWorkingDirectory(registry.getRepoByName("repo-1")!)).toBe(
        resolve("/abs/repo-1"),
      );
    });

    it("resolves a relative directory against the repos root path", () => {
      const config = makeConfig([makeEntry({ name: "repo-1", directory: "repo-1" })], "repo-1");
      const registry = new RepoRegistry("/repos", config, makeLogger() as never);

      expect(registry.resolveWorkingDirectory(registry.getRepoByName("repo-1")!)).toBe(
        resolve(join("/repos", "repo-1")),
      );
    });
  });

  describe("validateWorkingDirectory", () => {
    function registry() {
      const config = makeConfig([makeEntry({ name: "repo-1" })], "repo-1");
      return new RepoRegistry("/repos", config, makeLogger() as never);
    }

    it("throws when the working directory does not exist", () => {
      fsMocks.existsSync.mockReturnValue(false);

      expect(() => registry().validateWorkingDirectory("/repos/repo-1")).toThrow(
        "Working directory does not exist: /repos/repo-1.",
      );
    });

    it("throws when there is no .git entry", () => {
      fsMocks.existsSync.mockImplementation((p: string) => !p.toString().endsWith(".git"));

      expect(() => registry().validateWorkingDirectory("/repos/repo-1")).toThrow(
        "Working directory is not a git repository",
      );
    });

    it("throws when .git exists but is neither a file nor a directory", () => {
      fsMocks.existsSync.mockReturnValue(true);
      fsMocks.statSync.mockReturnValue({ isDirectory: () => false, isFile: () => false });

      expect(() => registry().validateWorkingDirectory("/repos/repo-1")).toThrow(
        "Working directory has invalid .git entry",
      );
    });

    it("throws when the working directory path itself is not a directory", () => {
      fsMocks.existsSync.mockReturnValue(true);
      fsMocks.statSync.mockImplementation((p: string) => ({
        isDirectory: () => !p.toString().endsWith("repo-1"),
        isFile: () => p.toString().endsWith("repo-1"),
      }));

      expect(() => registry().validateWorkingDirectory("/repos/repo-1")).toThrow(
        "Working directory path is not a directory",
      );
    });

    it("passes validation for a normal cloned repo", () => {
      fsMocks.existsSync.mockReturnValue(true);
      fsMocks.statSync.mockReturnValue({ isDirectory: () => true, isFile: () => false });

      expect(() => registry().validateWorkingDirectory("/repos/repo-1")).not.toThrow();
    });
  });
});

describe("loadRepoRegistry", () => {
  const validConfig = {
    repos: [
      {
        name: "repo-1",
        directory: "repo-1",
        allowedPaths: [],
        protectedPaths: [],
        constraints: {
          requiredChecks: [],
          maxFilesChanged: 10,
          maxDiffLines: 1000,
          forbiddenPatterns: [],
          mustNotTouch: [],
        },
      },
    ],
    defaultRepo: "repo-1",
  };

  it("loads and parses the config file when it exists", () => {
    fsMocks.existsSync.mockImplementation((p: string) => p.toString() === resolve("/config/repos.config.json"));
    fsMocks.readFileSync.mockReturnValue(JSON.stringify(validConfig));
    const logger = makeLogger();

    const registry = loadRepoRegistry("/config/repos.config.json", "/repos", logger as never);

    expect(registry.getDefaultRepo().name).toBe("repo-1");
    expect(logger.info).toHaveBeenCalled();
  });

  it("falls back to the .example.json file when the configured path is missing", () => {
    const expected = resolve("/config/repos.config.json");
    const examplePath = resolve("/config/repos.config.example.json");
    fsMocks.existsSync.mockImplementation((p: string) => p.toString() === examplePath && p.toString() !== expected);
    fsMocks.readFileSync.mockReturnValue(JSON.stringify(validConfig));
    const logger = makeLogger();

    const registry = loadRepoRegistry("/config/repos.config.json", "/repos", logger as never);

    expect(registry.getDefaultRepo().name).toBe("repo-1");
    expect(logger.warn).toHaveBeenCalled();
    expect(fsMocks.readFileSync).toHaveBeenCalledWith(examplePath, "utf-8");
  });

  it("throws when neither the config path nor its example exist", () => {
    fsMocks.existsSync.mockReturnValue(false);

    expect(() => loadRepoRegistry("/config/repos.config.json", "/repos", makeLogger() as never)).toThrow(
      /Repo config not found/,
    );
  });
});
