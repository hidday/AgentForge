import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { GitService } from "../../src/git/gitService.js";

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

const warnLogs: unknown[][] = [];
const noopLogger = {
  info: () => {},
  warn: (...args: unknown[]) => {
    warnLogs.push(args);
  },
  error: () => {},
  debug: () => {},
  fatal: () => {},
  child: () => noopLogger,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

describe("GitService.setupRunWorktree — conflict recovery branches", () => {
  let repoPath: string;
  let bareDir: string;
  let svc: GitService;

  beforeEach(() => {
    repoPath = createTestRepo();
    bareDir = mkdtempSync(join(tmpdir(), "gitservice-extra-bare-"));
    git(["clone", "--bare", repoPath, bareDir], tmpdir());
    git(["remote", "add", "origin", bareDir], repoPath);
    git(["fetch", "origin"], repoPath);
    svc = new GitService(noopLogger);
    warnLogs.length = 0;
  });

  afterEach(() => {
    rmSync(repoPath, { recursive: true, force: true });
    rmSync(bareDir, { recursive: true, force: true });
  });

  it("removes and recreates the worktree when the deterministic worktree path already exists", async () => {
    const runId = "11112222-3333-4444-5555-666677778888";
    const branchName = "hidday/pry-1-dup-worktree";

    const first = await svc.setupRunWorktree(repoPath, runId, "main", branchName);
    expect(existsSync(first.worktreePath)).toBe(true);

    // Calling again with the identical runId+branchName recomputes the same
    // deterministic worktreePath, which already exists on disk — this must
    // trigger the "already exists, removing first" recovery branch rather
    // than failing.
    const second = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    expect(second.worktreePath).toBe(first.worktreePath);
    expect(existsSync(second.worktreePath)).toBe(true);
    expect(await svc.currentBranch(second.worktreePath)).toBe(branchName);
    expect(
      warnLogs.some((args) => String(args[1]).includes("Worktree path already exists")),
    ).toBe(true);

    await svc.removeWorktree(repoPath, second.worktreePath);
  });

  it("warns and still succeeds when origin/<branch> already exists on the remote", async () => {
    const branchName = "hidday/pry-2-remote-exists";

    // Push the branch to origin so `origin/<branchName>` exists before setup.
    git(["branch", branchName, "main"], repoPath);
    git(["push", "origin", branchName], repoPath);
    git(["branch", "-D", branchName], repoPath);
    git(["fetch", "origin"], repoPath);

    const runId = "99998888-7777-6666-5555-444433332222";
    const result = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    expect(existsSync(result.worktreePath)).toBe(true);
    expect(await svc.currentBranch(result.worktreePath)).toBe(branchName);
    expect(
      warnLogs.some((args) => String(args[1]).includes("origin/<branch> already exists")),
    ).toBe(true);

    await svc.removeWorktree(repoPath, result.worktreePath);
  });

  it("commitAndPush commits and pushes changes from a worktree to origin", async () => {
    const runId = "aaaa1111-2222-3333-4444-555566667777";
    const branchName = "hidday/pry-3-commit-and-push";
    const { worktreePath } = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    writeFileSync(join(worktreePath, "feature.txt"), "new feature content\n");

    await svc.commitAndPush(worktreePath, branchName, "Add feature.txt");

    // Verify the commit actually landed on origin (the bare repo), not just locally.
    const remoteLog = git(["log", `origin/${branchName}`, "--oneline"], worktreePath);
    expect(remoteLog).toContain("Add feature.txt");

    await svc.removeWorktree(repoPath, worktreePath);
  });

  it("push throws a GitError wrapping the underlying git failure", async () => {
    const runId = "bbbb1111-2222-3333-4444-555566667777";
    const branchName = "hidday/pry-4-push-fail";
    const { worktreePath } = await svc.setupRunWorktree(repoPath, runId, "main", branchName);

    // Remove the origin remote so the push fails deterministically.
    git(["remote", "remove", "origin"], worktreePath);

    await expect(svc.push(worktreePath, branchName)).rejects.toThrow();

    await svc.removeWorktree(repoPath, worktreePath);
  });
});
