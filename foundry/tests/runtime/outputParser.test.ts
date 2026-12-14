import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

const schema = z.object({ value: z.string(), count: z.number() });

describe("OutputParser.extractStructuredBlock", () => {
  const parser = new OutputParser();

  it("throws OutputParseError when the BEGIN delimiter is missing entirely", () => {
    expect(() => parser.extractStructuredBlock("just some plain CLI chatter, no markers")).toThrow(
      OutputParseError,
    );
  });

  it("includes the delimiter name and a tail of the raw output in the BEGIN-missing error", () => {
    const raw = "a".repeat(600);
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable("expected extractStructuredBlock to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect(parseErr.rawOutput).toBe(raw.slice(-500));
    }
  });

  it("throws OutputParseError when BEGIN is present but END is missing", () => {
    const raw = `noise before ${STRUCTURED_OUTPUT_BEGIN}\n{"value":"x"}\nno end marker here`;
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable("expected extractStructuredBlock to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect(parseErr.message).toContain(STRUCTURED_OUTPUT_END);
    }
  });

  it("extracts and trims the block between the last BEGIN and the following END", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n  { "value": "x" }  \n${STRUCTURED_OUTPUT_END}`;
    expect(parser.extractStructuredBlock(raw)).toBe('{ "value": "x" }');
  });

  it("uses the LAST BEGIN delimiter when the model echoes the marker more than once", () => {
    const raw = [
      STRUCTURED_OUTPUT_BEGIN,
      "stale-output-from-a-previous-attempt",
      STRUCTURED_OUTPUT_END,
      "some retry narration",
      STRUCTURED_OUTPUT_BEGIN,
      '{"value":"final"}',
      STRUCTURED_OUTPUT_END,
    ].join("\n");
    expect(parser.extractStructuredBlock(raw)).toBe('{"value":"final"}');
  });
});

describe("OutputParser.parseJson", () => {
  const parser = new OutputParser();

  it("parses valid JSON into an object", () => {
    expect(parser.parseJson('{"value":"x","count":1}')).toEqual({ value: "x", count: 1 });
  });

  it("throws OutputParseError with the parse failure message and a snippet of the bad block", () => {
    const block = "{not valid json";
    try {
      parser.parseJson(block);
      expect.unreachable("expected parseJson to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain("Failed to parse JSON");
      expect(parseErr.rawOutput).toBe(block.slice(0, 500));
    }
  });
});

describe("OutputParser.validate", () => {
  const parser = new OutputParser();

  it("returns the parsed data when it matches the schema", () => {
    const data = { value: "ok", count: 2 };
    expect(parser.validate(data, schema)).toEqual(data);
  });

  it("throws OutputParseError listing every failing field path and message on schema mismatch", () => {
    const data = { value: 42, count: "not-a-number" };
    try {
      parser.validate(data, schema);
      expect.unreachable("expected validate to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain("value");
      expect(parseErr.message).toContain("count");
      expect(parseErr.rawOutput).toBe(JSON.stringify(data).slice(0, 500));
    }
  });
});

describe("OutputParser.parse (end-to-end)", () => {
  const parser = new OutputParser();

  it("extracts, parses, and validates a well-formed structured block", () => {
    const raw = `thinking...\n${STRUCTURED_OUTPUT_BEGIN}\n{"value":"ok","count":3}\n${STRUCTURED_OUTPUT_END}\ndone`;
    expect(parser.parse(raw, schema)).toEqual({ value: "ok", count: 3 });
  });

  it("propagates the extraction error when no structured block is present", () => {
    expect(() => parser.parse("no markers at all", schema)).toThrow(OutputParseError);
  });

  it("propagates the schema validation error when the payload is well-formed JSON but wrong shape", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"value":"ok"}\n${STRUCTURED_OUTPUT_END}`;
    expect(() => parser.parse(raw, schema)).toThrow(OutputParseError);
  });
});
