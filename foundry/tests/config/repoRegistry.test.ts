import { describe, it, expect, vi, beforeEach } from "vitest";

const fsState = {
  readFileSync: vi.fn(),
  existsSync: vi.fn(),
  statSync: vi.fn(),
};

vi.mock("node:fs", () => ({
  readFileSync: fsState.readFileSync,
  existsSync: fsState.existsSync,
  statSync: fsState.statSync,
}));

const { RepoRegistry, loadRepoRegistry } = await import("../../src/config/repoRegistry.js");
import type { ReposConfig, RepoEntry } from "../../src/config/repoRegistry.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeRepoEntry(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    name: "repo-a",
    directory: "repo-a",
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
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RepoRegistry", () => {
  function makeConfig(overrides: Partial<ReposConfig> = {}): ReposConfig {
    return {
      repos: [makeRepoEntry()],
      defaultRepo: "repo-a",
      ...overrides,
    };
  }

  it("throws at construction time if defaultRepo does not match any configured repo", () => {
    expect(
      () => new RepoRegistry("/repos", makeConfig({ defaultRepo: "missing" }), makeLogger() as never),
    ).toThrow(/Default repo "missing" not found/);
  });

  it("getRepoByName and getDefaultRepo return the expected entries", () => {
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    expect(registry.getRepoByName("repo-a")?.name).toBe("repo-a");
    expect(registry.getRepoByName("missing")).toBeUndefined();
    expect(registry.getDefaultRepo().name).toBe("repo-a");
  });

  it("getRepoByLinearProject returns the matching entry or undefined", () => {
    const repoB = makeRepoEntry({ name: "repo-b", linearProject: "Core" });
    const registry = new RepoRegistry(
      "/repos",
      makeConfig({ repos: [makeRepoEntry(), repoB] }),
      makeLogger() as never,
    );
    expect(registry.getRepoByLinearProject("Core")?.name).toBe("repo-b");
    expect(registry.getRepoByLinearProject("Unknown")).toBeUndefined();
  });

  it("resolveForIssue matches by Linear project first", () => {
    const repoB = makeRepoEntry({ name: "repo-b", linearProject: "Core" });
    const registry = new RepoRegistry(
      "/repos",
      makeConfig({ repos: [makeRepoEntry(), repoB], defaultRepo: "repo-a" }),
      makeLogger() as never,
    );

    const resolved = registry.resolveForIssue("Core", undefined);
    expect(resolved.name).toBe("repo-b");
  });

  it("resolveForIssue falls back to team-based routing when project doesn't match", () => {
    const repoB = makeRepoEntry({ name: "repo-b", linearTeam: "PRY", assigneeMe: true });
    const registry = new RepoRegistry(
      "/repos",
      makeConfig({ repos: [makeRepoEntry(), repoB], defaultRepo: "repo-a" }),
      makeLogger() as never,
    );

    const resolved = registry.resolveForIssue(undefined, "PRY");
    expect(resolved.name).toBe("repo-b");
  });

  it("resolveForIssue throws when a project is given but unmatched and there's no team fallback", () => {
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    expect(() => registry.resolveForIssue("Unknown Project", undefined)).toThrow(
      /No repo mapped to Linear project "Unknown Project"/,
    );
  });

  it("resolveForIssue does not throw for an unmatched project when a team is also given (falls through to default)", () => {
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    const resolved = registry.resolveForIssue("Unknown Project", "UnknownTeam");
    expect(resolved.name).toBe("repo-a");
  });

  it("resolveForIssue falls back to the default repo when neither project nor team is given", () => {
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    expect(registry.resolveForIssue().name).toBe("repo-a");
  });

  it("resolveWorkingDirectory resolves a relative directory against reposRootPath, and leaves an absolute one as-is", () => {
    const registry = new RepoRegistry("/repos-root", makeConfig(), makeLogger() as never);
    expect(registry.resolveWorkingDirectory(makeRepoEntry({ directory: "repo-a" }))).toBe(
      "/repos-root/repo-a",
    );
    expect(
      registry.resolveWorkingDirectory(makeRepoEntry({ directory: "/abs/path" })),
    ).toBe("/abs/path");
  });

  it("validateWorkingDirectory throws when the directory does not exist", () => {
    fsState.existsSync.mockReturnValue(false);
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory("/does/not/exist")).toThrow(
      /Working directory does not exist/,
    );
  });

  it("validateWorkingDirectory throws when .git is missing", () => {
    fsState.existsSync.mockImplementation((p: string) => !p.toString().endsWith(".git"));
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory("/repo")).toThrow(
      /Working directory is not a git repository/,
    );
  });

  it("validateWorkingDirectory throws when .git exists but is neither file nor directory", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.statSync.mockImplementation((p: string) => ({
      isDirectory: () => false,
      isFile: () => !p.toString().endsWith(".git"),
    }));
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory("/repo")).toThrow(
      /Working directory has invalid \.git entry/,
    );
  });

  it("validateWorkingDirectory throws when the path itself is not a directory", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.statSync.mockImplementation((p: string) => ({
      isDirectory: () => p.toString().endsWith(".git"),
      isFile: () => false,
    }));
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory("/repo")).toThrow(
      /Working directory path is not a directory/,
    );
  });

  it("validateWorkingDirectory succeeds for a normal clone (.git directory)", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.statSync.mockReturnValue({ isDirectory: () => true, isFile: () => false });
    const registry = new RepoRegistry("/repos", makeConfig(), makeLogger() as never);
    expect(() => registry.validateWorkingDirectory("/repo")).not.toThrow();
  });

  it("listRepos returns all configured entries", () => {
    const registry = new RepoRegistry(
      "/repos",
      makeConfig({
        repos: [makeRepoEntry({ name: "a" }), makeRepoEntry({ name: "b" })],
        defaultRepo: "a",
      }),
      makeLogger() as never,
    );
    expect(registry.listRepos().map((r) => r.name)).toEqual(["a", "b"]);
  });
});

describe("loadRepoRegistry", () => {
  it("loads and parses the config from the given path when it exists", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.readFileSync.mockReturnValue(
      JSON.stringify({
        repos: [
          {
            name: "repo-a",
            directory: "repo-a",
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
        defaultRepo: "repo-a",
      }),
    );
    const logger = makeLogger();

    const registry = loadRepoRegistry("/config/repos.config.json", "/repos", logger as never);

    expect(registry.getDefaultRepo().name).toBe("repo-a");
    expect(registry.getDefaultRepo().defaultBranch).toBe("main"); // schema default applied
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repoCount: 1, defaultRepo: "repo-a" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the .example.json file when the configured path is missing, with a warning", () => {
    fsState.existsSync.mockImplementation((p: string) => p.toString().endsWith(".example.json"));
    fsState.readFileSync.mockReturnValue(
      JSON.stringify({
        repos: [
          {
            name: "placeholder",
            directory: "placeholder",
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
        defaultRepo: "placeholder",
      }),
    );
    const logger = makeLogger();

    const registry = loadRepoRegistry("/config/repos.config.json", "/repos", logger as never);

    expect(registry.getDefaultRepo().name).toBe("placeholder");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        expected: expect.stringContaining("repos.config.json"),
        fallback: expect.stringContaining("repos.config.example.json"),
      }),
      expect.stringContaining("falling back to the committed example"),
    );
  });

  it("throws when neither the configured path nor the example fallback exist", () => {
    fsState.existsSync.mockReturnValue(false);
    expect(() =>
      loadRepoRegistry("/config/repos.config.json", "/repos", makeLogger() as never),
    ).toThrow(/Repo config not found/);
  });

  it("throws when the config file contains invalid JSON structure per the schema", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.readFileSync.mockReturnValue(JSON.stringify({ repos: [], defaultRepo: "x" }));
    expect(() =>
      loadRepoRegistry("/config/repos.config.json", "/repos", makeLogger() as never),
    ).toThrow();
  });
});
