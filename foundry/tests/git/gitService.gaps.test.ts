import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { GitService, GitError, buildWorktreeDirName } from "../../src/git/gitService.js";

/**
 * Targets the branches and statements left uncovered by
 * tests/git/gitService.test.ts: GitError's non-Error cause branch, the
 * long-slug-word truncation branch, every best-effort/throwing catch block,
 * push/commitAndPush (entirely untested), and the two setupRunWorktree
 * branches (stale worktree already on disk; branch already exists on
 * origin). Uses real git in temp directories, as the existing suite does.
 * Does not modify the existing test file, and keeps git operations minimal.
 */

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
}

function createTestRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "gitservice-gaps-"));
  git(["init", "--initial-branch", "main"], dir);
  git(["config", "user.email", "test@test.com"], dir);
  git(["config", "user.name", "Test"], dir);
  writeFileSync(join(dir, "README.md"), "# Test\n");
  git(["add", "."], dir);
  git(["commit", "-m", "initial"], dir);
  return dir;
}

function makeSpyLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    child: () => makeSpyLogger(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe("GitError", () => {
  it("formats a non-Error cause via String() rather than .message", () => {
    const err = new GitError("fetch", "/tmp/repo", "a plain string failure");
    expect(err.message).toBe("git fetch failed in /tmp/repo: a plain string failure");
    expect(err.name).toBe("GitError");
  });
});

describe("buildWorktreeDirName — slug length truncation", () => {
  it("drops the slug entirely when even the first word exceeds the length budget", () => {
    const longWord = "a".repeat(40);
    const result = buildWorktreeDirName("abcdefgh", `hidday/eng-1-${longWord}`);
    expect(result).toBe("run-abcdefgh-eng-1");
  });
});

describe("GitService — throwing catch paths", () => {
  let repoPath: string;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    svc = new GitService(makeSpyLogger());
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
  });

  it("fetch() throws GitError when no origin remote is configured", async () => {
    await expect(svc.fetch(repoPath)).rejects.toThrow(GitError);
  });

  it("createWorktree() throws GitError when the start point does not resolve", async () => {
    const wtPath = join(repoPath, ".worktrees", "bad-wt");
    await expect(
      svc.createWorktree(repoPath, wtPath, "feature-x", "no-such-start-point"),
    ).rejects.toThrow(GitError);
    expect(existsSync(wtPath)).toBe(false);
  });

  it("findWorktreeForBranch() throws GitError for a non-repository cwd", async () => {
    await expect(svc.findWorktreeForBranch("/nonexistent-repo-dir", "main")).rejects.toThrow(
      GitError,
    );
  });

  it("hasChanges() throws GitError for a non-repository cwd", async () => {
    await expect(svc.hasChanges("/nonexistent-repo-dir")).rejects.toThrow(GitError);
  });

  it("commitAll() throws GitError when the underlying `git add` fails", async () => {
    await expect(svc.commitAll("/nonexistent-repo-dir", "msg")).rejects.toThrow(GitError);
  });

  it("push() throws GitError when no origin remote is configured", async () => {
    await expect(svc.push(repoPath, "main")).rejects.toThrow(GitError);
  });
});

describe("GitService — best-effort cleanup paths", () => {
  let repoPath: string;
  let logger: ReturnType<typeof makeSpyLogger>;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    logger = makeSpyLogger();
    svc = new GitService(logger);
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
  });

  it("pruneWorktrees() swallows errors and warns instead of throwing", async () => {
    await expect(svc.pruneWorktrees("/nonexistent-repo-dir")).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][1]).toContain("Failed to prune worktrees");
  });

  it("removeWorktree() swallows errors and warns instead of throwing", async () => {
    const notAWorktree = join(repoPath, "not-a-worktree");
    await expect(svc.removeWorktree(repoPath, notAWorktree)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][1]).toContain("Failed to remove worktree");
  });
});

describe("GitService — push / commitAndPush against a real remote", () => {
  let repoPath: string;
  let bareDir: string;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    bareDir = mkdtempSync(join(tmpdir(), "gitservice-gaps-bare-"));
    git(["clone", "--bare", repoPath, bareDir], tmpdir());
    git(["remote", "add", "origin", bareDir], repoPath);
    svc = new GitService(makeSpyLogger());
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
    rmSync(bareDir, { recursive: true, force: true });
  });

  it("push() pushes the branch to origin and sets up tracking", async () => {
    git(["checkout", "-b", "feature-push"], repoPath);

    await svc.push(repoPath, "feature-push");

    const branches = git(["branch", "--list", "feature-push"], bareDir);
    expect(branches).toContain("feature-push");
  });

  it("commitAndPush() commits local changes and pushes them to origin", async () => {
    git(["checkout", "-b", "feature-commit-push"], repoPath);
    writeFileSync(join(repoPath, "new-file.txt"), "hello");

    await svc.commitAndPush(repoPath, "feature-commit-push", "add new-file");

    expect(await svc.hasChanges(repoPath)).toBe(false);
    const log = git(["log", "feature-commit-push", "--oneline"], bareDir);
    expect(log).toContain("add new-file");
  });
});

describe("GitService.setupRunWorktree — additional branches", () => {
  let repoPath: string;
  let bareDir: string;
  let svc: GitService;
  let logger: ReturnType<typeof makeSpyLogger>;

  beforeEach(() => {
    repoPath = createTestRepo();
    bareDir = mkdtempSync(join(tmpdir(), "gitservice-gaps-bare2-"));
    git(["clone", "--bare", repoPath, bareDir], tmpdir());
    git(["remote", "add", "origin", bareDir], repoPath);
    git(["fetch", "origin"], repoPath);
    logger = makeSpyLogger();
    svc = new GitService(logger);
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
    rmSync(bareDir, { recursive: true, force: true });
  });

  it("removes and recreates a worktree that is already on disk at the deterministic path", async () => {
    const runId = "11111111-2222-3333-4444-555555555555";
    const branchName = "hidday/pry-1-dup";

    const first = await svc.setupRunWorktree(repoPath, runId, "main", branchName);
    expect(existsSync(first.worktreePath)).toBe(true);

    // Second call with the identical runId/branchName resolves to the same
    // deterministic worktree path, which is still on disk from the first call.
    const second = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    expect(second.worktreePath).toBe(first.worktreePath);
    expect(existsSync(second.worktreePath)).toBe(true);
    expect(await svc.currentBranch(second.worktreePath)).toBe(branchName);
    expect(
      logger.warn.mock.calls.some((call: unknown[]) =>
        String(call[1]).includes("Worktree path already exists"),
      ),
    ).toBe(true);

    await svc.removeWorktree(repoPath, second.worktreePath);
  });

  it("warns and resets the local branch when origin already has the branch", async () => {
    const branchName = "hidday/pry-2-remote-exists";
    // Create the branch on origin directly, without touching the local checkout.
    git(["push", "origin", `main:${branchName}`], repoPath);

    const runId = "66666666-7777-8888-9999-aaaaaaaaaaaa";
    const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    expect(existsSync(result.worktreePath)).toBe(true);
    expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);
    expect(
      logger.warn.mock.calls.some((call: unknown[]) =>
        String(call[1]).includes("already exists; local branch will be reset"),
      ),
    ).toBe(true);

    await svc.removeWorktree(repoPath, result.worktreePath);
  });
});
