import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";
import { OutputParseError } from "../../src/utils/errors.js";

const schema = z.object({ ok: z.boolean() });

describe("OutputParser.extractStructuredBlock", () => {
  const parser = new OutputParser();

  it("extracts the JSON between the begin/end delimiters", () => {
    const raw = `some preamble\n${STRUCTURED_OUTPUT_BEGIN}\n{"ok":true}\n${STRUCTURED_OUTPUT_END}\ntrailer`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"ok":true}');
  });

  it("uses the last begin delimiter when there are multiple (e.g. retries in the transcript)", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"ok":false}\n${STRUCTURED_OUTPUT_END}\nmore text\n${STRUCTURED_OUTPUT_BEGIN}\n{"ok":true}\n${STRUCTURED_OUTPUT_END}`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"ok":true}');
  });

  it("throws OutputParseError when the begin delimiter is missing, with a trailing-output snippet", () => {
    try {
      parser.extractStructuredBlock("no delimiters here");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as Error).message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect((err as OutputParseError).rawOutput).toBe("no delimiters here");
    }
  });

  it("throws OutputParseError when the end delimiter is missing", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"ok":true}`;
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
  });
});

describe("OutputParser.parseJson", () => {
  const parser = new OutputParser();

  it("parses valid JSON", () => {
    expect(parser.parseJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("throws OutputParseError with a message derived from the underlying SyntaxError", () => {
    try {
      parser.parseJson("not json");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as Error).message).toContain("Failed to parse JSON");
    }
  });
});

describe("OutputParser.validate", () => {
  const parser = new OutputParser();

  it("returns the parsed data when it matches the schema", () => {
    expect(parser.validate({ ok: true }, schema)).toEqual({ ok: true });
  });

  it("throws OutputParseError listing the validation issues when the data doesn't match", () => {
    try {
      parser.validate({ ok: "nope" }, schema);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as Error).message).toContain("ok");
    }
  });
});

describe("OutputParser.parse (end to end)", () => {
  const parser = new OutputParser();

  it("extracts, parses, and validates a well-formed structured block", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"ok":true}\n${STRUCTURED_OUTPUT_END}`;
    expect(parser.parse(raw, schema)).toEqual({ ok: true });
  });

  it("propagates the extraction error when delimiters are absent", () => {
    expect(() => parser.parse("plain text", schema)).toThrow(OutputParseError);
  });

  it("propagates the schema validation error for malformed structured data", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"ok":123}\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(OutputParseError);
  });
});
