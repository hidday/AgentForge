import { describe, it, expect } from "vitest";
import { transition, getValidEvents } from "../../src/orchestrator/stateMachine.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { StateTransitionError } from "../../src/utils/errors.js";

describe("stateMachine.transition - invalid transitions", () => {
  it("throws StateTransitionError when the current state has no entries in the transition table at all", () => {
    // RunState.Done is a terminal state with no outgoing transitions defined.
    try {
      transition(RunState.Done, RunEvent.RUN_REQUESTED);
      expect.unreachable("expected transition() to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      expect((err as StateTransitionError).fromState).toBe(RunState.Done);
      expect((err as StateTransitionError).event).toBe(RunEvent.RUN_REQUESTED);
      expect((err as Error).message).toBe(
        `No transition from state "${RunState.Done}" for event "${RunEvent.RUN_REQUESTED}"`,
      );
    }
  });

  it("throws StateTransitionError when the state exists but the event is not a valid transition from it", () => {
    // RunState.Todo exists in the table (RUN_REQUESTED, BLOCKED, NEEDS_HUMAN_CLARIFICATION)
    // but PLAN_APPROVED is not one of its valid events.
    try {
      transition(RunState.Todo, RunEvent.PLAN_APPROVED);
      expect.unreachable("expected transition() to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      expect((err as StateTransitionError).fromState).toBe(RunState.Todo);
      expect((err as StateTransitionError).event).toBe(RunEvent.PLAN_APPROVED);
    }
  });

  it("getValidEvents returns an empty array for a state with no transition-table entry", () => {
    expect(getValidEvents(RunState.Done)).toEqual([]);
  });
});
