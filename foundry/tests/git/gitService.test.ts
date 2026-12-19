import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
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

    it("removes and recreates the worktree directory when it already exists on disk", async () => {
      // Same runId + branchName deterministically produces the same worktree
      // path, so calling setupRunWorktree twice in a row (without removing
      // the first worktree) exercises the "path already exists" cleanup.
      const runId = "0ddba11c-3456-7890-abcd-ef1234567890";
      const branchName = "hidday/pry-150-rebuild-worktree";

      const first = await svc.setupRunWorktree(repoPath, runId, "main", branchName);
      expect(existsSync(first.worktreePath)).toBe(true);
      writeFileSync(join(first.worktreePath, "leftover.txt"), "stale");

      const second = await svc.setupRunWorktree(repoPath, runId, "main", branchName);
      expect(second.worktreePath).toBe(first.worktreePath);
      expect(existsSync(join(second.worktreePath, "leftover.txt"))).toBe(false);

      await svc.removeWorktree(repoPath, second.worktreePath);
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
  });

  describe("findWorktreeForBranch", () => {
    it("returns null when no worktree has the branch", async () => {
      expect(await svc.findWorktreeForBranch(repoPath, "nope")).toBeNull();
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

    it("createWorktree throws GitError when the start point doesn't exist", async () => {
      const wtPath = join(repoPath, ".worktrees", "bad-wt");
      await expect(
        svc.createWorktree(repoPath, wtPath, "doomed-branch", "refs/heads/does-not-exist"),
      ).rejects.toThrow(GitError);
      expect(existsSync(wtPath)).toBe(false);
    });

    it("findWorktreeForBranch throws GitError for an invalid repo path", async () => {
      await expect(svc.findWorktreeForBranch("/nonexistent", "main")).rejects.toThrow(GitError);
    });

    it("hasChanges throws GitError for an invalid worktree path", async () => {
      await expect(svc.hasChanges("/nonexistent")).rejects.toThrow(GitError);
    });

    it("commitAll throws GitError when the working directory is invalid", async () => {
      await expect(svc.commitAll("/nonexistent", "msg")).rejects.toThrow(GitError);
    });

    it("fetch throws GitError when origin isn't configured", async () => {
      await expect(svc.fetch(repoPath)).rejects.toThrow(GitError);
    });

    it("push throws GitError when origin isn't configured", async () => {
      await expect(svc.push(repoPath, "main")).rejects.toThrow(GitError);
    });

    it("pruneWorktrees logs a warning instead of throwing on failure", async () => {
      const warn = vi.fn();
      const warnLogger = { ...noopLogger, warn };
      const badSvc = new GitService(warnLogger);
      await expect(badSvc.pruneWorktrees("/nonexistent")).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it("removeWorktree logs a warning instead of throwing when the worktree doesn't exist", async () => {
      const warn = vi.fn();
      const warnLogger = { ...noopLogger, warn };
      const badSvc = new GitService(warnLogger);
      await expect(
        badSvc.removeWorktree(repoPath, join(repoPath, ".worktrees", "never-created")),
      ).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it("GitError falls back to String(cause) for a non-Error cause", () => {
      const err = new GitError("fetch", "/repo", "a plain string failure");
      expect(err.message).toBe("git fetch failed in /repo: a plain string failure");
      expect(err.name).toBe("GitError");
    });
  });

  describe("push / commitAndPush / remoteBranchExists against a real remote", () => {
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

    it("remoteBranchExists returns false when the branch isn't on origin", async () => {
      expect(await svc.remoteBranchExists(repoPath, "no-such-branch")).toBe(false);
    });

    it("remoteBranchExists returns true once the branch has been fetched from origin", async () => {
      expect(await svc.remoteBranchExists(repoPath, "main")).toBe(true);
    });

    it("push uploads the branch to origin", async () => {
      const wtPath = join(repoPath, ".worktrees", "push-wt");
      await svc.createWorktree(repoPath, wtPath, "push-branch", "main");
      await svc.push(wtPath, "push-branch");

      const remoteBranches = git(["branch", "-a"], bareDir);
      expect(remoteBranches).toContain("push-branch");
    });

    it("commitAndPush verifies the branch, commits pending changes, and pushes", async () => {
      const wtPath = join(repoPath, ".worktrees", "cap-wt");
      await svc.createWorktree(repoPath, wtPath, "cap-branch", "main");
      writeFileSync(join(wtPath, "new.txt"), "hello");

      await svc.commitAndPush(wtPath, "cap-branch", "cap commit");

      expect(await svc.hasChanges(wtPath)).toBe(false);
      const remoteLog = git(["log", "cap-branch", "--oneline"], bareDir);
      expect(remoteLog).toContain("cap commit");
    });

    it("setupRunWorktree warns and resets the local branch when origin already has it", async () => {
      const branchName = "hidday/pry-200-already-on-origin";
      // Push the branch to origin first, so setupRunWorktree must reset over it.
      git(["branch", branchName, "main"], repoPath);
      git(["push", "origin", branchName], repoPath);

      const runId = "feedface-3456-7890-abcd-ef1234567890";
      const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(await svc.remoteBranchExists(repoPath, branchName)).toBe(true);
      expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);

      await svc.removeWorktree(repoPath, result.worktreePath);
    });
  });

  describe("shortenSlug boundary (via buildWorktreeDirName)", () => {
    it("keeps all parts when under the max length and part count", () => {
      expect(buildWorktreeDirName("abcdefgh", "pry-1-a-b-c")).toBe("run-abcdefgh-pry-1-a-b-c");
    });

    it("stops before a part that alone would push the slug over the length limit", () => {
      const longPart = "c".repeat(40);
      const result = buildWorktreeDirName("abcdefgh", `pry-2-ab-${longPart}`);
      // "ab-<40 c's>" would be 44 chars, over the 30-char slug cap, so only
      // the first part ("ab") is kept even though maxParts (4) wasn't reached.
      expect(result).toBe("run-abcdefgh-pry-2-ab");
    });
  });
});
