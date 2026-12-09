import { describe, it, expect, vi, beforeEach } from "vitest";

const mockOctokitInstance = {
  repos: { get: vi.fn() },
  git: { getRef: vi.fn(), createRef: vi.fn() },
  pulls: {
    create: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    createReviewComment: vi.fn(),
    createReplyForReviewComment: vi.fn(),
    createReview: vi.fn(),
  },
  issues: { createComment: vi.fn(), listComments: vi.fn() },
  graphql: vi.fn(),
};

vi.mock("@octokit/rest", () => ({
  Octokit: vi.fn(() => mockOctokitInstance),
}));

const { RealGitHubClient } = await import("../../src/github/realGitHubClient.js");

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeClient() {
  return new RealGitHubClient("gh-token", makeLogger() as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RealGitHubClient — wrapError propagation on SDK failures", () => {
  it("markPRReady wraps and rethrows when the readyForReview GraphQL mutation fails", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockResolvedValueOnce({
      data: { draft: true, node_id: "PR_node123" },
    });
    mockOctokitInstance.graphql.mockRejectedValueOnce(new Error("GraphQL error: not authorized"));

    await expect(client.markPRReady("acme/repo", 1)).rejects.toThrow(
      /GitHub markPRReady failed for "acme\/repo".*not authorized/,
    );
  });

  it("listPRComments wraps and rethrows when the SDK call fails", async () => {
    const client = makeClient();
    mockOctokitInstance.issues.listComments.mockRejectedValueOnce(new Error("rate limited"));

    await expect(client.listPRComments("acme/repo", 7)).rejects.toThrow(
      /GitHub listPRComments failed for "acme\/repo".*rate limited/,
    );
  });
});
