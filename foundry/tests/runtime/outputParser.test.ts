import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import {
  STRUCTURED_OUTPUT_BEGIN,
  STRUCTURED_OUTPUT_END,
} from "../../src/schemas/cliProtocol.js";

describe("OutputParser.extractStructuredBlock", () => {
  const parser = new OutputParser();

  it("extracts the content between BEGIN/END delimiters, trimmed", () => {
    const raw = `some preamble\n${STRUCTURED_OUTPUT_BEGIN}\n  {"a":1}  \n${STRUCTURED_OUTPUT_END}\ntrailer`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"a":1}');
  });

  it("uses the LAST begin delimiter when multiple are present", () => {
    const raw =
      `${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}\n${STRUCTURED_OUTPUT_END}\n` +
      `noise\n${STRUCTURED_OUTPUT_BEGIN}\n{"a":2}\n${STRUCTURED_OUTPUT_END}`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"a":2}');
  });

  it("throws OutputParseError when BEGIN delimiter is missing", () => {
    expect(() => parser.extractStructuredBlock("no delimiters here")).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock("no delimiters here");
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain(STRUCTURED_OUTPUT_BEGIN);
    }
  });

  it("throws OutputParseError when END delimiter is missing after BEGIN", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain(STRUCTURED_OUTPUT_END);
    }
  });

  it("does not match an END delimiter that appears before BEGIN", () => {
    // END appears before BEGIN in the text; the real END after BEGIN is missing,
    // so this must still fail rather than slicing backwards.
    const raw = `${STRUCTURED_OUTPUT_END}\n${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
  });
});

describe("OutputParser.parseJson", () => {
  const parser = new OutputParser();

  it("parses valid JSON", () => {
    expect(parser.parseJson('{"x":42}')).toEqual({ x: 42 });
  });

  it("stringifies a non-Error thrown by JSON.parse instead of reading .message", () => {
    const spy = vi.spyOn(JSON, "parse").mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw "not-an-error-object";
    });
    try {
      parser.parseJson('{"a":1}');
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("not-an-error-object");
    } finally {
      spy.mockRestore();
    }
  });

  it("throws OutputParseError with a snippet of the bad block on invalid JSON", () => {
    try {
      parser.parseJson("{not json");
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("Failed to parse JSON");
      expect((err as OutputParseError).rawOutput).toContain("{not json");
    }
  });
});

describe("OutputParser.validate", () => {
  const parser = new OutputParser();
  const schema = z.object({ name: z.string(), count: z.number() });

  it("returns the parsed data when it matches the schema", () => {
    const result = parser.validate({ name: "a", count: 1 }, schema);
    expect(result).toEqual({ name: "a", count: 1 });
  });

  it("throws OutputParseError with issue paths when schema validation fails", () => {
    try {
      parser.validate({ name: "a", count: "not a number" }, schema);
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("count");
      expect((err as OutputParseError).message).toContain("schema validation");
    }
  });

  it("includes the raw (truncated) data in rawOutput on failure", () => {
    try {
      parser.validate({ name: 123 }, schema);
      throw new Error("expected throw");
    } catch (err) {
      expect((err as OutputParseError).rawOutput).toContain('"name":123');
    }
  });
});

describe("OutputParser.parse (end-to-end)", () => {
  const parser = new OutputParser();
  const schema = z.object({ ok: z.boolean() });

  it("extracts, parses, and validates a full structured output envelope", () => {
    const raw = `log line\n${STRUCTURED_OUTPUT_BEGIN}\n{"ok":true}\n${STRUCTURED_OUTPUT_END}\n`;
    expect(parser.parse(raw, schema)).toEqual({ ok: true });
  });

  it("propagates the extraction error when delimiters are missing", () => {
    expect(() => parser.parse("nothing here", schema)).toThrow(OutputParseError);
  });

  it("propagates the JSON parse error for a malformed block", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\nnot json\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(/Failed to parse JSON/);
  });

  it("propagates the schema validation error for a well-formed but invalid payload", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"ok":"nope"}\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(/schema validation/);
  });
});
