import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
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

describe("GitError", () => {
  it("stringifies a non-Error cause", () => {
    const err = new GitError("fetch", "/repo", "a plain string failure");
    expect(err.message).toBe("git fetch failed in /repo: a plain string failure");
    expect(err.name).toBe("GitError");
  });
});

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
    it("throws GitError when there is no origin remote configured", async () => {
      await expect(svc.fetch(repoPath)).rejects.toThrow(GitError);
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

    it("throws GitError for a non-git directory", async () => {
      const notGitDir = mkdtempSync(join(tmpdir(), "gitservice-notgit-"));
      try {
        await expect(svc.hasChanges(notGitDir)).rejects.toThrow(GitError);
      } finally {
        rmSync(notGitDir, { recursive: true, force: true });
      }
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

    it("throws GitError when the commit itself fails", async () => {
      // A rejecting pre-commit hook makes `git commit` fail even though
      // there are staged changes, exercising the catch around the commit call.
      mkdirSync(join(repoPath, "hooks"));
      writeFileSync(join(repoPath, "hooks", "pre-commit"), "#!/bin/sh\nexit 1\n", {
        mode: 0o755,
      });
      git(["config", "core.hooksPath", "hooks"], repoPath);
      writeFileSync(join(repoPath, "file2.txt"), "content");

      await expect(svc.commitAll(repoPath, "should fail")).rejects.toThrow(GitError);
    });
  });

  describe("push", () => {
    let bareDir: string;

    beforeEach(() => {
      bareDir = mkdtempSync(join(tmpdir(), "gitservice-push-bare-"));
      git(["clone", "--bare", repoPath, bareDir], tmpdir());
      git(["remote", "add", "origin", bareDir], repoPath);
    });

    afterEach(() => {
      rmSync(bareDir, { recursive: true, force: true });
    });

    it("pushes the branch to origin", async () => {
      git(["checkout", "-b", "push-me"], repoPath);
      await svc.push(repoPath, "push-me");

      const remoteBranches = git(["ls-remote", "--heads", bareDir], repoPath);
      expect(remoteBranches).toContain("push-me");
    });

    it("throws GitError when the push target is invalid", async () => {
      git(["checkout", "-b", "no-remote-branch"], repoPath);
      await expect(svc.push(repoPath, "")).rejects.toThrow(GitError);
    });
  });

  describe("commitAndPush", () => {
    let bareDir: string;

    beforeEach(() => {
      bareDir = mkdtempSync(join(tmpdir(), "gitservice-candp-bare-"));
      git(["clone", "--bare", repoPath, bareDir], tmpdir());
      git(["remote", "add", "origin", bareDir], repoPath);
    });

    afterEach(() => {
      rmSync(bareDir, { recursive: true, force: true });
    });

    it("asserts the branch, commits, and pushes in sequence", async () => {
      git(["checkout", "-b", "candp-branch"], repoPath);
      writeFileSync(join(repoPath, "candp.txt"), "content");

      await svc.commitAndPush(repoPath, "candp-branch", "commit and push");

      const log = git(["log", "--oneline"], repoPath);
      expect(log).toContain("commit and push");
      const remoteBranches = git(["ls-remote", "--heads", bareDir], repoPath);
      expect(remoteBranches).toContain("candp-branch");
    });

    it("rejects with BranchMismatchError without pushing when on the wrong branch", async () => {
      git(["checkout", "-b", "actual-branch"], repoPath);
      writeFileSync(join(repoPath, "candp2.txt"), "content");

      await expect(
        svc.commitAndPush(repoPath, "expected-branch", "should not push"),
      ).rejects.toThrow(BranchMismatchError);

      const remoteBranches = git(["ls-remote", "--heads", bareDir], repoPath);
      expect(remoteBranches).not.toContain("expected-branch");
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

    it("throws GitError when the branch already exists and resetIfExists is not set", async () => {
      git(["branch", "taken-branch"], repoPath);
      const wtPath = join(repoPath, ".worktrees", "taken-wt");
      await expect(svc.createWorktree(repoPath, wtPath, "taken-branch", "main")).rejects.toThrow(
        GitError,
      );
    });

    it("removeWorktree removes the worktree", async () => {
      const wtPath = join(repoPath, ".worktrees", "test-wt2");
      await svc.createWorktree(repoPath, wtPath, "branch2", "main");
      expect(existsSync(wtPath)).toBe(true);

      await svc.removeWorktree(repoPath, wtPath);
      expect(existsSync(wtPath)).toBe(false);
    });

    it("removeWorktree swallows errors for a path git does not know about (best-effort)", async () => {
      await expect(
        svc.removeWorktree(repoPath, join(repoPath, ".worktrees", "never-existed")),
      ).resolves.toBeUndefined();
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

    it("removes a leftover worktree directory already sitting at the target path", async () => {
      const runId = "aaaaaaaa-3456-7890-abcd-ef1234567890";
      const branchName = "hidday/pry-200-leftover-dir";
      const shortId = runId.slice(0, 8);
      const dirName = buildWorktreeDirName(shortId, branchName);
      const targetPath = join(repoPath, ".worktrees", dirName);

      // Simulate a crashed prior run that left a real worktree registered at
      // exactly the deterministic path setupRunWorktree will reuse.
      await svc.createWorktree(repoPath, targetPath, "leftover-branch-for-dir", "main");
      expect(existsSync(targetPath)).toBe(true);

      const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(result.worktreePath).toBe(targetPath);
      expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);

      await svc.removeWorktree(repoPath, result.worktreePath);
    });

    it("warns and resets the local branch when origin/<branch> already exists", async () => {
      const runId = "bbbbbbbb-3456-7890-abcd-ef1234567890";
      const branchName = "hidday/pry-201-already-on-origin";

      // Push the branch to origin first so remoteBranchExists() is true.
      const seedWtPath = join(repoPath, ".worktrees", "seed-wt");
      await svc.createWorktree(repoPath, seedWtPath, branchName, "main");
      git(["push", "origin", branchName], seedWtPath);
      await svc.removeWorktree(repoPath, seedWtPath);
      git(["branch", "-D", branchName], repoPath);

      expect(await svc.remoteBranchExists(repoPath, branchName)).toBe(true);

      const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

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
  });

  describe("pruneWorktrees", () => {
    it("swallows errors for a non-git directory (best-effort cleanup)", async () => {
      const notGitDir = mkdtempSync(join(tmpdir(), "gitservice-notgit3-"));
      try {
        await expect(svc.pruneWorktrees(notGitDir)).resolves.toBeUndefined();
      } finally {
        rmSync(notGitDir, { recursive: true, force: true });
      }
    });
  });

  describe("findWorktreeForBranch", () => {
    it("returns null when no worktree has the branch", async () => {
      expect(await svc.findWorktreeForBranch(repoPath, "nope")).toBeNull();
    });

    it("throws GitError for a non-git directory", async () => {
      const notGitDir = mkdtempSync(join(tmpdir(), "gitservice-notgit2-"));
      try {
        await expect(svc.findWorktreeForBranch(notGitDir, "nope")).rejects.toThrow(GitError);
      } finally {
        rmSync(notGitDir, { recursive: true, force: true });
      }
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

    it("stops adding slug parts once the length cap would be exceeded, even with parts left", () => {
      // "tiny" would push the slug past maxLen (30) before maxParts (4) is
      // reached, so the loop must break early and keep the shorter result.
      expect(
        buildWorktreeDirName("abcdefgh", "eng-1-twentycharacterslong-alsolong-tiny-extra"),
      ).toBe("run-abcdefgh-eng-1-twentycharacterslong-alsolong");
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
  });
});
