import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

const schema = z.object({ value: z.string() });

describe("OutputParser.extractStructuredBlock", () => {
  const parser = new OutputParser();

  it("extracts the JSON block between delimiters", () => {
    const raw = `some preamble\n${STRUCTURED_OUTPUT_BEGIN}\n{"value":"hi"}\n${STRUCTURED_OUTPUT_END}\ntrailer`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"value":"hi"}');
  });

  it("uses the last BEGIN delimiter when the model repeats it (e.g. in a retry/example)", () => {
    const raw = [
      STRUCTURED_OUTPUT_BEGIN,
      '{"value":"first"}',
      STRUCTURED_OUTPUT_END,
      "some extra chatter",
      STRUCTURED_OUTPUT_BEGIN,
      '{"value":"second"}',
      STRUCTURED_OUTPUT_END,
    ].join("\n");
    expect(parser.extractStructuredBlock(raw)).toBe('{"value":"second"}');
  });

  it("throws OutputParseError when the BEGIN delimiter is missing", () => {
    expect(() => parser.extractStructuredBlock("no delimiters here")).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock("no delimiters here");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain(STRUCTURED_OUTPUT_BEGIN);
    }
  });

  it("throws OutputParseError when BEGIN is present but END is missing", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"value":"hi"}`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      expect((err as OutputParseError).message).toContain(STRUCTURED_OUTPUT_END);
    }
  });

  it("truncates the raw snippet attached to the error to 500 chars when BEGIN is missing", () => {
    const raw = "x".repeat(2000);
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      expect((err as OutputParseError).rawOutput.length).toBeLessThanOrEqual(500);
    }
  });
});

describe("OutputParser.parseJson", () => {
  const parser = new OutputParser();

  it("parses valid JSON", () => {
    expect(parser.parseJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("throws OutputParseError with a snippet of the bad block on invalid JSON", () => {
    try {
      parser.parseJson("{not valid json");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("Failed to parse JSON");
      expect((err as OutputParseError).rawOutput).toContain("{not valid json");
    }
  });
});

describe("OutputParser.validate", () => {
  const parser = new OutputParser();

  it("returns the parsed data when it matches the schema", () => {
    expect(parser.validate({ value: "ok" }, schema)).toEqual({ value: "ok" });
  });

  it("throws OutputParseError listing every failing path when validation fails", () => {
    try {
      parser.validate({ value: 42 }, schema);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("value");
      expect((err as OutputParseError).message).toContain("schema validation");
    }
  });

  it("includes multiple issue paths for multi-field failures", () => {
    const multiSchema = z.object({ a: z.string(), b: z.number() });
    try {
      parser.validate({ a: 1, b: "x" }, multiSchema);
      expect.unreachable();
    } catch (err) {
      const message = (err as OutputParseError).message;
      expect(message).toContain("a:");
      expect(message).toContain("b:");
    }
  });
});

describe("OutputParser.parse (end-to-end)", () => {
  const parser = new OutputParser();

  it("extracts, parses, and validates a full structured output block", () => {
    const raw = `chatter\n${STRUCTURED_OUTPUT_BEGIN}\n{"value":"done"}\n${STRUCTURED_OUTPUT_END}`;
    expect(parser.parse(raw, schema)).toEqual({ value: "done" });
  });

  it("propagates the extraction error for output with no delimiters", () => {
    expect(() => parser.parse("nothing to see", schema)).toThrow(OutputParseError);
  });

  it("propagates the validation error when the JSON doesn't match the schema", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"value":123}\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(OutputParseError);
  });
});
