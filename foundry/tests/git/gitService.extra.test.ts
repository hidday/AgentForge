import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { GitService, GitError, BranchMismatchError, buildWorktreeDirName } from "../../src/git/gitService.js";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
}

function createTestRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "gitservice-extra-test-"));
  git(["init", "--initial-branch", "main"], dir);
  git(["config", "user.email", "test@test.com"], dir);
  git(["config", "user.name", "Test"], dir);
  writeFileSync(join(dir, "README.md"), "# Test\n");
  git(["add", "."], dir);
  git(["commit", "-m", "initial"], dir);
  return dir;
}

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    child: function child(this: unknown) {
      return this;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe("GitService.setupRunWorktree — edge cases around a pre-existing path/branch", () => {
  let repoPath: string;
  let bareDir: string;
  let logger: ReturnType<typeof makeLogger>;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    bareDir = mkdtempSync(join(tmpdir(), "gitservice-extra-bare-"));
    git(["clone", "--bare", repoPath, bareDir], tmpdir());
    git(["remote", "add", "origin", bareDir], repoPath);
    git(["fetch", "origin"], repoPath);
    logger = makeLogger();
    svc = new GitService(logger);
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
    rmSync(bareDir, { recursive: true, force: true });
  });

  it("removes a worktree directory already present at the deterministic path before recreating it", async () => {
    const runId = "11112222-3333-4444-5555-666677778888";
    const branchName = "hidday/pry-7-pre-existing-path";
    const shortId = runId.slice(0, 8);
    const dirName = buildWorktreeDirName(shortId, branchName);
    const worktreePath = join(repoPath, ".worktrees", dirName);

    // Simulate a leftover worktree already registered at the exact
    // deterministic path setupRunWorktree will compute (e.g. a crash during
    // a previous run left it behind on an unrelated branch). It must be a
    // real registered worktree -- `git worktree remove` (used by the
    // removal path under test) only recognizes those, not arbitrary dirs.
    await svc.createWorktree(repoPath, worktreePath, "hidday/pry-7-leftover-branch", "main");
    writeFileSync(join(worktreePath, "stale-leftover.txt"), "junk");
    git(["add", "."], worktreePath);
    git(["commit", "-m", "stale leftover commit"], worktreePath);
    expect(existsSync(worktreePath)).toBe(true);

    const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    expect(result.worktreePath).toBe(worktreePath);
    expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);
    // The stale leftover file must be gone -- the directory was removed and recreated.
    expect(existsSync(join(worktreePath, "stale-leftover.txt"))).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ worktreePath }),
      "Worktree path already exists, removing first",
    );

    await svc.removeWorktree(repoPath, result.worktreePath);
  });

  it("warns and resets the local branch when origin/<branch> already exists remotely", async () => {
    const branchName = "hidday/pry-8-remote-exists";

    // Simulate a previous run's branch already pushed to origin, with a
    // commit that is NOT an ancestor of main -- setupRunWorktree must still
    // succeed by force-resetting the local branch to origin/main.
    const otherClone = mkdtempSync(join(tmpdir(), "gitservice-extra-clone-"));
    git(["clone", bareDir, otherClone], tmpdir());
    git(["config", "user.email", "test@test.com"], otherClone);
    git(["config", "user.name", "Test"], otherClone);
    git(["checkout", "-b", branchName], otherClone);
    writeFileSync(join(otherClone, "divergent.txt"), "stale prior-run content");
    git(["add", "."], otherClone);
    git(["commit", "-m", "stale prior run commit"], otherClone);
    git(["push", "origin", branchName], otherClone);
    rmSync(otherClone, { recursive: true, force: true });

    const runId = "99990000-1111-2222-3333-444455556666";
    const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);
    // Reset to origin/main, so the divergent file from the stale remote branch is absent.
    expect(existsSync(join(result.worktreePath, "divergent.txt"))).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repoPath, branchName }),
      expect.stringContaining("origin/<branch> already exists"),
    );

    await svc.removeWorktree(repoPath, result.worktreePath);
  });
});

describe("GitService.push / commitAndPush", () => {
  let repoPath: string;
  let bareDir: string;
  let logger: ReturnType<typeof makeLogger>;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    bareDir = mkdtempSync(join(tmpdir(), "gitservice-extra-push-bare-"));
    git(["clone", "--bare", repoPath, bareDir], tmpdir());
    git(["remote", "add", "origin", bareDir], repoPath);
    git(["fetch", "origin"], repoPath);
    logger = makeLogger();
    svc = new GitService(logger);
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
    rmSync(bareDir, { recursive: true, force: true });
  });

  it("push() pushes the current branch to origin and sets up tracking", async () => {
    git(["checkout", "-b", "feature/push-success"], repoPath);
    writeFileSync(join(repoPath, "pushed.txt"), "content");
    git(["add", "."], repoPath);
    git(["commit", "-m", "commit to push"], repoPath);

    await svc.push(repoPath, "feature/push-success");

    const bareBranches = git(["branch", "--list", "feature/push-success"], bareDir);
    expect(bareBranches).toContain("feature/push-success");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ branchName: "feature/push-success" }),
      "Pushing branch to origin",
    );
  });

  it("push() throws GitError when the remote rejects the push (no origin configured)", async () => {
    const standaloneRepo = createTestRepo();
    try {
      git(["checkout", "-b", "feature/no-origin"], standaloneRepo);
      await expect(svc.push(standaloneRepo, "feature/no-origin")).rejects.toThrow(GitError);
    } finally {
      rmSync(standaloneRepo, { recursive: true, force: true });
    }
  });

  it("commitAndPush() asserts the branch, commits all changes, and pushes to origin in one call", async () => {
    const branchName = "feature/commit-and-push";
    const worktreePath = join(repoPath, ".worktrees", "commit-and-push-wt");
    await svc.createWorktree(repoPath, worktreePath, branchName, "main");

    writeFileSync(join(worktreePath, "new-feature.txt"), "feature content");

    await svc.commitAndPush(worktreePath, branchName, "feat: add new feature");

    expect(await svc.hasChanges(worktreePath)).toBe(false);
    const log = git(["log", "--oneline"], worktreePath);
    expect(log).toContain("feat: add new feature");
    const bareBranches = git(["branch", "--list", branchName], bareDir);
    expect(bareBranches).toContain(branchName);

    await svc.removeWorktree(repoPath, worktreePath);
  });

  it("commitAndPush() throws BranchMismatchError (not GitError) and never pushes when the worktree is on the wrong branch", async () => {
    const branchName = "feature/wrong-branch";
    const worktreePath = join(repoPath, ".worktrees", "wrong-branch-wt");
    await svc.createWorktree(repoPath, worktreePath, "feature/actual-branch", "main");

    await expect(svc.commitAndPush(worktreePath, branchName, "should not land")).rejects.toThrow(
      BranchMismatchError,
    );

    const bareBranches = git(["branch", "--list", branchName], bareDir);
    expect(bareBranches).toBe("");

    await svc.removeWorktree(repoPath, worktreePath);
  });
});

describe("GitService error paths for fetch/pruneWorktrees/findWorktreeForBranch", () => {
  let logger: ReturnType<typeof makeLogger>;
  let svc: GitService;
  let nonGitDir: string;

  beforeEach(() => {
    logger = makeLogger();
    svc = new GitService(logger);
    nonGitDir = mkdtempSync(join(tmpdir(), "gitservice-extra-nongit-"));
  });

  afterEach(() => {
    rmSync(nonGitDir, { recursive: true, force: true });
  });

  it("fetch() throws GitError when there is no origin remote configured", async () => {
    const repoPath = createTestRepo();
    try {
      await expect(svc.fetch(repoPath)).rejects.toThrow(GitError);
    } finally {
      rmSync(repoPath, { recursive: true, force: true });
    }
  });

  it("pruneWorktrees() logs a warning (best-effort) instead of throwing when the directory is not a git repo", async () => {
    await expect(svc.pruneWorktrees(nonGitDir)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repoPath: nonGitDir }),
      "Failed to prune worktrees (best-effort cleanup)",
    );
  });

  it("findWorktreeForBranch() throws GitError when the directory is not a git repo", async () => {
    await expect(svc.findWorktreeForBranch(nonGitDir, "main")).rejects.toThrow(GitError);
  });

  it("hasChanges() throws GitError when the directory is not a git repo", async () => {
    await expect(svc.hasChanges(nonGitDir)).rejects.toThrow(GitError);
  });

  it("commitAll() wraps a failure from the underlying git commands in a GitError", async () => {
    await expect(svc.commitAll(nonGitDir, "irrelevant message")).rejects.toThrow(GitError);
  });
});

describe("GitService.createWorktree / removeWorktree — failure paths", () => {
  let repoPath: string;
  let logger: ReturnType<typeof makeLogger>;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    logger = makeLogger();
    svc = new GitService(logger);
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
  });

  it("createWorktree() throws GitError when the start point does not exist", async () => {
    const worktreePath = join(repoPath, ".worktrees", "bad-start-point-wt");
    await expect(
      svc.createWorktree(repoPath, worktreePath, "feature/bad-start", "origin/does-not-exist"),
    ).rejects.toThrow(GitError);
    expect(existsSync(worktreePath)).toBe(false);
  });

  it("removeWorktree() logs a warning (best-effort) instead of throwing when the path is not a registered worktree", async () => {
    const neverRegisteredPath = join(repoPath, ".worktrees", "never-registered");

    await expect(svc.removeWorktree(repoPath, neverRegisteredPath)).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repoPath, worktreePath: neverRegisteredPath }),
      "Failed to remove worktree (best-effort cleanup)",
    );
  });
});
