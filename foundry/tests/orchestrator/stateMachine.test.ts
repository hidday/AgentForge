import { describe, it, expect } from "vitest";
import { transition, getValidEvents } from "../../src/orchestrator/stateMachine.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { StateTransitionError } from "../../src/utils/errors.js";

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

describe("stateMachine - invalid transitions", () => {
  it("throws StateTransitionError when the current state has no outgoing transitions at all", () => {
    expect(() => transition(RunState.Done, RunEvent.PLAN_APPROVED)).toThrow(
      StateTransitionError,
    );
    try {
      transition(RunState.Done, RunEvent.PLAN_APPROVED);
      throw new Error("expected transition to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      const stateTransitionError = err as StateTransitionError;
      expect(stateTransitionError.fromState).toBe(RunState.Done);
      expect(stateTransitionError.event).toBe(RunEvent.PLAN_APPROVED);
      expect(stateTransitionError.message).toBe(
        `No transition from state "${RunState.Done}" for event "${RunEvent.PLAN_APPROVED}"`,
      );
    }
  });

  it("throws StateTransitionError when the state exists but the event is not a valid transition for it", () => {
    expect(() => transition(RunState.Todo, RunEvent.PLAN_APPROVED)).toThrow(
      StateTransitionError,
    );
    try {
      transition(RunState.Todo, RunEvent.PLAN_APPROVED);
      throw new Error("expected transition to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      const stateTransitionError = err as StateTransitionError;
      expect(stateTransitionError.fromState).toBe(RunState.Todo);
      expect(stateTransitionError.event).toBe(RunEvent.PLAN_APPROVED);
    }
  });

  it("getValidEvents returns an empty array for a terminal state with no outgoing transitions", () => {
    const validEvents = getValidEvents(RunState.Done);
    expect(validEvents).toEqual([]);
  });
});
