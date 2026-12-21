import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import {
  STRUCTURED_OUTPUT_BEGIN,
  STRUCTURED_OUTPUT_END,
} from "../../src/schemas/cliProtocol.js";

describe("OutputParser", () => {
  const parser = new OutputParser();
  const schema = z.object({ value: z.string() });

  describe("extractStructuredBlock", () => {
    it("extracts and trims the content between the delimiters", () => {
      const raw = `noise before\n${STRUCTURED_OUTPUT_BEGIN}\n  {"value":"ok"}  \n${STRUCTURED_OUTPUT_END}\nnoise after`;
      expect(parser.extractStructuredBlock(raw)).toBe('{"value":"ok"}');
    });

    it("uses the last BEGIN marker when there are multiple", () => {
      const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"value":"old"}\n${STRUCTURED_OUTPUT_END}\n${STRUCTURED_OUTPUT_BEGIN}\n{"value":"new"}\n${STRUCTURED_OUTPUT_END}`;
      expect(parser.extractStructuredBlock(raw)).toBe('{"value":"new"}');
    });

    it("throws OutputParseError when BEGIN delimiter is missing", () => {
      expect(() => parser.extractStructuredBlock("just some plain text output")).toThrow(
        OutputParseError,
      );
      try {
        parser.extractStructuredBlock("just some plain text output");
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(OutputParseError);
        expect((err as OutputParseError).message).toContain(STRUCTURED_OUTPUT_BEGIN);
      }
    });

    it("throws OutputParseError when END delimiter is missing after BEGIN", () => {
      const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"value":"ok"}`;
      try {
        parser.extractStructuredBlock(raw);
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(OutputParseError);
        expect((err as OutputParseError).message).toContain(STRUCTURED_OUTPUT_END);
      }
    });

    it("includes a tail snippet of raw output in the error when BEGIN is missing", () => {
      const raw = "a".repeat(600);
      try {
        parser.extractStructuredBlock(raw);
        expect.fail("should have thrown");
      } catch (err) {
        expect((err as OutputParseError).rawOutput).toHaveLength(500);
      }
    });
  });

  describe("parseJson", () => {
    it("parses a valid JSON block", () => {
      expect(parser.parseJson('{"value":"ok"}')).toEqual({ value: "ok" });
    });

    it("throws OutputParseError with a snippet of the bad block on invalid JSON", () => {
      try {
        parser.parseJson("{not valid json");
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(OutputParseError);
        expect((err as OutputParseError).message).toContain("Failed to parse JSON");
        expect((err as OutputParseError).rawOutput).toContain("{not valid json");
      }
    });
  });

  describe("validate", () => {
    it("returns parsed data for input matching the schema", () => {
      expect(parser.validate({ value: "ok" }, schema)).toEqual({ value: "ok" });
    });

    it("throws OutputParseError listing each validation issue by path", () => {
      try {
        parser.validate({ value: 42 }, schema);
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(OutputParseError);
        expect((err as OutputParseError).message).toContain("value:");
      }
    });

    it("includes a JSON snippet of the offending data in the error", () => {
      try {
        parser.validate({ wrong: "field" }, schema);
        expect.fail("should have thrown");
      } catch (err) {
        expect((err as OutputParseError).rawOutput).toContain("wrong");
      }
    });
  });

  describe("parse", () => {
    it("runs extraction, JSON parsing and schema validation end-to-end", () => {
      const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"value":"end-to-end"}\n${STRUCTURED_OUTPUT_END}`;
      expect(parser.parse(raw, schema)).toEqual({ value: "end-to-end" });
    });

    it("propagates the extraction error when delimiters are absent", () => {
      expect(() => parser.parse("no delimiters here", schema)).toThrow(OutputParseError);
    });

    it("propagates the schema validation error for malformed payloads", () => {
      const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"value":123}\n${STRUCTURED_OUTPUT_END}`;
      expect(() => parser.parse(raw, schema)).toThrow(OutputParseError);
    });
  });
});
