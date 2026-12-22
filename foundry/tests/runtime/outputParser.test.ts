import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";

const schema = z.object({ value: z.string() });

describe("OutputParser.extractStructuredBlock", () => {
  const parser = new OutputParser();

  it("extracts the block between the begin/end delimiters", () => {
    const raw = `some preamble\nBEGIN_STRUCTURED_OUTPUT\n{"value":"ok"}\nEND_STRUCTURED_OUTPUT\ntrailer`;
    expect(parser.extractStructuredBlock(raw)).toBe('{"value":"ok"}');
  });

  it("uses the LAST begin delimiter when there are multiple (e.g. CLI retries)", () => {
    const raw = [
      "BEGIN_STRUCTURED_OUTPUT",
      '{"value":"stale"}',
      "END_STRUCTURED_OUTPUT",
      "some retry text",
      "BEGIN_STRUCTURED_OUTPUT",
      '{"value":"fresh"}',
      "END_STRUCTURED_OUTPUT",
    ].join("\n");
    expect(parser.extractStructuredBlock(raw)).toBe('{"value":"fresh"}');
  });

  it("throws OutputParseError when the begin delimiter is missing", () => {
    expect(() => parser.extractStructuredBlock("no markers here")).toThrow(OutputParseError);
  });

  it("includes only the last 500 chars of raw output in the error when begin delimiter is missing", () => {
    const raw = "x".repeat(600);
    try {
      parser.extractStructuredBlock(raw);
      expect.fail("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).rawOutput).toHaveLength(500);
      expect((err as OutputParseError).rawOutput).toBe(raw.slice(-500));
    }
  });

  it("throws OutputParseError when the end delimiter is missing after a begin delimiter", () => {
    const raw = "BEGIN_STRUCTURED_OUTPUT\n{\"value\":\"ok\"";
    expect(() => parser.extractStructuredBlock(raw)).toThrow(
      /no matching "END_STRUCTURED_OUTPUT" delimiter/,
    );
  });

  it("trims surrounding whitespace from the extracted block", () => {
    const raw = "BEGIN_STRUCTURED_OUTPUT\n\n  {\"value\":\"ok\"}  \n\nEND_STRUCTURED_OUTPUT";
    expect(parser.extractStructuredBlock(raw)).toBe('{"value":"ok"}');
  });
});

describe("OutputParser.parseJson", () => {
  const parser = new OutputParser();

  it("parses valid JSON", () => {
    expect(parser.parseJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("throws OutputParseError with the offending snippet on invalid JSON", () => {
    try {
      parser.parseJson("{not json");
      expect.fail("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("Failed to parse JSON");
      expect((err as OutputParseError).rawOutput).toBe("{not json");
    }
  });

  it("truncates the snippet in the error to 500 chars for very long invalid blocks", () => {
    const block = "{" + "x".repeat(600);
    try {
      parser.parseJson(block);
      expect.fail("expected throw");
    } catch (err) {
      expect((err as OutputParseError).rawOutput).toHaveLength(500);
    }
  });
});

describe("OutputParser.validate", () => {
  const parser = new OutputParser();

  it("returns the parsed data when it matches the schema", () => {
    expect(parser.validate({ value: "ok" }, schema)).toEqual({ value: "ok" });
  });

  it("throws OutputParseError listing field path and message on schema mismatch", () => {
    try {
      parser.validate({ value: 42 }, schema);
      expect.fail("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("value:");
      expect((err as OutputParseError).message).toContain("schema validation");
    }
  });

  it("joins nested paths with dots for nested schema failures", () => {
    const nested = z.object({ outer: z.object({ inner: z.number() }) });
    try {
      parser.validate({ outer: { inner: "not-a-number" } }, nested);
      expect.fail("expected throw");
    } catch (err) {
      expect((err as OutputParseError).message).toContain("outer.inner:");
    }
  });
});

describe("OutputParser.parse (end-to-end)", () => {
  const parser = new OutputParser();

  it("extracts, parses, and validates a well-formed structured output block", () => {
    const raw = `noise BEGIN_STRUCTURED_OUTPUT\n{"value":"hello"}\nEND_STRUCTURED_OUTPUT noise`;
    expect(parser.parse(raw, schema)).toEqual({ value: "hello" });
  });

  it("propagates the extraction error when no delimiters are present", () => {
    expect(() => parser.parse("plain text", schema)).toThrow(OutputParseError);
  });

  it("propagates the JSON parse error when the block is not valid JSON", () => {
    const raw = "BEGIN_STRUCTURED_OUTPUT\nnot json at all\nEND_STRUCTURED_OUTPUT";
    expect(() => parser.parse(raw, schema)).toThrow(/Failed to parse JSON/);
  });

  it("propagates the schema validation error when JSON is valid but shape is wrong", () => {
    const raw = 'BEGIN_STRUCTURED_OUTPUT\n{"value":123}\nEND_STRUCTURED_OUTPUT';
    expect(() => parser.parse(raw, schema)).toThrow(/schema validation/);
  });
});
