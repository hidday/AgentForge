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
  it("throws StateTransitionError for a state with no transition table entry at all (terminal state Done)", () => {
    expect(() => transition(RunState.Done, RunEvent.RUN_REQUESTED)).toThrow(StateTransitionError);
  });

  it("StateTransitionError for a stateless state reports the attempted state and event", () => {
    try {
      transition(RunState.Done, RunEvent.HUMAN_APPROVED);
      expect.unreachable("expected transition to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      const transitionErr = err as StateTransitionError;
      expect(transitionErr.fromState).toBe(RunState.Done);
      expect(transitionErr.event).toBe(RunEvent.HUMAN_APPROVED);
    }
  });

  it("getValidEvents returns an empty array for a state with no table entry (Done)", () => {
    expect(getValidEvents(RunState.Done)).toEqual([]);
  });

  it("throws StateTransitionError for a known state with an event it doesn't accept", () => {
    // Todo has a table entry (RUN_REQUESTED, BLOCKED, NEEDS_HUMAN_CLARIFICATION)
    // but not HUMAN_APPROVED, which only exists from ReadyForHumanReview.
    expect(() => transition(RunState.Todo, RunEvent.HUMAN_APPROVED)).toThrow(
      StateTransitionError,
    );
  });

  it("StateTransitionError for an unaccepted event on a known state still reports state and event", () => {
    try {
      transition(RunState.Todo, RunEvent.HUMAN_APPROVED);
      expect.unreachable("expected transition to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      const transitionErr = err as StateTransitionError;
      expect(transitionErr.fromState).toBe(RunState.Todo);
      expect(transitionErr.event).toBe(RunEvent.HUMAN_APPROVED);
    }
  });
});
