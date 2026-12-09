import { describe, it, expect } from "vitest";
import { parseClaudeOutput } from "./parseClaudeOutput.ts";

describe("parseClaudeOutput - stop_reason/stop_sequence noise without token metadata", () => {
  it("filters a non-JSON fragment matching only the stop_reason/stop_sequence noise pattern", () => {
    const fragment = 'foo"}],"stop_reason":null,"stop_sequence":null,"bar":"baz"}';
    expect(parseClaudeOutput(fragment)).toEqual([]);
  });
});
