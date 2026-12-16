import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

describe("OutputParser.extractStructuredBlock", () => {
  const parser = new OutputParser();

  it("extracts the JSON between the begin/end delimiters, trimmed", () => {
    const raw = `preamble\n${STRUCTURED_OUTPUT_BEGIN}\n  {"a":1}  \n${STRUCTURED_OUTPUT_END}\ntrailer`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"a":1}');
  });

  it("throws OutputParseError when the begin delimiter is missing", () => {
    const raw = "no delimiters here at all";
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const e = err as OutputParseError;
      expect(e.message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect(e.rawOutput).toBe(raw.slice(-500));
    }
  });

  it("throws OutputParseError when the begin delimiter is present but no end delimiter follows", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.message).toContain(STRUCTURED_OUTPUT_END);
    }
  });

  it("uses the LAST begin delimiter when the marker text appears multiple times", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"old":true}\n${STRUCTURED_OUTPUT_END}\nsome chatter\n${STRUCTURED_OUTPUT_BEGIN}\n{"new":true}\n${STRUCTURED_OUTPUT_END}`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"new":true}');
  });

  it("truncates the error's rawOutput tail/snippet to 500 chars for a missing begin delimiter", () => {
    const raw = "x".repeat(900);
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.rawOutput).toHaveLength(500);
    }
  });

  it("truncates the error's rawOutput snippet to 500 chars for a missing end delimiter", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}${"y".repeat(900)}`;
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.rawOutput!.length).toBeLessThanOrEqual(500);
    }
  });
});

describe("OutputParser.parseJson", () => {
  const parser = new OutputParser();

  it("parses valid JSON", () => {
    expect(parser.parseJson('{"x":1,"y":[1,2,3]}')).toEqual({ x: 1, y: [1, 2, 3] });
  });

  it("throws OutputParseError with a helpful message on invalid JSON", () => {
    expect(() => parser.parseJson("{not json")).toThrow(OutputParseError);
    try {
      parser.parseJson("{not json");
      expect.unreachable();
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.message).toContain("Failed to parse JSON");
      expect(e.rawOutput).toContain("{not json");
    }
  });

  it("falls back to String(err) when the thrown value is not an Error instance", () => {
    const spy = vi.spyOn(JSON, "parse").mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "a non-Error throw value";
    });
    try {
      parser.parseJson("{}");
      expect.unreachable();
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.message).toBe("Failed to parse JSON: a non-Error throw value");
    } finally {
      spy.mockRestore();
    }
  });

  it("truncates the rawOutput snippet on parse failure to 500 chars", () => {
    const block = "{" + "z".repeat(900);
    try {
      parser.parseJson(block);
      expect.unreachable();
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.rawOutput!.length).toBeLessThanOrEqual(500);
    }
  });
});

describe("OutputParser.validate", () => {
  const parser = new OutputParser();
  const schema = z.object({ name: z.string(), age: z.number() });

  it("returns the parsed data when it matches the schema", () => {
    const data = { name: "Ada", age: 30 };
    expect(parser.validate(data, schema)).toEqual(data);
  });

  it("throws OutputParseError with per-field issue messages when validation fails", () => {
    const data = { name: 42, age: "not a number" };
    try {
      parser.validate(data, schema);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const e = err as OutputParseError;
      expect(e.message).toContain("Structured output failed schema validation");
      expect(e.message).toContain("name:");
      expect(e.message).toContain("age:");
      expect(e.rawOutput).toBe(JSON.stringify(data).slice(0, 500));
    }
  });

  it("joins nested path segments with '.' in the issue message", () => {
    const nestedSchema = z.object({ user: z.object({ email: z.string().email() }) });
    const data = { user: { email: "not-an-email" } };
    try {
      parser.validate(data, nestedSchema);
      expect.unreachable();
    } catch (err) {
      const e = err as OutputParseError;
      expect(e.message).toContain("user.email:");
    }
  });
});

describe("OutputParser.parse (end-to-end)", () => {
  const parser = new OutputParser();
  const schema = z.object({ success: z.boolean() });

  it("extracts, parses, and validates a well-formed structured block", () => {
    const raw = `some text\n${STRUCTURED_OUTPUT_BEGIN}\n{"success":true}\n${STRUCTURED_OUTPUT_END}`;
    expect(parser.parse(raw, schema)).toEqual({ success: true });
  });

  it("propagates the extraction error when no delimiters are present", () => {
    expect(() => parser.parse("plain text", schema)).toThrow(OutputParseError);
  });

  it("propagates the JSON parse error when the block is not valid JSON", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\nnot json\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(/Failed to parse JSON/);
  });

  it("propagates the validation error when the parsed JSON fails the schema", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"success":"not-a-boolean"}\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(/failed schema validation/);
  });
});
