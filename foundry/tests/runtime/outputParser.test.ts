import { describe, expect, it } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

const SimpleSchema = z.object({
  name: z.string(),
  count: z.number(),
});

describe("OutputParser", () => {
  const parser = new OutputParser();

  describe("extractStructuredBlock", () => {
    it("extracts the content between the begin/end delimiters", () => {
      const raw = `some preamble\n${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}\n${STRUCTURED_OUTPUT_END}\ntrailer`;
      expect(parser.extractStructuredBlock(raw)).toBe('{"a":1}');
    });

    it("uses the last occurrence of the begin delimiter when there are multiple", () => {
      const raw = `${STRUCTURED_OUTPUT_BEGIN}\nstale\n${STRUCTURED_OUTPUT_END}\n${STRUCTURED_OUTPUT_BEGIN}\nfresh\n${STRUCTURED_OUTPUT_END}`;
      expect(parser.extractStructuredBlock(raw)).toBe("fresh");
    });

    it("throws OutputParseError when the begin delimiter is missing", () => {
      const raw = "no delimiters here at all";
      expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
      try {
        parser.extractStructuredBlock(raw);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(OutputParseError);
        const parseErr = err as OutputParseError;
        expect(parseErr.message).toContain(STRUCTURED_OUTPUT_BEGIN);
        expect(parseErr.rawOutput).toBe(raw.slice(-500));
      }
    });

    it("throws OutputParseError when the end delimiter is missing after begin", () => {
      const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}`;
      expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
      try {
        parser.extractStructuredBlock(raw);
        expect.unreachable();
      } catch (err) {
        const parseErr = err as OutputParseError;
        expect(parseErr.message).toContain(STRUCTURED_OUTPUT_END);
        expect(parseErr.rawOutput).toContain('{"a":1}');
      }
    });

    it("truncates the raw output snippet in the error to 500 characters when begin is missing", () => {
      const raw = "x".repeat(600);
      try {
        parser.extractStructuredBlock(raw);
        expect.unreachable();
      } catch (err) {
        const parseErr = err as OutputParseError;
        expect(parseErr.rawOutput?.length).toBe(500);
      }
    });

    it("trims surrounding whitespace from the extracted block", () => {
      const raw = `${STRUCTURED_OUTPUT_BEGIN}\n   {"a":1}   \n${STRUCTURED_OUTPUT_END}`;
      expect(parser.extractStructuredBlock(raw)).toBe('{"a":1}');
    });
  });

  describe("parseJson", () => {
    it("parses valid JSON", () => {
      expect(parser.parseJson('{"name":"x","count":2}')).toEqual({ name: "x", count: 2 });
    });

    it("throws OutputParseError with a helpful message for invalid JSON", () => {
      expect(() => parser.parseJson("{not json")).toThrow(OutputParseError);
      try {
        parser.parseJson("{not json");
        expect.unreachable();
      } catch (err) {
        const parseErr = err as OutputParseError;
        expect(parseErr.message).toContain("Failed to parse JSON");
        expect(parseErr.rawOutput).toBe("{not json");
      }
    });

    it("truncates the raw snippet in the error to 500 characters for long invalid input", () => {
      const bad = "{" + "x".repeat(600);
      try {
        parser.parseJson(bad);
        expect.unreachable();
      } catch (err) {
        const parseErr = err as OutputParseError;
        expect(parseErr.rawOutput?.length).toBe(500);
      }
    });
  });

  describe("validate", () => {
    it("returns the parsed data when it matches the schema", () => {
      const data = { name: "x", count: 2 };
      expect(parser.validate(data, SimpleSchema)).toEqual(data);
    });

    it("throws OutputParseError listing each validation issue when the schema fails", () => {
      const data = { name: 5, count: "oops" };
      try {
        parser.validate(data, SimpleSchema);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(OutputParseError);
        const parseErr = err as OutputParseError;
        expect(parseErr.message).toContain("Structured output failed schema validation");
        expect(parseErr.message).toContain("name:");
        expect(parseErr.message).toContain("count:");
        expect(parseErr.rawOutput).toBe(JSON.stringify(data).slice(0, 500));
      }
    });
  });

  describe("parse", () => {
    it("extracts, parses, and validates a full structured output block end-to-end", () => {
      const raw = `chatter\n${STRUCTURED_OUTPUT_BEGIN}\n{"name":"abc","count":3}\n${STRUCTURED_OUTPUT_END}`;
      expect(parser.parse(raw, SimpleSchema)).toEqual({ name: "abc", count: 3 });
    });

    it("propagates extraction failure for output missing delimiters", () => {
      expect(() => parser.parse("no block here", SimpleSchema)).toThrow(OutputParseError);
    });

    it("propagates schema validation failure for a structurally valid but schema-invalid block", () => {
      const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"name":123}\n${STRUCTURED_OUTPUT_END}`;
      expect(() => parser.parse(raw, SimpleSchema)).toThrow(OutputParseError);
    });
  });
});
