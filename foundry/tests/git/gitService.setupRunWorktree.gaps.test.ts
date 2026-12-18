import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { GitService, buildWorktreeDirName } from "../../src/git/gitService.js";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
}

function createTestRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "gitservice-gaps-test-"));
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

describe("GitService.setupRunWorktree — additional recovery branches", () => {
  let repoPath: string;
  let bareDir: string;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    svc = new GitService(noopLogger);
    bareDir = mkdtempSync(join(tmpdir(), "gitservice-gaps-bare-"));
    git(["clone", "--bare", repoPath, bareDir], tmpdir());
    git(["remote", "add", "origin", bareDir], repoPath);
    git(["fetch", "origin"], repoPath);
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
    rmSync(bareDir, { recursive: true, force: true });
  });

  it("removes a stray empty directory already sitting at the computed worktree path and recreates it", async () => {
    const runId = "11112222-3456-7890-abcd-ef1234567890";
    const branchName = "hidday/pry-55-stray-dir";
    const shortId = runId.slice(0, 8);
    const dirName = buildWorktreeDirName(shortId, branchName);
    const expectedPath = join(repoPath, ".worktrees", dirName);

    // Simulate a leftover plain directory (not a registered git worktree) at
    // the exact path setupRunWorktree will compute.
    mkdirSync(expectedPath, { recursive: true });
    expect(existsSync(expectedPath)).toBe(true);

    const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    expect(result.worktreePath).toBe(expectedPath);
    expect(existsSync(result.worktreePath)).toBe(true);
    expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);

    await svc.removeWorktree(repoPath, result.worktreePath);
  });

  it("warns and resets to startPoint when origin already has the branch (leftover remote push from a crashed run)", async () => {
    const branchName = "hidday/pry-77-remote-leftover";
    // Push the branch to origin directly, simulating a prior run that pushed
    // but crashed before completing cleanup.
    git(["branch", branchName, "main"], repoPath);
    git(["push", "origin", branchName], repoPath);
    git(["branch", "-D", branchName], repoPath);
    git(["fetch", "origin"], repoPath);

    const runId = "33334444-3456-7890-abcd-ef1234567890";
    const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    expect(existsSync(result.worktreePath)).toBe(true);
    expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);

    await svc.removeWorktree(repoPath, result.worktreePath);
  });
});
