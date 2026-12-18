import { describe, it, expect, vi } from "vitest";
import { RealLinearClient } from "../../src/linear/realLinearClient.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeClient() {
  const logger = makeLogger();
  const client = new RealLinearClient("test-key", logger as never);
  return { client, logger };
}

function setSdk(client: RealLinearClient, sdk: Record<string, unknown>) {
  (client as unknown as { sdk: Record<string, unknown> }).sdk = sdk;
}

describe("RealLinearClient — nullish-coalescing fallbacks for missing SDK connections", () => {
  it("listLabels returns [] when the issue's labels() connection itself is null/undefined", async () => {
    const { client } = makeClient();
    setSdk(client, { issue: () => Promise.resolve({ labels: () => Promise.resolve(undefined) }) });

    await expect(client.listLabels("issue-1")).resolves.toEqual([]);
  });

  it("updateIssueState warns and does nothing when the team's states() connection is null/undefined", async () => {
    const updateIssue = vi.fn();
    const team = vi.fn().mockResolvedValue({ states: () => Promise.resolve(undefined) });
    const { client, logger } = makeClient();
    setSdk(client, {
      issue: () => Promise.resolve({ team: Promise.resolve({ id: "team-1" }) }),
      team,
      updateIssue,
    });

    await client.updateIssueState("issue-1", "Done");

    expect(updateIssue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("searchIssues defaults an issue's labels to [] when its labels() connection is null/undefined", async () => {
    const { client } = makeClient();
    setSdk(client, {
      issues: () =>
        Promise.resolve({
          nodes: [
            {
              id: "issue-1",
              identifier: "PRY-1",
              title: "Title",
              description: "desc",
              branchName: "ai/issue-1",
              priority: 0,
              url: "https://linear.app/x",
              labels: () => Promise.resolve(undefined),
              project: Promise.resolve(null),
              cycle: Promise.resolve(null),
              team: Promise.resolve(null),
            },
          ],
        }),
    });

    const results = await client.searchIssues({ state: "Todo" });

    expect(results[0].labels).toEqual([]);
  });

  it("getRelatedContext defaults a parent's labels/state when their connections are null/undefined", async () => {
    const { client } = makeClient();
    const parent = {
      id: "parent-id",
      identifier: "PRY-100",
      title: "Parent",
      description: null,
      priority: 1,
      url: "https://linear.app/x",
      labels: () => Promise.resolve(undefined),
      state: Promise.resolve(undefined),
    };
    const focus = {
      id: "focus-id",
      parent: Promise.resolve(parent),
      inverseRelations: () => Promise.resolve({ nodes: [] }),
    };
    setSdk(client, {
      issue: (id: string) => Promise.resolve(id === "focus-id" ? focus : parent),
    });

    const ctx = await client.getRelatedContext("focus-id");

    expect(ctx.parent).toMatchObject({ id: "parent-id", labels: [], state: "Unknown" });
  });

  it("addLabel reuses the in-process label cache on a second call for the same label, skipping the SDK lookup", async () => {
    const updateIssue = vi.fn().mockResolvedValue({});
    const issueLabels = vi.fn().mockResolvedValue({ nodes: [{ id: "label-1" }] });
    const { client } = makeClient();
    setSdk(client, {
      issue: () => Promise.resolve({ team: Promise.resolve({ id: "team-1" }), labelIds: [] }),
      issueLabels,
      updateIssue,
    });

    await client.addLabel("issue-1", "bug");
    await client.addLabel("issue-2", "bug");

    expect(issueLabels).toHaveBeenCalledTimes(1);
    expect(updateIssue).toHaveBeenNthCalledWith(2, "issue-2", { labelIds: ["label-1"] });
  });
});
