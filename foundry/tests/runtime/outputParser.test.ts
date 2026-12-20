import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import {
  STRUCTURED_OUTPUT_BEGIN,
  STRUCTURED_OUTPUT_END,
} from "../../src/schemas/cliProtocol.js";

const parser = new OutputParser();
const schema = z.object({ ok: z.boolean() });

describe("OutputParser.extractStructuredBlock", () => {
  it("extracts and trims the content between the delimiters", () => {
    const raw = `noise before\n${STRUCTURED_OUTPUT_BEGIN}\n  {"ok":true}  \n${STRUCTURED_OUTPUT_END}\nnoise after`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"ok":true}');
  });

  it("uses the LAST begin delimiter when there are multiple (CLI retries)", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}{"ok":false}${STRUCTURED_OUTPUT_END}\nsome log line\n${STRUCTURED_OUTPUT_BEGIN}{"ok":true}${STRUCTURED_OUTPUT_END}`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"ok":true}');
  });

  it("throws OutputParseError with trailing context when the begin delimiter is missing", () => {
    const raw = "just plain output with no markers";
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).rawOutput).toBe(raw);
      expect((err as OutputParseError).message).toContain(STRUCTURED_OUTPUT_BEGIN);
    }
  });

  it("throws OutputParseError when the end delimiter is missing after a begin delimiter", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}{"ok":true}`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(
      /no matching.*delimiter/,
    );
  });
});

describe("OutputParser.parseJson", () => {
  it("parses a valid JSON block", () => {
    expect(parser.parseJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("throws OutputParseError with the offending snippet on invalid JSON", () => {
    expect(() => parser.parseJson("{not json")).toThrow(OutputParseError);
    try {
      parser.parseJson("{not json");
    } catch (err) {
      expect((err as OutputParseError).rawOutput).toBe("{not json");
      expect((err as OutputParseError).message).toContain("Failed to parse JSON");
    }
  });
});

describe("OutputParser.validate", () => {
  it("returns the parsed data when it matches the schema", () => {
    expect(parser.validate({ ok: true }, schema)).toEqual({ ok: true });
  });

  it("throws OutputParseError listing the validation issues on mismatch", () => {
    try {
      parser.validate({ ok: "not-a-boolean" }, schema);
      throw new Error("expected validate to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("ok:");
    }
  });
});

describe("OutputParser.parse", () => {
  it("runs extraction, JSON parsing, and schema validation end-to-end", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}{"ok":true}${STRUCTURED_OUTPUT_END}`;
    expect(parser.parse(raw, schema)).toEqual({ ok: true });
  });

  it("propagates an extraction failure", () => {
    expect(() => parser.parse("no markers here", schema)).toThrow(OutputParseError);
  });

  it("propagates a schema validation failure", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}{"ok":"nope"}${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(OutputParseError);
  });
});
