import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeSdkIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "issue-1",
    identifier: "PRY-1",
    title: "Title",
    description: "Desc",
    branchName: "ai/issue-1",
    priority: 1,
    url: "https://linear.app/team/issue/PRY-1",
    labelIds: ["label-bug"],
    state: Promise.resolve({ id: "state-1", name: "Todo" }),
    project: Promise.resolve({ name: "Core" }),
    cycle: Promise.resolve({ name: "Sprint 1" }),
    team: Promise.resolve({ id: "team-1", key: "PRY" }),
    labels: () => Promise.resolve({ nodes: [{ id: "label-bug", name: "bug" }] }),
    ...overrides,
  };
}

function makeClientWithSdk(sdk: Record<string, unknown>) {
  const client = new RealLinearClient("test-key", makeLogger() as never);
  (client as unknown as { sdk: unknown }).sdk = sdk;
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RealLinearClient.listLabels — missing nodes fallback", () => {
  it("returns an empty array and does not populate the cache when labels() resolves with no nodes field", async () => {
    const sdkIssue = makeSdkIssue({ labels: () => Promise.resolve({}) });
    const sdk = { issue: vi.fn().mockResolvedValue(sdkIssue), updateIssue: vi.fn() };
    const client = makeClientWithSdk(sdk);

    const names = await client.listLabels("issue-1");

    expect(names).toEqual([]);

    // Cache stayed empty, so removeLabel must fall back to re-fetching labels
    // from the issue rather than finding a cached id.
    const sdkIssueForRemove = makeSdkIssue({
      labelIds: ["label-bug"],
      labels: () => Promise.resolve({ nodes: [{ id: "label-bug", name: "bug" }] }),
    });
    sdk.issue.mockResolvedValue(sdkIssueForRemove);
    sdk.updateIssue.mockResolvedValue({});
    await client.removeLabel("issue-1", "bug");
    expect(sdk.updateIssue).toHaveBeenCalledWith("issue-1", { labelIds: [] });
  });
});

describe("RealLinearClient updateIssueState — states() with missing nodes", () => {
  it("fails to resolve the state and is a no-op when states() resolves with no nodes field", async () => {
    const sdkIssue = makeSdkIssue({ team: Promise.resolve({ id: "team-1" }) });
    const sdk = {
      issue: vi.fn().mockResolvedValue(sdkIssue),
      team: vi.fn().mockResolvedValue({ states: () => Promise.resolve({}) }),
      updateIssue: vi.fn(),
    };
    const client = makeClientWithSdk(sdk);

    await client.updateIssueState("issue-1", "InProgress");

    expect(sdk.updateIssue).not.toHaveBeenCalled();
  });
});

describe("RealLinearClient resolveOrCreateLabel — cache hit on second call", () => {
  it("reuses the cached label id on a second addLabel call for the same label name, without re-querying issueLabels", async () => {
    const sdkIssueFirst = makeSdkIssue({ labelIds: [], team: Promise.resolve({ id: "team-1" }) });
    const sdkIssueSecond = makeSdkIssue({ labelIds: ["label-existing"], team: Promise.resolve({ id: "team-1" }) });
    const sdk = {
      issue: vi
        .fn()
        .mockResolvedValueOnce(sdkIssueFirst)
        .mockResolvedValueOnce(sdkIssueSecond),
      issueLabels: vi.fn().mockResolvedValue({ nodes: [{ id: "label-existing" }] }),
      createIssueLabel: vi.fn(),
      updateIssue: vi.fn().mockResolvedValue({}),
    };
    const client = makeClientWithSdk(sdk);

    await client.addLabel("issue-1", "urgent");
    expect(sdk.issueLabels).toHaveBeenCalledTimes(1);

    await client.addLabel("issue-1", "urgent");

    // Second call should hit the label cache rather than calling issueLabels again.
    expect(sdk.issueLabels).toHaveBeenCalledTimes(1);
    expect(sdk.updateIssue).toHaveBeenLastCalledWith("issue-1", { labelIds: ["label-existing"] });
  });
});
