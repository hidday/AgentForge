import { describe, it, expect } from "vitest";
import { transition, getValidEvents } from "../../src/orchestrator/stateMachine.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { StateTransitionError } from "../../src/utils/errors.js";

describe("stateMachine - invalid transitions", () => {
  it("throws StateTransitionError when the current state has no outgoing transitions at all", () => {
    // Done is a terminal state with zero entries in the transition table.
    expect(() => transition(RunState.Done, RunEvent.RUN_REQUESTED)).toThrow(StateTransitionError);
    try {
      transition(RunState.Done, RunEvent.RUN_REQUESTED);
      throw new Error("expected transition to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      const stateErr = err as StateTransitionError;
      expect(stateErr.fromState).toBe(RunState.Done);
      expect(stateErr.event).toBe(RunEvent.RUN_REQUESTED);
      expect(stateErr.message).toContain(RunState.Done);
      expect(stateErr.message).toContain(RunEvent.RUN_REQUESTED);
    }
  });

  it("throws StateTransitionError when the state has transitions but not for this event", () => {
    // Todo has RUN_REQUESTED/BLOCKED/NEEDS_HUMAN_CLARIFICATION but not PLAN_CREATED.
    expect(() => transition(RunState.Todo, RunEvent.PLAN_CREATED)).toThrow(StateTransitionError);
    try {
      transition(RunState.Todo, RunEvent.PLAN_CREATED);
      throw new Error("expected transition to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(StateTransitionError);
      const stateErr = err as StateTransitionError;
      expect(stateErr.fromState).toBe(RunState.Todo);
      expect(stateErr.event).toBe(RunEvent.PLAN_CREATED);
    }
  });

  it("getValidEvents returns an empty array for a terminal state with no transitions", () => {
    expect(getValidEvents(RunState.Done)).toEqual([]);
  });
});
