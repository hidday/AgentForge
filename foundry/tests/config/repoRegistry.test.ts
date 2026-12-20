import { describe, it, expect, vi, beforeEach } from "vitest";

const fsState = {
  readFileSync: vi.fn(),
  existsSync: vi.fn(),
  statSync: vi.fn(),
};
vi.mock("node:fs", () => ({
  readFileSync: (...a: unknown[]) => fsState.readFileSync(...a),
  existsSync: (...a: unknown[]) => fsState.existsSync(...a),
  statSync: (...a: unknown[]) => fsState.statSync(...a),
}));

const { RepoRegistry, loadRepoRegistry } = await import("../../src/config/repoRegistry.js");
type ReposConfig = import("../../src/config/repoRegistry.js").ReposConfig;

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

const constraints = {
  requiredChecks: [],
  maxFilesChanged: 10,
  maxDiffLines: 100,
  forbiddenPatterns: [],
  mustNotTouch: [],
};

function buildConfig(overrides: Partial<ReposConfig> = {}): ReposConfig {
  return {
    repos: [
      {
        name: "repo-a",
        directory: "repo-a",
        linearProject: "Project A",
        defaultBranch: "main",
        allowedPaths: ["src/"],
        protectedPaths: [],
        constraints,
      },
      {
        name: "repo-b",
        directory: "/abs/repo-b",
        linearTeam: "Team B",
        assigneeMe: true,
        defaultBranch: "main",
        allowedPaths: ["src/"],
        protectedPaths: [],
        constraints,
      },
    ],
    defaultRepo: "repo-a",
    ...overrides,
  };
}

beforeEach(() => {
  fsState.readFileSync.mockReset();
  fsState.existsSync.mockReset();
  fsState.statSync.mockReset();
});

describe("RepoRegistry construction", () => {
  it("throws when the configured defaultRepo is not among the repos", () => {
    const config = buildConfig({ defaultRepo: "missing-repo" });
    expect(() => new RepoRegistry("/root", config, makeMockLogger() as never)).toThrow(
      /Default repo "missing-repo" not found/,
    );
  });
});

describe("RepoRegistry.getRepoByName / getRepoByLinearProject / getDefaultRepo", () => {
  const registry = new RepoRegistry("/root", buildConfig(), makeMockLogger() as never);

  it("looks up a repo by its name", () => {
    expect(registry.getRepoByName("repo-b")?.directory).toBe("/abs/repo-b");
  });

  it("returns undefined for an unknown repo name", () => {
    expect(registry.getRepoByName("nope")).toBeUndefined();
  });

  it("looks up a repo by its Linear project", () => {
    expect(registry.getRepoByLinearProject("Project A")?.name).toBe("repo-a");
  });

  it("returns the configured default repo", () => {
    expect(registry.getDefaultRepo().name).toBe("repo-a");
  });
});

describe("RepoRegistry.resolveForIssue", () => {
  const registry = new RepoRegistry("/root", buildConfig(), makeMockLogger() as never);

  it("resolves by exact Linear project match first", () => {
    expect(registry.resolveForIssue("Project A", "Team B").name).toBe("repo-a");
  });

  it("falls back to team-based routing when the project does not match", () => {
    expect(registry.resolveForIssue(undefined, "Team B").name).toBe("repo-b");
  });

  it("throws when a project is given but unmatched and there is no team fallback", () => {
    expect(() => registry.resolveForIssue("Unknown Project", undefined)).toThrow(
      /No repo mapped to Linear project "Unknown Project"/,
    );
  });

  it("falls back to the default repo when neither project nor team is given", () => {
    expect(registry.resolveForIssue().name).toBe("repo-a");
  });

  it("falls back to the default repo when project is unmatched but a team is also given and matches nothing", () => {
    const registryNoTeamMatch = new RepoRegistry("/root", buildConfig(), makeMockLogger() as never);
    expect(registryNoTeamMatch.resolveForIssue("Unknown Project", "Unknown Team").name).toBe(
      "repo-a",
    );
  });
});

describe("RepoRegistry.resolveWorkingDirectory", () => {
  const registry = new RepoRegistry("/root", buildConfig(), makeMockLogger() as never);

  it("resolves a relative directory against the repos root path", () => {
    const entry = registry.getRepoByName("repo-a")!;
    expect(registry.resolveWorkingDirectory(entry)).toBe("/root/repo-a");
  });

  it("returns an absolute directory unchanged (resolved)", () => {
    const entry = registry.getRepoByName("repo-b")!;
    expect(registry.resolveWorkingDirectory(entry)).toBe("/abs/repo-b");
  });
});

describe("RepoRegistry.validateWorkingDirectory", () => {
  const registry = new RepoRegistry("/root", buildConfig(), makeMockLogger() as never);

  it("throws when the working directory does not exist", () => {
    fsState.existsSync.mockReturnValue(false);
    expect(() => registry.validateWorkingDirectory("/missing")).toThrow(
      /Working directory does not exist/,
    );
  });

  it("throws when there is no .git entry", () => {
    fsState.existsSync.mockImplementation((p: unknown) => !String(p).endsWith(".git"));
    expect(() => registry.validateWorkingDirectory("/work")).toThrow(
      /Working directory is not a git repository/,
    );
  });

  it("throws when .git exists but is neither a file nor a directory", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.statSync.mockReturnValue({ isDirectory: () => false, isFile: () => false });
    expect(() => registry.validateWorkingDirectory("/work")).toThrow(
      /Working directory has invalid .git entry/,
    );
  });

  it("throws when the working directory path itself is not a directory", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.statSync
      .mockReturnValueOnce({ isDirectory: () => true, isFile: () => false }) // .git stat
      .mockReturnValueOnce({ isDirectory: () => false }); // workingDirectory stat
    expect(() => registry.validateWorkingDirectory("/work")).toThrow(
      /Working directory path is not a directory/,
    );
  });

  it("passes validation for a normal clone (.git directory)", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.statSync
      .mockReturnValueOnce({ isDirectory: () => true, isFile: () => false })
      .mockReturnValueOnce({ isDirectory: () => true });
    expect(() => registry.validateWorkingDirectory("/work")).not.toThrow();
  });

  it("passes validation for a worktree (.git file)", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.statSync
      .mockReturnValueOnce({ isDirectory: () => false, isFile: () => true })
      .mockReturnValueOnce({ isDirectory: () => true });
    expect(() => registry.validateWorkingDirectory("/work")).not.toThrow();
  });
});

describe("RepoRegistry.listRepos", () => {
  it("returns all registered repos", () => {
    const registry = new RepoRegistry("/root", buildConfig(), makeMockLogger() as never);
    expect(registry.listRepos().map((r) => r.name).sort()).toEqual(["repo-a", "repo-b"]);
  });
});

describe("loadRepoRegistry", () => {
  it("loads and parses the config at the given path when it exists", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.readFileSync.mockReturnValue(JSON.stringify(buildConfig()));
    const logger = makeMockLogger();

    const registry = loadRepoRegistry("/repos.config.json", "/root", logger as never);

    expect(registry.getDefaultRepo().name).toBe("repo-a");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repoCount: 2, defaultRepo: "repo-a" }),
      "Loaded repo registry",
    );
  });

  it("falls back to the .example.json template when the primary config is missing", () => {
    fsState.existsSync.mockImplementation((p: unknown) => String(p).endsWith(".example.json"));
    fsState.readFileSync.mockReturnValue(JSON.stringify(buildConfig()));
    const logger = makeMockLogger();

    const registry = loadRepoRegistry("/repos.config.json", "/root", logger as never);

    expect(registry).toBeInstanceOf(RepoRegistry);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ fallback: expect.stringContaining(".example.json") }),
      expect.stringContaining("falling back to the committed example"),
    );
  });

  it("throws when neither the config nor the example fallback exists", () => {
    fsState.existsSync.mockReturnValue(false);
    expect(() => loadRepoRegistry("/repos.config.json", "/root", makeMockLogger() as never)).toThrow(
      /Repo config not found/,
    );
  });

  it("throws when the config file contains invalid JSON per the schema", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.readFileSync.mockReturnValue(JSON.stringify({ repos: [], defaultRepo: "x" }));
    expect(() => loadRepoRegistry("/repos.config.json", "/root", makeMockLogger() as never)).toThrow();
  });
});
