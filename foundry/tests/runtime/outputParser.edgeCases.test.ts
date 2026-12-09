import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";

const schema = z.object({ value: z.string() });

describe("OutputParser.extractStructuredBlock()", () => {
  const parser = new OutputParser();

  it("throws OutputParseError when the BEGIN delimiter is missing", () => {
    expect(() => parser.extractStructuredBlock("just some chatty text")).toThrow(
      OutputParseError,
    );
    try {
      parser.extractStructuredBlock("just some chatty text");
    } catch (err) {
      expect((err as OutputParseError).message).toContain("BEGIN_STRUCTURED_OUTPUT");
    }
  });

  it("throws OutputParseError when BEGIN is present but END is missing", () => {
    const raw = "preamble\nBEGIN_STRUCTURED_OUTPUT\n{\"value\":\"ok\"}";
    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
    } catch (err) {
      expect((err as OutputParseError).message).toContain("END_STRUCTURED_OUTPUT");
    }
  });

  it("uses the LAST occurrence of BEGIN when it appears multiple times", () => {
    const raw = [
      "BEGIN_STRUCTURED_OUTPUT",
      "{\"value\":\"stale\"}",
      "END_STRUCTURED_OUTPUT",
      "some trailing commentary",
      "BEGIN_STRUCTURED_OUTPUT",
      "{\"value\":\"fresh\"}",
      "END_STRUCTURED_OUTPUT",
    ].join("\n");

    const block = parser.extractStructuredBlock(raw);
    expect(JSON.parse(block)).toEqual({ value: "fresh" });
  });

  it("trims surrounding whitespace from the extracted block", () => {
    const raw = "BEGIN_STRUCTURED_OUTPUT\n\n  {\"value\":\"ok\"}  \n\nEND_STRUCTURED_OUTPUT";
    expect(parser.extractStructuredBlock(raw)).toBe('{"value":"ok"}');
  });
});

describe("OutputParser.parseJson()", () => {
  const parser = new OutputParser();

  it("parses valid JSON", () => {
    expect(parser.parseJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("throws OutputParseError with a truncated snippet on invalid JSON", () => {
    expect(() => parser.parseJson("{not valid json")).toThrow(OutputParseError);
    try {
      parser.parseJson("{not valid json");
    } catch (err) {
      expect((err as OutputParseError).message).toContain("Failed to parse JSON");
      expect((err as OutputParseError).rawOutput).toContain("{not valid json");
    }
  });
});

describe("OutputParser.validate()", () => {
  const parser = new OutputParser();

  it("returns the parsed data when it matches the schema", () => {
    const result = parser.validate({ value: "ok" }, schema);
    expect(result).toEqual({ value: "ok" });
  });

  it("throws OutputParseError listing every failing path when validation fails", () => {
    expect(() => parser.validate({ value: 42 }, schema)).toThrow(OutputParseError);
    try {
      parser.validate({ value: 42, extra: true }, schema);
    } catch (err) {
      expect((err as OutputParseError).message).toContain("schema validation");
      expect((err as OutputParseError).message).toContain("value");
    }
  });

  it("truncates a very large payload in the error's rawOutput", () => {
    const bigValue = "x".repeat(1000);
    try {
      parser.validate({ value: 42, big: bigValue }, schema);
      throw new Error("expected validate() to throw");
    } catch (err) {
      expect((err as OutputParseError).rawOutput?.length).toBeLessThanOrEqual(500);
    }
  });
});

describe("OutputParser.parse() — full pipeline", () => {
  const parser = new OutputParser();

  it("extracts, parses, and validates a well-formed structured block end-to-end", () => {
    const raw = "noise\nBEGIN_STRUCTURED_OUTPUT\n{\"value\":\"ok\"}\nEND_STRUCTURED_OUTPUT\nnoise";
    expect(parser.parse(raw, schema)).toEqual({ value: "ok" });
  });

  it("propagates the extraction error when the delimiters are absent", () => {
    expect(() => parser.parse("no delimiters here", schema)).toThrow(OutputParseError);
  });

  it("propagates the validation error when the JSON doesn't match the schema", () => {
    const raw = "BEGIN_STRUCTURED_OUTPUT\n{\"value\":123}\nEND_STRUCTURED_OUTPUT";
    expect(() => parser.parse(raw, schema)).toThrow(OutputParseError);
  });
});
