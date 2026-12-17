import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

const parser = new OutputParser();

describe("OutputParser.extractStructuredBlock", () => {
  it("extracts and trims the content between the begin/end delimiters", () => {
    const raw = `some preamble\n${STRUCTURED_OUTPUT_BEGIN}\n  {"a":1}  \n${STRUCTURED_OUTPUT_END}\ntrailer`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"a":1}');
  });

  it("throws OutputParseError when the begin delimiter is missing", () => {
    const raw = "no delimiters here at all";
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const e = err as OutputParseError;
      expect(e.message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect(e.rawOutput).toBe(raw.slice(-500));
    }
  });

  it("tail-truncates rawOutput to the last 500 chars when the begin delimiter is missing from a long string", () => {
    const raw = "x".repeat(900) + "[END_MARKER]";
    try {
      parser.extractStructuredBlock(raw);
      throw new Error("expected throw");
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.rawOutput).toHaveLength(500);
      expect(e.rawOutput).toContain("[END_MARKER]");
    }
  });

  it("uses the LAST occurrence of the begin delimiter when it appears more than once", () => {
    const raw =
      `${STRUCTURED_OUTPUT_BEGIN}\n{"stale":true}\n${STRUCTURED_OUTPUT_END}\n` +
      `noise\n${STRUCTURED_OUTPUT_BEGIN}\n{"fresh":true}\n${STRUCTURED_OUTPUT_END}`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"fresh":true}');
  });

  it("throws OutputParseError when a begin delimiter is found but no matching end delimiter follows it", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}\nno end marker here`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
      throw new Error("expected throw");
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect(e.message).toContain(STRUCTURED_OUTPUT_END);
      expect(e.rawOutput).toBe(raw.slice(0, 500));
    }
  });

  it("does not mistake an end delimiter occurring BEFORE the begin delimiter for a match", () => {
    // END appears earlier in the string, but only content AFTER the (last) BEGIN counts
    // as the search start, so this must still report "no matching end delimiter".
    const raw = `${STRUCTURED_OUTPUT_END}\nsome text\n${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(
      /no matching "END_STRUCTURED_OUTPUT" delimiter/,
    );
  });
});

describe("OutputParser.parseJson", () => {
  it("parses a valid JSON block", () => {
    expect(parser.parseJson('{"a":1,"b":[1,2,3]}')).toEqual({ a: 1, b: [1, 2, 3] });
  });

  it("throws OutputParseError with the failing block as a snippet when JSON is malformed", () => {
    const block = "{not valid json";
    try {
      parser.parseJson(block);
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const e = err as OutputParseError;
      expect(e.message).toContain("Failed to parse JSON");
      expect(e.rawOutput).toBe(block.slice(0, 500));
    }
  });

  it("head-truncates rawOutput to the first 500 chars for a long malformed block", () => {
    const block = "{" + "x".repeat(900);
    const e = (() => {
      try {
        parser.parseJson(block);
      } catch (err) {
        return err as OutputParseError;
      }
      throw new Error("expected throw");
    })();
    expect(e.rawOutput).toHaveLength(500);
    expect(e.rawOutput).toBe(block.slice(0, 500));
  });
});

describe("OutputParser.validate", () => {
  const schema = z.object({
    success: z.boolean(),
    stage: z.literal("planner"),
    payload: z.object({ value: z.string() }),
  });

  it("returns the parsed data when it matches the schema", () => {
    const data = { success: true, stage: "planner", payload: { value: "ok" } };
    expect(parser.validate(data, schema)).toEqual(data);
  });

  it("throws OutputParseError listing each validation issue with its path and message", () => {
    const data = { success: "not-a-boolean", stage: "wrong-stage", payload: { value: 123 } };
    try {
      parser.validate(data, schema);
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const e = err as OutputParseError;
      expect(e.message).toContain("Structured output failed schema validation");
      expect(e.message).toContain("success:");
      expect(e.message).toContain("stage:");
      expect(e.message).toContain("payload.value:");
      expect(e.rawOutput).toBe(JSON.stringify(data).slice(0, 500));
    }
  });

  it("joins a nested field path with dots in the issue message", () => {
    const data = { success: true, stage: "planner", payload: { value: 42 } };
    try {
      parser.validate(data, schema);
      throw new Error("expected throw");
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.message).toMatch(/payload\.value:/);
    }
  });
});

describe("OutputParser.parse — end-to-end", () => {
  const schema = z.object({
    success: z.boolean(),
    stage: z.literal("planner"),
    payload: z.object({ value: z.string() }),
  });

  it("extracts, parses and validates a well-formed structured block", () => {
    const raw = `chatter\n${STRUCTURED_OUTPUT_BEGIN}\n${JSON.stringify({
      success: true,
      stage: "planner",
      payload: { value: "ok" },
    })}\n${STRUCTURED_OUTPUT_END}\n`;

    expect(parser.parse(raw, schema)).toEqual({
      success: true,
      stage: "planner",
      payload: { value: "ok" },
    });
  });

  it("propagates the extraction error when no structured block is present", () => {
    expect(() => parser.parse("just plain text", schema)).toThrow(
      /Could not find "BEGIN_STRUCTURED_OUTPUT"/,
    );
  });

  it("propagates the JSON parse error when the block is not valid JSON", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\nnot json\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(/Failed to parse JSON/);
  });

  it("propagates the schema validation error when the parsed JSON doesn't match the schema", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n${JSON.stringify({ wrong: "shape" })}\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(/failed schema validation/);
  });
});
