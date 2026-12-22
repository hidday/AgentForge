import { describe, it, expect, vi } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

function makeFakeIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Issue title",
    description: "Issue description",
    branchName: "ai/issue-1",
    priority: 0,
    url: "https://linear.app/team/issue/PRY-1",
    labelIds: [],
    labels: () => Promise.resolve({ nodes: [] }),
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve(null),
    cycle: Promise.resolve(null),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    parent: Promise.resolve(null),
    inverseRelations: () => Promise.resolve({ nodes: [] }),
    ...overrides,
  };
}

function makeClient() {
  const logger = makeLogger();
  const client = new RealLinearClient("test-key", logger as never);
  const sdk = {
    issue: vi.fn(),
    issues: vi.fn(),
    createComment: vi.fn(),
    updateIssue: vi.fn(),
    team: vi.fn(),
    issueLabels: vi.fn(),
    createIssueLabel: vi.fn(),
  };
  (client as unknown as { sdk: typeof sdk }).sdk = sdk;
  return { client, sdk, logger };
}

describe("RealLinearClient.getRelatedContext - missing-connection defaults", () => {
  it("treats an inverseRelations() result with no nodes field as zero blockers", async () => {
    const { client, sdk } = makeClient();
    const focus = makeFakeIssue({
      id: "focus-id",
      // No `nodes` field at all on the resolved connection object.
      inverseRelations: () => Promise.resolve({} as { nodes?: unknown[] }),
    });
    sdk.issue.mockImplementation((id: string) =>
      Promise.resolve(id === "focus-id" ? focus : undefined),
    );

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.blockers).toEqual([]);
  });

  it("defaults a parent's labels to [] when labels() resolves with no nodes field", async () => {
    const { client, sdk } = makeClient();
    const parent = makeFakeIssue({
      id: "parent-id",
      identifier: "PRY-100",
      labels: () => Promise.resolve({} as { nodes?: unknown[] }),
    });
    const focus = makeFakeIssue({
      id: "focus-id",
      parent: Promise.resolve(parent),
    });
    sdk.issue.mockImplementation((id: string) => {
      if (id === "focus-id") return Promise.resolve(focus);
      if (id === "parent-id") return Promise.resolve(parent);
      return Promise.resolve(undefined);
    });

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.parent?.labels).toEqual([]);
  });
});

describe("RealLinearClient.getIssue - missing labels connection", () => {
  it("defaults labels to [] when labels() resolves with no nodes field", async () => {
    const { client, sdk } = makeClient();
    sdk.issue.mockResolvedValue(
      makeFakeIssue({ labels: () => Promise.resolve({} as { nodes?: unknown[] }) }),
    );

    const issue = await client.getIssue("issue-1");

    expect(issue.labels).toEqual([]);
  });
});

describe("RealLinearClient.searchIssues - null/undefined field defaults", () => {
  it("defaults a null description to an empty string", async () => {
    const { client, sdk } = makeClient();
    sdk.issues.mockResolvedValue({
      nodes: [makeFakeIssue({ id: "issue-1", description: null })],
    });

    const [result] = await client.searchIssues({ state: "Todo" });

    expect(result.description).toBe("");
  });

  it("defaults cycle to undefined when the issue has no cycle", async () => {
    const { client, sdk } = makeClient();
    sdk.issues.mockResolvedValue({
      nodes: [makeFakeIssue({ id: "issue-1", cycle: Promise.resolve(null) })],
    });

    const [result] = await client.searchIssues({ state: "Todo" });

    expect(result.cycle).toBeUndefined();
  });
});
