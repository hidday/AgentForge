import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RepoRegistry, loadRepoRegistry } from "../../src/config/repoRegistry.js";

// Repeatedly vi.doMock-ing/resetting "node:fs" (one dynamic re-mock per test) trips
// "TypeError: Cannot redefine property" once this file runs alongside the rest of the
// suite, because Node's built-in module properties become non-configurable after
// earlier tests/files have touched them. Instead, mock the module exactly once, and let
// individual tests install a temporary statSync/existsSync override via this shared,
// mutable hook object (cleared in afterEach), falling back to the real implementation.
const fsOverrides: {
  statSync?: (...args: never[]) => unknown;
  existsSync?: (...args: never[]) => unknown;
} = {};

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    statSync: (...args: never[]) =>
      fsOverrides.statSync ? fsOverrides.statSync(...args) : actual.statSync(...args),
    existsSync: (...args: never[]) =>
      fsOverrides.existsSync ? fsOverrides.existsSync(...args) : actual.existsSync(...args),
  };
});

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function makeConstraints() {
  return {
    requiredChecks: ["lint"],
    maxFilesChanged: 10,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };
}

function makeEntry(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    name: "org/repo",
    directory: "repo",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [],
    constraints: makeConstraints(),
    ...overrides,
  };
}

describe("RepoRegistry", () => {
  it("throws when defaultRepo is not present among repos", () => {
    const logger = makeLogger();
    expect(
      () =>
        new RepoRegistry(
          "/repos",
          { repos: [makeEntry()] as never, defaultRepo: "missing/repo" },
          logger,
        ),
    ).toThrow(/Default repo "missing\/repo" not found/);
  });

  it("getRepoByName returns the matching entry and undefined for unknown names", () => {
    const logger = makeLogger();
    const entry = makeEntry();
    const registry = new RepoRegistry(
      "/repos",
      { repos: [entry] as never, defaultRepo: entry.name },
      logger,
    );
    expect(registry.getRepoByName("org/repo")?.name).toBe("org/repo");
    expect(registry.getRepoByName("nope")).toBeUndefined();
  });

  it("getRepoByLinearProject returns the mapped entry and undefined for an unmapped project", () => {
    const logger = makeLogger();
    const entry = makeEntry({ name: "org/repo", linearProject: "Backend" });
    const registry = new RepoRegistry(
      "/repos",
      { repos: [entry] as never, defaultRepo: entry.name },
      logger,
    );
    expect(registry.getRepoByLinearProject("Backend")?.name).toBe("org/repo");
    expect(registry.getRepoByLinearProject("Other")).toBeUndefined();
  });

  it("getDefaultRepo and listRepos reflect the configured repos", () => {
    const logger = makeLogger();
    const a = makeEntry({ name: "a/repo" });
    const b = makeEntry({ name: "b/repo" });
    const registry = new RepoRegistry(
      "/repos",
      { repos: [a, b] as never, defaultRepo: "b/repo" },
      logger,
    );
    expect(registry.getDefaultRepo().name).toBe("b/repo");
    expect(registry.listRepos().map((r) => r.name).sort()).toEqual(["a/repo", "b/repo"]);
  });

  describe("resolveForIssue", () => {
    function buildRegistry() {
      const logger = makeLogger();
      const byProject = makeEntry({ name: "proj/repo", linearProject: "Backend" });
      const byTeam = makeEntry({ name: "team/repo", linearTeam: "Infra", assigneeMe: true });
      const fallback = makeEntry({ name: "default/repo" });
      const registry = new RepoRegistry(
        "/repos",
        { repos: [byProject, byTeam, fallback], defaultRepo: "default/repo" } as never,
        logger,
      );
      return { registry, logger };
    }

    it("resolves by exact Linear project match first", () => {
      const { registry, logger } = buildRegistry();
      const resolved = registry.resolveForIssue("Backend", "Infra");
      expect(resolved.name).toBe("proj/repo");
      expect(logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ project: "Backend", repo: "proj/repo" }),
        expect.any(String),
      );
    });

    it("falls back to team-based routing when the project is unmatched and absent", () => {
      const { registry, logger } = buildRegistry();
      const resolved = registry.resolveForIssue(undefined, "Infra");
      expect(resolved.name).toBe("team/repo");
      expect(logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ team: "Infra", repo: "team/repo" }),
        expect.any(String),
      );
    });

    it("throws when a project is given but unmatched and no team is provided", () => {
      const { registry } = buildRegistry();
      expect(() => registry.resolveForIssue("Unknown", undefined)).toThrow(
        /No repo mapped to Linear project "Unknown"/,
      );
    });

    it("falls back to the default repo when project is unmatched but a team is also given with no team match", () => {
      const { registry, logger } = buildRegistry();
      const resolved = registry.resolveForIssue("Unknown", "UnknownTeam");
      expect(resolved.name).toBe("default/repo");
      expect(logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ fallback: "default/repo" }),
        expect.any(String),
      );
    });

    it("falls back to the default repo when neither project nor team is given", () => {
      const { registry } = buildRegistry();
      expect(registry.resolveForIssue().name).toBe("default/repo");
    });
  });

  describe("resolveWorkingDirectory", () => {
    it("returns an absolute directory path as-is (resolved)", () => {
      const logger = makeLogger();
      const entry = makeEntry({ directory: "/abs/path/repo" });
      const registry = new RepoRegistry(
        "/repos-root",
        { repos: [entry], defaultRepo: entry.name } as never,
        logger,
      );
      expect(registry.resolveWorkingDirectory(entry as never)).toBe("/abs/path/repo");
    });

    it("joins a relative directory onto the repos root path", () => {
      const logger = makeLogger();
      const entry = makeEntry({ directory: "relative-repo" });
      const registry = new RepoRegistry(
        "/repos-root",
        { repos: [entry], defaultRepo: entry.name } as never,
        logger,
      );
      expect(registry.resolveWorkingDirectory(entry as never)).toBe("/repos-root/relative-repo");
    });
  });

  describe("validateWorkingDirectory", () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "repo-registry-test-"));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
      delete fsOverrides.statSync;
      delete fsOverrides.existsSync;
    });

    function registry() {
      return new RepoRegistry(
        "/repos",
        { repos: [makeEntry()], defaultRepo: "org/repo" } as never,
        makeLogger(),
      );
    }

    it("throws when the working directory does not exist", () => {
      expect(() => registry().validateWorkingDirectory(join(dir, "missing"))).toThrow(
        /Working directory does not exist/,
      );
    });

    it("throws when the working directory has no .git entry", () => {
      expect(() => registry().validateWorkingDirectory(dir)).toThrow(
        /Working directory is not a git repository/,
      );
    });

    it("passes for a working directory with a .git subdirectory (normal clone)", () => {
      mkdirSync(join(dir, ".git"));
      expect(() => registry().validateWorkingDirectory(dir)).not.toThrow();
    });

    it("passes for a working directory with a .git file (worktree)", () => {
      writeFileSync(join(dir, ".git"), "gitdir: /elsewhere\n");
      expect(() => registry().validateWorkingDirectory(dir)).not.toThrow();
    });

    it("throws when the .git entry is neither a directory nor a regular file", async () => {
      mkdirSync(join(dir, ".git"));
      const gitDir = join(dir, ".git");
      vi.resetModules();
      vi.doMock("node:fs", async (importOriginal) => {
        const actual = await importOriginal<typeof fsNode>();
        return {
          ...actual,
          statSync: (path: never, ...rest: never[]) => {
            if (String(path) === gitDir) {
              return { isDirectory: () => false, isFile: () => false } as never;
            }
            return actual.statSync(path, ...(rest as []));
          },
        };
      });
      const { RepoRegistry: MockedRepoRegistry } = await import(
        "../../src/config/repoRegistry.js"
      );
      const mockedRegistry = new MockedRepoRegistry(
        "/repos",
        { repos: [makeEntry()], defaultRepo: "org/repo" } as never,
        makeLogger(),
      );
      expect(() => mockedRegistry.validateWorkingDirectory(dir)).toThrow(
        /Working directory has invalid \.git entry/,
      );
      vi.doUnmock("node:fs");
      vi.resetModules();
    });

    it("throws when the working directory path itself is not a directory", async () => {
      const filePath = join(dir, "not-a-dir");
      writeFileSync(filePath, "x");
      const gitDir = join(filePath, ".git");
      vi.resetModules();
      vi.doMock("node:fs", async (importOriginal) => {
        const actual = await importOriginal<typeof fsNode>();
        return {
          ...actual,
          existsSync: (path: never) => {
            if (String(path) === gitDir) return true;
            return actual.existsSync(path);
          },
          statSync: (path: never, ...rest: never[]) => {
            if (String(path) === gitDir) {
              return { isDirectory: () => true, isFile: () => false } as never;
            }
            // filePath itself is a real file, so its own statSync().isDirectory() is naturally false.
            return actual.statSync(path, ...(rest as []));
          },
        };
      });
      const { RepoRegistry: MockedRepoRegistry } = await import(
        "../../src/config/repoRegistry.js"
      );
      const mockedRegistry = new MockedRepoRegistry(
        "/repos",
        { repos: [makeEntry()], defaultRepo: "org/repo" } as never,
        makeLogger(),
      );
      expect(() => mockedRegistry.validateWorkingDirectory(filePath)).toThrow(
        /Working directory path is not a directory/,
      );
      vi.doUnmock("node:fs");
      vi.resetModules();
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

  function validConfig(defaultRepo = "org/repo") {
    return {
      repos: [makeEntry({ name: defaultRepo })],
      defaultRepo,
    };
  }

  it("loads and parses a valid config file at the given path", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify(validConfig()));
    const logger = makeLogger();
    const registry = loadRepoRegistry(configPath, dir, logger);
    expect(registry.getDefaultRepo().name).toBe("org/repo");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repoCount: 1, defaultRepo: "org/repo" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the <name>.example.json file when the configured path is missing", () => {
    const configPath = join(dir, "repos.config.json");
    const examplePath = join(dir, "repos.config.example.json");
    writeFileSync(examplePath, JSON.stringify(validConfig("example/repo")));
    const logger = makeLogger();
    const registry = loadRepoRegistry(configPath, dir, logger);
    expect(registry.getDefaultRepo().name).toBe("example/repo");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ expected: configPath, fallback: examplePath }),
      expect.stringContaining("falling back to the committed example"),
    );
  });

  it("throws when neither the configured path nor its example fallback exists", () => {
    const configPath = join(dir, "repos.config.json");
    const logger = makeLogger();
    expect(() => loadRepoRegistry(configPath, dir, logger)).toThrow(
      /Repo config not found/,
    );
  });

  it("throws a zod validation error when the config file contains invalid data", () => {
    const configPath = join(dir, "repos.config.json");
    writeFileSync(configPath, JSON.stringify({ repos: [], defaultRepo: "x" }));
    const logger = makeLogger();
    expect(() => loadRepoRegistry(configPath, dir, logger)).toThrow();
  });
});
