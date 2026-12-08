import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import {
  GitService,
  BranchMismatchError,
  GitError,
  buildWorktreeDirName,
} from "../../src/git/gitService.js";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
}

function createTestRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "gitservice-test-"));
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

describe("GitService", () => {
  let repoPath: string;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    svc = new GitService(noopLogger);
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
  });

  describe("fetch", () => {
    it("throws GitError when the path is not a git repository", async () => {
      await expect(svc.fetch("/nonexistent")).rejects.toThrow(GitError);
    });
  });

  describe("pruneWorktrees", () => {
    it("warns but does not throw when the path is not a git repository", async () => {
      const warnings: unknown[] = [];
      const warnLogger = {
        ...noopLogger,
        warn: (...args: unknown[]) => warnings.push(args),
      };
      const warnSvc = new GitService(warnLogger);

      await expect(warnSvc.pruneWorktrees("/nonexistent")).resolves.toBeUndefined();
      expect(
        warnings.some((args) => JSON.stringify(args).includes("best-effort cleanup")),
      ).toBe(true);
    });
  });

  describe("currentBranch", () => {
    it("returns the current branch name", async () => {
      const branch = await svc.currentBranch(repoPath);
      expect(branch).toBe("main");
    });
  });

  describe("assertBranch", () => {
    it("succeeds when on the expected branch", async () => {
      await expect(svc.assertBranch(repoPath, "main")).resolves.toBeUndefined();
    });

    it("throws BranchMismatchError when on wrong branch", async () => {
      git(["checkout", "-b", "other"], repoPath);
      await expect(svc.assertBranch(repoPath, "main")).rejects.toThrow(BranchMismatchError);
    });
  });

  describe("hasChanges", () => {
    it("returns false for clean working tree", async () => {
      expect(await svc.hasChanges(repoPath)).toBe(false);
    });

    it("returns true for dirty working tree", async () => {
      writeFileSync(join(repoPath, "new.txt"), "hello");
      expect(await svc.hasChanges(repoPath)).toBe(true);
    });

    it("throws GitError when the path is not a git repository", async () => {
      await expect(svc.hasChanges("/nonexistent")).rejects.toThrow(GitError);
    });
  });

  describe("commitAll", () => {
    it("commits all staged and unstaged changes", async () => {
      writeFileSync(join(repoPath, "file.txt"), "content");
      await svc.commitAll(repoPath, "test commit");
      const log = git(["log", "--oneline"], repoPath);
      expect(log).toContain("test commit");
      expect(await svc.hasChanges(repoPath)).toBe(false);
    });

    it("skips commit when there are no changes", async () => {
      const logBefore = git(["log", "--oneline"], repoPath);
      await svc.commitAll(repoPath, "empty commit");
      const logAfter = git(["log", "--oneline"], repoPath);
      expect(logAfter).toBe(logBefore);
    });

    it("throws GitError when the underlying commit command fails", async () => {
      writeFileSync(join(repoPath, "file2.txt"), "content");
      // An empty commit message makes `git commit` fail/abort.
      await expect(svc.commitAll(repoPath, "")).rejects.toThrow(GitError);
    });
  });

  describe("push / commitAndPush", () => {
    let bareDir: string;

    beforeEach(() => {
      bareDir = mkdtempSync(join(tmpdir(), "gitservice-bare-"));
      git(["clone", "--bare", repoPath, bareDir], tmpdir());
      git(["remote", "add", "origin", bareDir], repoPath);
      git(["fetch", "origin"], repoPath);
    });

    afterEach(() => {
      rmSync(bareDir, { recursive: true, force: true });
    });

    it("push sends the branch to origin with upstream tracking", async () => {
      git(["checkout", "-b", "feature/push-test"], repoPath);
      writeFileSync(join(repoPath, "pushed.txt"), "content");
      git(["add", "."], repoPath);
      git(["commit", "-m", "pushed commit"], repoPath);

      await svc.push(repoPath, "feature/push-test");

      const remoteBranches = git(["branch", "-r"], repoPath);
      expect(remoteBranches).toContain("origin/feature/push-test");
      // `-u` makes git update the local remote-tracking ref immediately.
      expect(await svc.remoteBranchExists(repoPath, "feature/push-test")).toBe(true);
    });

    it("push throws GitError when the push is rejected (non-fast-forward)", async () => {
      git(["checkout", "-b", "feature/conflict"], repoPath);
      writeFileSync(join(repoPath, "a.txt"), "a");
      git(["add", "."], repoPath);
      git(["commit", "-m", "local commit"], repoPath);
      await svc.push(repoPath, "feature/conflict");

      // Someone else pushes a diverging commit directly to the bare origin.
      const otherClone = mkdtempSync(join(tmpdir(), "gitservice-other-"));
      git(["clone", bareDir, otherClone], tmpdir());
      git(["checkout", "feature/conflict"], otherClone);
      writeFileSync(join(otherClone, "b.txt"), "b");
      git(["add", "."], otherClone);
      git(["config", "user.email", "test@test.com"], otherClone);
      git(["config", "user.name", "Test"], otherClone);
      git(["commit", "-m", "diverging commit"], otherClone);
      git(["push", "origin", "feature/conflict"], otherClone);
      rmSync(otherClone, { recursive: true, force: true });

      // Local branch now diverges from the updated origin ref.
      writeFileSync(join(repoPath, "c.txt"), "c");
      git(["add", "."], repoPath);
      git(["commit", "-m", "another local commit"], repoPath);

      await expect(svc.push(repoPath, "feature/conflict")).rejects.toThrow(GitError);
    });

    it("commitAndPush asserts branch, commits, and pushes in sequence", async () => {
      git(["checkout", "-b", "feature/combo"], repoPath);
      writeFileSync(join(repoPath, "combo.txt"), "combo content");

      await svc.commitAndPush(repoPath, "feature/combo", "combo commit");

      const log = git(["log", "--oneline"], repoPath);
      expect(log).toContain("combo commit");
      expect(await svc.hasChanges(repoPath)).toBe(false);
      git(["fetch", "origin"], repoPath);
      expect(await svc.remoteBranchExists(repoPath, "feature/combo")).toBe(true);
    });

    it("commitAndPush throws BranchMismatchError without pushing when on the wrong branch", async () => {
      git(["checkout", "-b", "feature/wrong"], repoPath);

      await expect(
        svc.commitAndPush(repoPath, "feature/expected", "should not push"),
      ).rejects.toThrow(BranchMismatchError);

      git(["fetch", "origin"], repoPath);
      expect(await svc.remoteBranchExists(repoPath, "feature/expected")).toBe(false);
    });
  });

  describe("createWorktree / removeWorktree", () => {
    it("creates a worktree with a new branch", async () => {
      const wtPath = join(repoPath, ".worktrees", "test-wt");
      await svc.createWorktree(repoPath, wtPath, "feature-branch", "main");

      expect(existsSync(wtPath)).toBe(true);
      const branch = await svc.currentBranch(wtPath);
      expect(branch).toBe("feature-branch");

      // worktree .git is a file, not a directory
      const gitEntry = join(wtPath, ".git");
      expect(existsSync(gitEntry)).toBe(true);
      const stat = readFileSync(gitEntry, "utf-8");
      expect(stat).toContain("gitdir:");
    });

    it("removeWorktree removes the worktree", async () => {
      const wtPath = join(repoPath, ".worktrees", "test-wt2");
      await svc.createWorktree(repoPath, wtPath, "branch2", "main");
      expect(existsSync(wtPath)).toBe(true);

      await svc.removeWorktree(repoPath, wtPath);
      expect(existsSync(wtPath)).toBe(false);
    });

    it("createWorktree throws GitError when git worktree add fails", async () => {
      await expect(
        svc.createWorktree(repoPath, join(repoPath, ".worktrees", "bad"), "x", "nonexistent-ref"),
      ).rejects.toThrow(GitError);
    });

    it("removeWorktree warns but does not throw when the path is not a registered worktree", async () => {
      const warnings: unknown[] = [];
      const warnLogger = {
        ...noopLogger,
        warn: (...args: unknown[]) => warnings.push(args),
      };
      const warnSvc = new GitService(warnLogger);

      await expect(
        warnSvc.removeWorktree(repoPath, join(repoPath, "not-a-worktree")),
      ).resolves.toBeUndefined();
      expect(
        warnings.some((args) => JSON.stringify(args).includes("best-effort cleanup")),
      ).toBe(true);
    });
  });

  describe("setupRunWorktree", () => {
    let bareDir: string;

    beforeEach(() => {
      bareDir = mkdtempSync(join(tmpdir(), "gitservice-bare-"));
      git(["clone", "--bare", repoPath, bareDir], tmpdir());
      git(["remote", "add", "origin", bareDir], repoPath);
      git(["fetch", "origin"], repoPath);
    });

    afterEach(() => {
      rmSync(bareDir, { recursive: true, force: true });
    });

    it("creates a worktree branched from main", async () => {
      const runId = "abcdef12-3456-7890-abcd-ef1234567890";
      const branchName = "hidday/pry-42-test-branch";
      const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(result.branchName).toBe(branchName);
      expect(result.worktreePath).toContain(".worktrees");
      expect(result.worktreePath).toContain("run-abcdef12-pry-42-test-branch");
      expect(existsSync(result.worktreePath)).toBe(true);

      const branch = await svc.currentBranch(result.worktreePath);
      expect(branch).toBe(branchName);

      await svc.removeWorktree(repoPath, result.worktreePath);
    });

    it("recovers when the branch already exists locally (no worktree)", async () => {
      // Simulate a crashed prior run: branch left behind, no worktree record.
      const branchName = "hidday/pry-99-leftover";
      git(["branch", branchName, "main"], repoPath);

      const runId = "beefcafe-3456-7890-abcd-ef1234567890";
      const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(existsSync(result.worktreePath)).toBe(true);
      expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);

      await svc.removeWorktree(repoPath, result.worktreePath);
    });

    it("recovers when the branch is checked out in a stale worktree", async () => {
      // Simulate a prior run that left both a branch and a worktree admin record.
      const branchName = "hidday/pry-100-stale-wt";
      const stalePath = join(repoPath, ".worktrees", "run-stale-xyz");
      await svc.createWorktree(repoPath, stalePath, branchName, "main");
      expect(existsSync(stalePath)).toBe(true);

      const runId = "deadbeef-3456-7890-abcd-ef1234567890";
      const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(existsSync(result.worktreePath)).toBe(true);
      expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);
      expect(result.worktreePath).not.toBe(stalePath);
      expect(existsSync(stalePath)).toBe(false);

      await svc.removeWorktree(repoPath, result.worktreePath);
    });

    it("removes a leftover real worktree already occupying the deterministic path (retried run)", async () => {
      const runId = "fadedcab-3456-7890-abcd-ef1234567890";
      const branchName = "hidday/pry-101-stray-dir";
      const dirName = buildWorktreeDirName(runId.slice(0, 8), branchName);
      const worktreePath = join(repoPath, ".worktrees", dirName);

      // Simulate a crashed-and-retried run: the exact deterministic worktree
      // path from a previous attempt (same runId) is still registered.
      await svc.createWorktree(repoPath, worktreePath, branchName, "main");
      expect(existsSync(worktreePath)).toBe(true);

      const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(result.worktreePath).toBe(worktreePath);
      expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);

      await svc.removeWorktree(repoPath, result.worktreePath);
    });

    it("warns and resets the local branch when origin/<branch> already exists", async () => {
      const branchName = "hidday/pry-102-remote-exists";
      // Simulate a previous run that already pushed this branch to origin.
      git(["branch", branchName, "main"], repoPath);
      git(["push", "origin", branchName], repoPath);
      git(["branch", "-D", branchName], repoPath);

      const warnings: unknown[] = [];
      const warnLogger = {
        ...noopLogger,
        warn: (...args: unknown[]) => warnings.push(args),
      };
      const warnSvc = new GitService(warnLogger);

      const runId = "decafbad-3456-7890-abcd-ef1234567890";
      const result = await warnSvc.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(await warnSvc.currentBranch(result.worktreePath)).toBe(branchName);
      expect(
        warnings.some((args) =>
          JSON.stringify(args).includes("origin/<branch> already exists"),
        ),
      ).toBe(true);

      await warnSvc.removeWorktree(repoPath, result.worktreePath);
    });
  });

  describe("findWorktreeForBranch", () => {
    it("returns null when no worktree has the branch", async () => {
      expect(await svc.findWorktreeForBranch(repoPath, "nope")).toBeNull();
    });

    it("throws GitError when the path is not a git repository", async () => {
      await expect(svc.findWorktreeForBranch("/nonexistent", "x")).rejects.toThrow(GitError);
    });

    it("returns the worktree path when a worktree has the branch", async () => {
      const wtPath = join(repoPath, ".worktrees", "feat-wt");
      await svc.createWorktree(repoPath, wtPath, "feat-branch", "main");

      const found = await svc.findWorktreeForBranch(repoPath, "feat-branch");
      expect(found).not.toBeNull();
      // macOS resolves /var -> /private/var; compare by realpath.
      expect(readFileSync(join(wtPath, ".git"), "utf-8")).toContain("gitdir:");
      // We only assert the basename to avoid /var vs /private/var symlink issues.
      expect(found?.endsWith("feat-wt")).toBe(true);

      await svc.removeWorktree(repoPath, wtPath);
    });
  });

  describe("buildWorktreeDirName", () => {
    it("appends the linear issue id and the first slug words", () => {
      expect(
        buildWorktreeDirName(
          "abcdefgh",
          "hidday/pry-751-fixpayments-server-side-search-with-proper-debounce-loading",
        ),
      ).toBe("run-abcdefgh-pry-751-fixpayments-server-side-search");
    });

    it("works without a user prefix", () => {
      expect(buildWorktreeDirName("abcdefgh", "pry-42-do-the-thing")).toBe(
        "run-abcdefgh-pry-42-do-the-thing",
      );
    });

    it("includes only the issue id when there is no slug", () => {
      expect(buildWorktreeDirName("abcdefgh", "hidday/pry-42")).toBe(
        "run-abcdefgh-pry-42",
      );
    });

    it("lowercases the issue id", () => {
      expect(buildWorktreeDirName("abcdefgh", "hidday/PRY-12-FIX-Bug")).toBe(
        "run-abcdefgh-pry-12-fix-bug",
      );
    });

    it("falls back to run-<shortId> when no issue id is present", () => {
      expect(buildWorktreeDirName("abcdefgh", "hidday/some-branch-name")).toBe(
        "run-abcdefgh",
      );
      expect(buildWorktreeDirName("abcdefgh", "")).toBe("run-abcdefgh");
    });

    it("stops appending slug parts once the combined length would exceed the max", () => {
      expect(
        buildWorktreeDirName(
          "abcdefgh",
          "hidday/pry-99-ab-cd-efghijklmnopqrstuvwxyzabcdef-extra",
        ),
      ).toBe("run-abcdefgh-pry-99-ab-cd");
    });
  });

  describe("resolveMainRepoPath", () => {
    it("strips .worktrees/ suffix", () => {
      expect(svc.resolveMainRepoPath("/repos/myrepo/.worktrees/run-abc")).toBe("/repos/myrepo");
    });

    it("returns path as-is when no .worktrees/ present", () => {
      expect(svc.resolveMainRepoPath("/repos/myrepo")).toBe("/repos/myrepo");
    });
  });

  describe("error handling", () => {
    it("throws GitError for invalid repo path", async () => {
      await expect(svc.currentBranch("/nonexistent")).rejects.toThrow(GitError);
    });

    it("GitError stringifies a non-Error cause when constructed directly", () => {
      const err = new GitError("fetch", "/repo", "a raw string failure");
      expect(err.message).toBe("git fetch failed in /repo: a raw string failure");
      expect(err.name).toBe("GitError");
    });
  });
});
