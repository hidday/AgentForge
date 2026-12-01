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

  describe("currentBranch", () => {
    it("returns the current branch name", async () => {
      const branch = await svc.currentBranch(repoPath);
      expect(branch).toBe("main");
    });

    it("wraps a spawn-level failure (no stdout/stderr) in a GitError using the raw error message", async () => {
      await expect(svc.currentBranch("/nonexistent/path/that/does/not/exist")).rejects.toThrow(
        GitError,
      );
      await expect(svc.currentBranch("/nonexistent/path/that/does/not/exist")).rejects.toThrow(
        /ENOENT/,
      );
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

  describe("hasChanges", () => {
    it("wraps a failure (not a git repository) in a GitError", async () => {
      const notARepo = mkdtempSync(join(tmpdir(), "gitservice-not-a-repo-"));
      try {
        await expect(svc.hasChanges(notARepo)).rejects.toThrow(GitError);
        await expect(svc.hasChanges(notARepo)).rejects.toThrow(/status failed/);
      } finally {
        rmSync(notARepo, { recursive: true, force: true });
      }
    });
  });

  describe("commitAll", () => {
    it("wraps a commit failure (e.g. a rejecting pre-commit hook) in a GitError", async () => {
      const hooksDir = join(repoPath, ".git", "hooks");
      writeFileSync(join(hooksDir, "pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      writeFileSync(join(repoPath, "blocked.txt"), "content");

      await expect(svc.commitAll(repoPath, "should be blocked")).rejects.toThrow(GitError);
      await expect(svc.commitAll(repoPath, "should be blocked")).rejects.toThrow(/commit failed/);
    });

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

  describe("fetch", () => {
    it("wraps a failure (no origin remote configured) in a GitError", async () => {
      await expect(svc.fetch(repoPath)).rejects.toThrow(GitError);
      await expect(svc.fetch(repoPath)).rejects.toThrow(/fetch failed/);
    });
  });

  describe("createWorktree / removeWorktree", () => {
    it("wraps a failure (branch already exists, no resetIfExists) in a GitError", async () => {
      git(["branch", "existing-branch", "main"], repoPath);
      const wtPath = join(repoPath, ".worktrees", "conflict-wt");

      await expect(svc.createWorktree(repoPath, wtPath, "existing-branch", "main")).rejects.toThrow(
        GitError,
      );
      await expect(svc.createWorktree(repoPath, wtPath, "existing-branch", "main")).rejects.toThrow(
        /worktree add failed/,
      );
    });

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

    it("removes a pre-existing worktree at the same computed path when retrying the same run/branch", async () => {
      const runId = "11112222-3456-7890-abcd-ef1234567890";
      const branchName = "hidday/pry-200-retry-same-run";

      const first = await svc.setupRunWorktree(repoPath, runId, "main", branchName);
      writeFileSync(join(first.worktreePath, "scratch.txt"), "from first setup");
      expect(existsSync(first.worktreePath)).toBe(true);

      // Retrying with the identical runId+branchName computes the same deterministic
      // path, so the second call must find and remove the first worktree before recreating it.
      const second = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(second.worktreePath).toBe(first.worktreePath);
      expect(existsSync(join(second.worktreePath, "scratch.txt"))).toBe(false);
      expect(await svc.currentBranch(second.worktreePath)).toBe(branchName);

      await svc.removeWorktree(repoPath, second.worktreePath);
    });

    it("warns and resets the local branch when origin/<branch> already exists", async () => {
      const branchName = "hidday/pry-201-remote-exists";
      // Push the branch to origin first so origin/<branchName> already exists.
      git(["branch", branchName, "main"], repoPath);
      git(["push", "origin", branchName], repoPath);
      git(["branch", "-D", branchName], repoPath);

      const warnCalls: unknown[][] = [];
      const warnLogger = {
        ...noopLogger,
        warn: (...args: unknown[]) => warnCalls.push(args),
      };
      const svcWithSpy = new GitService(warnLogger);

      const runId = "33334444-3456-7890-abcd-ef1234567890";
      const result = await svcWithSpy.setupRunWorktree(repoPath, runId, "main", branchName);

      expect(await svc.remoteBranchExists(repoPath, branchName)).toBe(true);
      expect(
        warnCalls.some(
          (call) =>
            typeof call[1] === "string" && call[1].includes("origin/<branch> already exists"),
        ),
      ).toBe(true);
      expect(await svcWithSpy.currentBranch(result.worktreePath)).toBe(branchName);

      await svcWithSpy.removeWorktree(repoPath, result.worktreePath);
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

    it("push sends a new branch to origin with -u", async () => {
      git(["checkout", "-b", "feature/pushed-branch"], repoPath);
      writeFileSync(join(repoPath, "pushed.txt"), "content");
      git(["add", "."], repoPath);
      git(["commit", "-m", "add pushed file"], repoPath);

      await svc.push(repoPath, "feature/pushed-branch");

      const remoteBranches = git(["ls-remote", "--heads", bareDir], repoPath);
      expect(remoteBranches).toContain("feature/pushed-branch");
    });

    it("push wraps a failure (e.g. unknown remote) in a GitError", async () => {
      git(["checkout", "-b", "feature/no-remote"], repoPath);
      git(["remote", "remove", "origin"], repoPath);

      await expect(svc.push(repoPath, "feature/no-remote")).rejects.toThrow(GitError);
      await expect(svc.push(repoPath, "feature/no-remote")).rejects.toThrow(/push failed/);
    });

    it("commitAndPush asserts the branch, commits all changes, and pushes in one call", async () => {
      git(["checkout", "-b", "feature/commit-and-push"], repoPath);
      writeFileSync(join(repoPath, "new-file.txt"), "new content");

      await svc.commitAndPush(repoPath, "feature/commit-and-push", "feat: add new file");

      const log = git(["log", "--oneline"], repoPath);
      expect(log).toContain("feat: add new file");
      const remoteBranches = git(["ls-remote", "--heads", bareDir], repoPath);
      expect(remoteBranches).toContain("feature/commit-and-push");
    });

    it("commitAndPush rejects with BranchMismatchError without committing or pushing when HEAD is on the wrong branch", async () => {
      writeFileSync(join(repoPath, "stray.txt"), "stray content");

      await expect(
        svc.commitAndPush(repoPath, "feature/never-created", "feat: should not land"),
      ).rejects.toThrow(BranchMismatchError);

      const log = git(["log", "--oneline"], repoPath);
      expect(log).not.toContain("feat: should not land");
      expect(await svc.hasChanges(repoPath)).toBe(true);
    });
  });

  describe("pruneWorktrees", () => {
    it("best-effort warns instead of throwing when prune fails (not a git repository)", async () => {
      const notARepo = mkdtempSync(join(tmpdir(), "gitservice-not-a-repo-"));
      const warnCalls: unknown[][] = [];
      const warnLogger = { ...noopLogger, warn: (...args: unknown[]) => warnCalls.push(args) };
      const svcWithSpy = new GitService(warnLogger);
      try {
        await expect(svcWithSpy.pruneWorktrees(notARepo)).resolves.toBeUndefined();
        expect(warnCalls.length).toBeGreaterThan(0);
        expect(warnCalls[0]?.[1]).toContain("Failed to prune worktrees");
      } finally {
        rmSync(notARepo, { recursive: true, force: true });
      }
    });
  });

  describe("removeWorktree", () => {
    it("best-effort warns instead of throwing when the worktree doesn't exist", async () => {
      const warnCalls: unknown[][] = [];
      const warnLogger = { ...noopLogger, warn: (...args: unknown[]) => warnCalls.push(args) };
      const svcWithSpy = new GitService(warnLogger);

      const neverCreatedPath = join(repoPath, ".worktrees", "never-existed");
      await expect(svcWithSpy.removeWorktree(repoPath, neverCreatedPath)).resolves.toBeUndefined();
      expect(warnCalls.length).toBeGreaterThan(0);
      expect(warnCalls[0]?.[1]).toContain("Failed to remove worktree");
    });
  });

  describe("findWorktreeForBranch", () => {
    it("wraps a failure (not a git repository) in a GitError", async () => {
      const notARepo = mkdtempSync(join(tmpdir(), "gitservice-not-a-repo-"));
      try {
        await expect(svc.findWorktreeForBranch(notARepo, "any-branch")).rejects.toThrow(GitError);
        await expect(svc.findWorktreeForBranch(notARepo, "any-branch")).rejects.toThrow(
          /worktree list failed/,
        );
      } finally {
        rmSync(notARepo, { recursive: true, force: true });
      }
    });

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

    it("stops adding slug parts once the cumulative length would exceed 30 chars, even under the 4-part cap", () => {
      // "aaaaaaaaaa-bbbbbbbbbb" is 21 chars; adding "-cccccccccc" would push it to
      // 32 (> 30), so the third part (and the fourth) must be dropped by length,
      // not by the maxParts=4 cap.
      expect(
        buildWorktreeDirName(
          "abcdefgh",
          "hidday/pry-1-aaaaaaaaaa-bbbbbbbbbb-cccccccccc-dddddddddd",
        ),
      ).toBe("run-abcdefgh-pry-1-aaaaaaaaaa-bbbbbbbbbb");
    });
  });

  describe("GitError", () => {
    it("stringifies a non-Error cause instead of reading .message", () => {
      const err = new GitError("push", "/some/path", "a plain string cause");
      expect(err.message).toBe("git push failed in /some/path: a plain string cause");
      expect(err.name).toBe("GitError");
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
