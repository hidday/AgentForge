import { describe, it, expect } from "vitest";
import { transition, getValidEvents } from "../../src/orchestrator/stateMachine.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { StateTransitionError } from "../../src/utils/errors.js";

// Every transition the production table defines, so a regression that
// removes or retargets one is caught immediately.
const EXPECTED_TRANSITIONS: Array<[RunState, RunEvent, RunState]> = [
  [RunState.Todo, RunEvent.RUN_REQUESTED, RunState.Planning],
  [RunState.Planning, RunEvent.PLAN_CREATED, RunState.PlanReview],
  [RunState.PlanReview, RunEvent.PLAN_REVIEW_APPROVED, RunState.AwaitingPlanApproval],
  [RunState.PlanReview, RunEvent.PLAN_REVIEW_CHANGES_REQUESTED, RunState.PlanRevision],
  [RunState.PlanRevision, RunEvent.PLAN_REVISED, RunState.AwaitingPlanApproval],
  [RunState.AwaitingPlanApproval, RunEvent.PLAN_APPROVED, RunState.Implementing],
  [RunState.AwaitingPlanApproval, RunEvent.PLAN_REJECTED, RunState.Planning],
  [RunState.AwaitingPlanApproval, RunEvent.RE_REVIEW_REQUESTED, RunState.PlanReview],
  [RunState.Implementing, RunEvent.EXECUTION_STARTED, RunState.Implementing],
  [RunState.Implementing, RunEvent.EXECUTION_FINISHED, RunState.AIReview],
  [RunState.AIReview, RunEvent.REVIEW_APPROVED, RunState.ReadyForHumanReview],
  [RunState.AIReview, RunEvent.REVIEW_CHANGES_REQUESTED, RunState.AddressingReview],
  [RunState.AddressingReview, RunEvent.REMEDIATION_FINISHED, RunState.AIReview],
  [RunState.ReadyForHumanReview, RunEvent.HUMAN_APPROVED, RunState.Done],
  [RunState.Todo, RunEvent.BLOCKED, RunState.AIBlocked],
  [RunState.Planning, RunEvent.BLOCKED, RunState.AIBlocked],
  [RunState.PlanReview, RunEvent.BLOCKED, RunState.AIBlocked],
  [RunState.PlanRevision, RunEvent.BLOCKED, RunState.AIBlocked],
  [RunState.AwaitingPlanApproval, RunEvent.BLOCKED, RunState.AIBlocked],
  [RunState.Implementing, RunEvent.BLOCKED, RunState.AIBlocked],
  [RunState.AIReview, RunEvent.BLOCKED, RunState.AIBlocked],
  [RunState.AddressingReview, RunEvent.BLOCKED, RunState.AIBlocked],
  [RunState.Todo, RunEvent.NEEDS_HUMAN_CLARIFICATION, RunState.HumanClarificationNeeded],
  [RunState.Planning, RunEvent.NEEDS_HUMAN_CLARIFICATION, RunState.HumanClarificationNeeded],
  [RunState.PlanReview, RunEvent.NEEDS_HUMAN_CLARIFICATION, RunState.HumanClarificationNeeded],
  [
    RunState.AwaitingPlanApproval,
    RunEvent.NEEDS_HUMAN_CLARIFICATION,
    RunState.HumanClarificationNeeded,
  ],
  [RunState.AIBlocked, RunEvent.RESET_TO_TODO, RunState.Todo],
  [RunState.HumanClarificationNeeded, RunEvent.RESET_TO_TODO, RunState.Todo],
  [RunState.Failed, RunEvent.RESET_TO_TODO, RunState.Todo],
  [RunState.HumanClarificationNeeded, RunEvent.CLARIFICATION_PROVIDED, RunState.Planning],
  [RunState.HumanClarificationNeeded, RunEvent.CLARIFICATION_EXHAUSTED, RunState.Failed],
  [RunState.PlanReview, RunEvent.CLARIFICATION_EXHAUSTED, RunState.Failed],
];

describe("stateMachine - full transition table", () => {
  it.each(EXPECTED_TRANSITIONS)(
    "%s + %s -> %s",
    (from, event, to) => {
      expect(transition(from, event)).toBe(to);
    },
  );

  it("getValidEvents returns exactly the events defined for each state with outgoing transitions", () => {
    const byState = new Map<RunState, RunEvent[]>();
    for (const [from, event] of EXPECTED_TRANSITIONS) {
      const list = byState.get(from) ?? [];
      list.push(event);
      byState.set(from, list);
    }
    for (const [state, events] of byState) {
      const valid = getValidEvents(state);
      expect(new Set(valid)).toEqual(new Set(events));
    }
  });

  it("getValidEvents returns an empty array for a terminal state with no outgoing transitions", () => {
    expect(getValidEvents(RunState.Done)).toEqual([]);
  });

  it("throws StateTransitionError for a state that has no entries in the table", () => {
    expect(() => transition(RunState.Done, RunEvent.RUN_REQUESTED)).toThrow(
      StateTransitionError,
    );
  });

  it("throws StateTransitionError for a known state with an unsupported event", () => {
    expect(() => transition(RunState.Todo, RunEvent.HUMAN_APPROVED)).toThrow(
      StateTransitionError,
    );
  });

  it("includes the from-state and event in the StateTransitionError", () => {
    try {
      transition(RunState.Todo, RunEvent.HUMAN_APPROVED);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      const e = err as StateTransitionError;
      expect(e.fromState).toBe(RunState.Todo);
      expect(e.event).toBe(RunEvent.HUMAN_APPROVED);
      expect(e.message).toContain("Todo");
      expect(e.message).toContain("HUMAN_APPROVED");
    }
  });

  it("HUMAN_REQUESTED is declared but wired to no transition in the table", () => {
    expect(() => transition(RunState.Todo, RunEvent.HUMAN_REQUESTED)).toThrow(
      StateTransitionError,
    );
  });
});

describe("stateMachine - clarification transitions", () => {
  it("HumanClarificationNeeded + CLARIFICATION_PROVIDED → Planning", () => {
    const next = transition(RunState.HumanClarificationNeeded, RunEvent.CLARIFICATION_PROVIDED);
    expect(next).toBe(RunState.Planning);
  });

  it("HumanClarificationNeeded + CLARIFICATION_EXHAUSTED → Failed", () => {
    const next = transition(RunState.HumanClarificationNeeded, RunEvent.CLARIFICATION_EXHAUSTED);
    expect(next).toBe(RunState.Failed);
  });

  it("HumanClarificationNeeded + RESET_TO_TODO → Todo (existing behaviour preserved)", () => {
    const next = transition(RunState.HumanClarificationNeeded, RunEvent.RESET_TO_TODO);
    expect(next).toBe(RunState.Todo);
  });

  it("getValidEvents for HumanClarificationNeeded includes CLARIFICATION_PROVIDED and RESET_TO_TODO", () => {
    const validEvents = getValidEvents(RunState.HumanClarificationNeeded);
    expect(validEvents).toContain(RunEvent.CLARIFICATION_PROVIDED);
    expect(validEvents).toContain(RunEvent.RESET_TO_TODO);
  });

  it("getValidEvents for HumanClarificationNeeded includes CLARIFICATION_EXHAUSTED", () => {
    const validEvents = getValidEvents(RunState.HumanClarificationNeeded);
    expect(validEvents).toContain(RunEvent.CLARIFICATION_EXHAUSTED);
  });

  it("Failed allows RESET_TO_TODO to recover", () => {
    const next = transition(RunState.Failed, RunEvent.RESET_TO_TODO);
    expect(next).toBe(RunState.Todo);
  });

  it("Failed has only RESET_TO_TODO as outgoing transition", () => {
    const validEvents = getValidEvents(RunState.Failed);
    expect(validEvents).toHaveLength(1);
    expect(validEvents).toContain(RunEvent.RESET_TO_TODO);
  });
});
