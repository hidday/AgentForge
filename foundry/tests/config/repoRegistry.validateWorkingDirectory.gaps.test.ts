import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RepoRegistry, type ReposConfig } from "../../src/config/repoRegistry.js";

const baseConstraints = {
  requiredChecks: [],
  maxFilesChanged: 10,
  maxDiffLines: 500,
  forbiddenPatterns: [],
  mustNotTouch: [],
};

function makeConfig(): ReposConfig {
  return {
    repos: [
      {
        name: "repo-a",
        directory: "repo-a",
        linearProject: "Project A",
        defaultBranch: "main",
        allowedPaths: ["src/"],
        protectedPaths: [],
        constraints: baseConstraints,
      },
    ],
    defaultRepo: "repo-a",
  };
}

function makeLogger() {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  } as unknown as import("../../src/utils/logger.js").Logger;
}

describe("RepoRegistry.validateWorkingDirectory — exotic .git entry", () => {
  let dir: string | undefined;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("rejects a working directory whose .git entry is neither a file nor a directory (e.g. a FIFO)", () => {
    dir = mkdtempSync(join(tmpdir(), "repo-registry-gitfifo-"));
    const gitPath = join(dir, ".git");
    try {
      execFileSync("mkfifo", [gitPath]);
    } catch {
      // mkfifo unavailable on this platform — skip rather than fail the suite.
      return;
    }

    const registry = new RepoRegistry("/root", makeConfig(), makeLogger());
    expect(() => registry.validateWorkingDirectory(dir!)).toThrow(/invalid \.git entry/);
  });
});
