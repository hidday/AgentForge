import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

const parser = new OutputParser();

function wrap(json: string): string {
  return `preamble\n${STRUCTURED_OUTPUT_BEGIN}\n${json}\n${STRUCTURED_OUTPUT_END}\ntrailer`;
}

describe("OutputParser.extractStructuredBlock", () => {
  it("extracts the block between the begin/end delimiters", () => {
    const block = parser.extractStructuredBlock(wrap('{"a":1}'));
    expect(block).toBe('{"a":1}');
  });

  it("uses the last BEGIN delimiter when there are multiple", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\nold\n${STRUCTURED_OUTPUT_END}\n${wrap('{"a":2}')}`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"a":2}');
  });

  it("throws when the begin delimiter is missing", () => {
    expect(() => parser.extractStructuredBlock("no delimiters here")).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock("no delimiters here");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain(STRUCTURED_OUTPUT_BEGIN);
    }
  });

  it("throws when the end delimiter is missing after begin", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(
      new RegExp(`no matching "${STRUCTURED_OUTPUT_END}"`),
    );
  });
});

describe("OutputParser.parseJson", () => {
  it("parses valid JSON", () => {
    expect(parser.parseJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("throws an OutputParseError with a truncated snippet on invalid JSON", () => {
    expect(() => parser.parseJson("{not json")).toThrow(OutputParseError);
    try {
      parser.parseJson("{not json");
      expect.unreachable();
    } catch (err) {
      expect((err as OutputParseError).message).toContain("Failed to parse JSON");
      expect((err as OutputParseError).rawOutput).toBe("{not json");
    }
  });
});

describe("OutputParser.validate", () => {
  const schema = z.object({ name: z.string() });

  it("returns the parsed data when it matches the schema", () => {
    expect(parser.validate({ name: "ok" }, schema)).toEqual({ name: "ok" });
  });

  it("throws an OutputParseError describing the validation issues", () => {
    try {
      parser.validate({ name: 42 }, schema);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("name:");
    }
  });
});

describe("OutputParser.parse", () => {
  const schema = z.object({ value: z.string() });

  it("extracts, parses, and validates an end-to-end raw CLI output", () => {
    const raw = wrap('{"value":"ok"}');
    expect(parser.parse(raw, schema)).toEqual({ value: "ok" });
  });

  it("propagates an OutputParseError from an invalid schema match", () => {
    const raw = wrap('{"value":42}');
    expect(() => parser.parse(raw, schema)).toThrow(OutputParseError);
  });

  it("propagates an OutputParseError from malformed JSON", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\nnot json\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(OutputParseError);
  });
});
