import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { GitService, GitError, BranchMismatchError } from "../../src/git/gitService.js";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
}

function createTestRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "gitservice-push-test-"));
  git(["init", "--initial-branch", "main"], dir);
  git(["config", "user.email", "test@test.com"], dir);
  git(["config", "user.name", "Test"], dir);
  writeFileSync(join(dir, "README.md"), "# Test\n");
  git(["add", "."], dir);
  git(["commit", "-m", "initial"], dir);
  return dir;
}

const noopLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  fatal: () => {},
  child: () => noopLogger,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

describe("GitService.push / commitAndPush", () => {
  let repoPath: string;
  let bareDir: string;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    svc = new GitService(noopLogger);
    bareDir = mkdtempSync(join(tmpdir(), "gitservice-push-bare-"));
    git(["clone", "--bare", repoPath, bareDir], tmpdir());
    git(["remote", "add", "origin", bareDir], repoPath);
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
    rmSync(bareDir, { recursive: true, force: true });
  });

  it("push() pushes the current branch to origin", async () => {
    git(["checkout", "-b", "feature/push-me"], repoPath);
    writeFileSync(join(repoPath, "a.txt"), "content");
    git(["add", "."], repoPath);
    git(["commit", "-m", "add a.txt"], repoPath);

    await svc.push(repoPath, "feature/push-me");

    const branches = git(["branch", "--list", "feature/push-me"], bareDir);
    expect(branches).toContain("feature/push-me");
  });

  it("push() throws GitError when the remote rejects the push (unknown remote)", async () => {
    git(["remote", "remove", "origin"], repoPath);
    git(["checkout", "-b", "feature/no-remote"], repoPath);

    await expect(svc.push(repoPath, "feature/no-remote")).rejects.toThrow(GitError);
  });

  it("commitAndPush() asserts branch, commits all changes, and pushes in one call", async () => {
    git(["checkout", "-b", "feature/full-flow"], repoPath);
    writeFileSync(join(repoPath, "b.txt"), "content b");
    git(["add", "."], repoPath);
    // leave uncommitted so commitAndPush does the committing

    await svc.commitAndPush(repoPath, "feature/full-flow", "commit via commitAndPush");

    const log = git(["log", "--oneline", "-1"], repoPath);
    expect(log).toContain("commit via commitAndPush");
    const remoteBranches = git(["branch", "--list", "feature/full-flow"], bareDir);
    expect(remoteBranches).toContain("feature/full-flow");
  });

  it("commitAndPush() rejects with BranchMismatchError when the worktree is on the wrong branch", async () => {
    git(["checkout", "-b", "feature/wrong-branch"], repoPath);

    await expect(
      svc.commitAndPush(repoPath, "feature/expected-branch", "message"),
    ).rejects.toThrow(BranchMismatchError);
  });

  it("hasChanges() throws GitError when the git invocation itself fails (not a git repository)", async () => {
    const notARepo = mkdtempSync(join(tmpdir(), "gitservice-not-a-repo-"));
    try {
      await expect(svc.hasChanges(notARepo)).rejects.toThrow(GitError);
    } finally {
      rmSync(notARepo, { recursive: true, force: true });
    }
  });

  it("commitAll() throws GitError when the git invocation itself fails (not a git repository)", async () => {
    const notARepo = mkdtempSync(join(tmpdir(), "gitservice-not-a-repo-"));
    try {
      await expect(svc.commitAll(notARepo, "msg")).rejects.toThrow(GitError);
    } finally {
      rmSync(notARepo, { recursive: true, force: true });
    }
  });
});
