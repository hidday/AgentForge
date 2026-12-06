import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";

/**
 * Additional coverage for POST /api/runs/:id/actions/request-human beyond
 * what request-human.route.test.ts exercises: the 404 (run not found) path,
 * default debounceHours/uiBaseUrl (options omitted), events that don't match
 * the debounce predicate (wrong type / too old), and a null linearIssueIdentifier.
 */
function makeRun(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: "Test issue body.",
    linearIssueTitle: "Add login",
    linearIssueUrl: "https://linear.app/team/issue/LIN-1",
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.AwaitingPlanApproval,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

interface BuildAppOptions {
  run?: ReturnType<typeof makeRun> | null;
  existingEvents?: { eventType: string; createdAt: Date; payloadJson: unknown }[];
  /** When true, omit uiBaseUrl/debounceHours from the options so the route's own defaults apply. */
  omitOptionalRouteOptions?: boolean;
}

async function buildApp(opts: BuildAppOptions = {}) {
  const run = opts.run === undefined ? makeRun() : opts.run;

  const mockRunRepo = {
    findById: vi.fn().mockResolvedValue(run),
    findAll: vi.fn(),
  };
  const mockArtifactRepo = {
    findByRunId: vi.fn().mockResolvedValue([]),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };
  const mockEventRepo = {
    findByRunId: vi.fn().mockResolvedValue(opts.existingEvents ?? []),
    create: vi.fn().mockResolvedValue({}),
  };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  const sendHumanRequest = vi.fn().mockResolvedValue({
    slack: { attempted: true, ok: true },
    email: { attempted: false, ok: false },
  });
  const notificationService = { isConfigured: () => true, sendHumanRequest };

  const app = Fastify({ logger: false });
  registerApiRoutes(
    app,
    mockOrchestrator as never,
    mockEmitter as never,
    mockProcessRunner as never,
    undefined,
    opts.omitOptionalRouteOptions
      ? { notificationService: notificationService as never }
      : {
          notificationService: notificationService as never,
          uiBaseUrl: "http://localhost:5173",
          debounceHours: 6,
        },
  );
  await app.ready();

  return { app, mockRunRepo, mockEventRepo, sendHumanRequest };
}

describe("POST /api/runs/:id/actions/request-human — additional coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 404 when the run does not exist", async () => {
    const { app } = await buildApp({ run: null });

    const response = await app.inject({
      method: "POST",
      url: "/api/runs/missing/actions/request-human",
      payload: { reason: "other", summary: "Need a human" },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Run not found" });
  });

  it("uses the default debounce window (6h) and default uiBaseUrl when options are omitted", async () => {
    const { app, sendHumanRequest } = await buildApp({ omitOptionalRouteOptions: true });

    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "Need a human, no options configured" },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { debounced: boolean };
    expect(body.debounced).toBe(false);
    const payload = sendHumanRequest.mock.calls[0]?.[0] as { runUrl: string } | undefined;
    expect(payload?.runUrl).toBe("http://localhost:5173/runs/run-1");
  });

  it("does not debounce when the only prior HUMAN_REQUESTED-typed check fails because the event type differs", async () => {
    const { app, sendHumanRequest } = await buildApp({
      existingEvents: [
        {
          eventType: "SOME_OTHER_EVENT",
          createdAt: new Date(),
          payloadJson: { reason: "other" },
        },
      ],
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "Different event type on file" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().debounced).toBe(false);
    expect(sendHumanRequest).toHaveBeenCalledTimes(1);
  });

  it("does not debounce when the matching-reason event is older than the debounce window", async () => {
    const staleTs = new Date(Date.now() - 7 * 60 * 60 * 1000); // 7h ago, default window is 6h
    const { app, sendHumanRequest } = await buildApp({
      existingEvents: [
        {
          eventType: RunEvent.HUMAN_REQUESTED,
          createdAt: staleTs,
          payloadJson: { reason: "other" },
        },
      ],
      omitOptionalRouteOptions: true,
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "Old event should not debounce" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().debounced).toBe(false);
    expect(sendHumanRequest).toHaveBeenCalledTimes(1);
  });

  it("sends undefined for linearIssue.identifier when the run has no linearIssueIdentifier", async () => {
    const run = makeRun({ linearIssueIdentifier: null });
    const { app, sendHumanRequest } = await buildApp({ run });

    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "No linear identifier on this run" },
    });

    expect(response.statusCode).toBe(200);
    const payload = sendHumanRequest.mock.calls[0]?.[0] as {
      linearIssue: { identifier?: string };
    };
    expect(payload.linearIssue.identifier).toBeUndefined();
  });
});
