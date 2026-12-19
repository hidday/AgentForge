import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";

const schema = z.object({
  success: z.boolean(),
  stage: z.literal("planner"),
  payload: z.object({ value: z.string() }),
});

describe("OutputParser.extractStructuredBlock()", () => {
  it("extracts the trimmed text between BEGIN and END delimiters", () => {
    const parser = new OutputParser();
    const raw = `preamble\nBEGIN_STRUCTURED_OUTPUT\n  { "a": 1 }  \nEND_STRUCTURED_OUTPUT\ntrailing`;

    expect(parser.extractStructuredBlock(raw)).toBe('{ "a": 1 }');
  });

  it("uses the LAST BEGIN delimiter when multiple are present", () => {
    const parser = new OutputParser();
    const raw = [
      "BEGIN_STRUCTURED_OUTPUT",
      "stale block, should be ignored",
      "END_STRUCTURED_OUTPUT",
      "some chatter in between",
      "BEGIN_STRUCTURED_OUTPUT",
      "final block",
      "END_STRUCTURED_OUTPUT",
    ].join("\n");

    expect(parser.extractStructuredBlock(raw)).toBe("final block");
  });

  it("throws OutputParseError when no BEGIN delimiter is present", () => {
    const parser = new OutputParser();
    expect(() => parser.extractStructuredBlock("no markers here")).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock("no markers here");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("BEGIN_STRUCTURED_OUTPUT");
      expect((err as OutputParseError).rawOutput).toBe("no markers here");
    }
  });

  it("throws OutputParseError when BEGIN is present but END is missing", () => {
    const parser = new OutputParser();
    const raw = "chatter BEGIN_STRUCTURED_OUTPUT { unterminated";

    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("END_STRUCTURED_OUTPUT");
      expect((err as OutputParseError).rawOutput).toContain("{ unterminated");
    }
  });

  it("requires END to appear after BEGIN, not merely anywhere in the string", () => {
    const parser = new OutputParser();
    // END marker appears only BEFORE the (last) BEGIN marker — must still fail.
    const raw = "END_STRUCTURED_OUTPUT some text BEGIN_STRUCTURED_OUTPUT unterminated";

    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
  });
});

describe("OutputParser.parseJson()", () => {
  it("parses valid JSON", () => {
    const parser = new OutputParser();
    expect(parser.parseJson('{"a":1,"b":[1,2,3]}')).toEqual({ a: 1, b: [1, 2, 3] });
  });

  it("throws OutputParseError with a snippet of the bad block on invalid JSON", () => {
    const parser = new OutputParser();
    const bad = "{not valid json";
    try {
      parser.parseJson(bad);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("Failed to parse JSON");
      expect((err as OutputParseError).rawOutput).toBe(bad);
    }
  });

  it("truncates the rawOutput snippet on invalid JSON to 500 characters", () => {
    const parser = new OutputParser();
    const bad = `{${"x".repeat(600)}`;
    try {
      parser.parseJson(bad);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as OutputParseError).rawOutput).toHaveLength(500);
    }
  });
});

describe("OutputParser.validate()", () => {
  it("returns the parsed data when it matches the schema", () => {
    const parser = new OutputParser();
    const data = { success: true, stage: "planner", payload: { value: "ok" } };
    expect(parser.validate(data, schema)).toEqual(data);
  });

  it("throws OutputParseError with a formatted issue list when schema validation fails", () => {
    const parser = new OutputParser();
    const data = { success: "not-a-bool", stage: "wrong-stage", payload: { value: 5 } };

    try {
      parser.validate(data, schema);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const message = (err as OutputParseError).message;
      expect(message).toContain("Structured output failed schema validation");
      expect(message).toContain("success:");
      expect(message).toContain("stage:");
      expect(message).toContain("payload.value:");
      expect((err as OutputParseError).rawOutput).toBe(JSON.stringify(data));
    }
  });
});

describe("OutputParser.parse() (end-to-end)", () => {
  it("extracts, parses, and validates a well-formed structured block", () => {
    const parser = new OutputParser();
    const raw = `chatter\nBEGIN_STRUCTURED_OUTPUT\n{"success":true,"stage":"planner","payload":{"value":"ok"}}\nEND_STRUCTURED_OUTPUT`;

    expect(parser.parse(raw, schema)).toEqual({
      success: true,
      stage: "planner",
      payload: { value: "ok" },
    });
  });

  it("propagates the delimiter error when no structured block is present", () => {
    const parser = new OutputParser();
    expect(() => parser.parse("just plain text", schema)).toThrow(/BEGIN_STRUCTURED_OUTPUT/);
  });

  it("propagates the JSON error when the block is not valid JSON", () => {
    const parser = new OutputParser();
    const raw = "BEGIN_STRUCTURED_OUTPUT\nnot json\nEND_STRUCTURED_OUTPUT";
    expect(() => parser.parse(raw, schema)).toThrow(/Failed to parse JSON/);
  });

  it("propagates the schema validation error when the parsed JSON doesn't match", () => {
    const parser = new OutputParser();
    const raw =
      'BEGIN_STRUCTURED_OUTPUT\n{"success":true,"stage":"not-planner","payload":{"value":"x"}}\nEND_STRUCTURED_OUTPUT';
    expect(() => parser.parse(raw, schema)).toThrow(/failed schema validation/);
  });
});
