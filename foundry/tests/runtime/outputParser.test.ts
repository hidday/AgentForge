import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

const schema = z.object({
  success: z.boolean(),
  payload: z.object({ value: z.string() }),
});

describe("OutputParser.extractStructuredBlock", () => {
  const parser = new OutputParser();

  it("extracts the text between the begin/end delimiters, trimmed", () => {
    const raw = `preamble\n${STRUCTURED_OUTPUT_BEGIN}\n  {"a":1}  \n${STRUCTURED_OUTPUT_END}\ntrailing`;

    const block = parser.extractStructuredBlock(raw);

    expect(block).toBe('{"a":1}');
  });

  it("uses the LAST begin delimiter when more than one is present", () => {
    const raw = [
      STRUCTURED_OUTPUT_BEGIN,
      "stale-block",
      STRUCTURED_OUTPUT_END,
      "some chatter in between",
      STRUCTURED_OUTPUT_BEGIN,
      "fresh-block",
      STRUCTURED_OUTPUT_END,
    ].join("\n");

    const block = parser.extractStructuredBlock(raw);

    expect(block).toBe("fresh-block");
  });

  it("throws OutputParseError when the begin delimiter is missing", () => {
    const raw = "just some plain text with no delimiters at all";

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

  it("truncates the rawOutput tail to the last 500 chars when begin is missing", () => {
    const raw = "x".repeat(900) + "[END_MARKER]";

    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      const parseErr = err as OutputParseError;
      expect(parseErr.rawOutput).toHaveLength(500);
      expect(parseErr.rawOutput).toContain("[END_MARKER]");
    }
  });

  it("throws OutputParseError when the begin delimiter is present but end is missing", () => {
    const raw = `chatter\n${STRUCTURED_OUTPUT_BEGIN}\n{"a":1}\nno end here`;

    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      parser.extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect(parseErr.message).toContain(STRUCTURED_OUTPUT_END);
      expect(parseErr.rawOutput).toContain('{"a":1}');
    }
  });

  it("looks for the end delimiter only after the chosen begin (not before it)", () => {
    // END appears textually before BEGIN in the raw string; it must be ignored.
    const raw = `${STRUCTURED_OUTPUT_END}\n${STRUCTURED_OUTPUT_BEGIN}\n{"ok":true}`;

    expect(() => parser.extractStructuredBlock(raw)).toThrow(OutputParseError);
  });
});

describe("OutputParser.parseJson", () => {
  const parser = new OutputParser();

  it("parses valid JSON", () => {
    expect(parser.parseJson('{"a":1,"b":[1,2,3]}')).toEqual({ a: 1, b: [1, 2, 3] });
  });

  it("throws OutputParseError with the invalid-JSON message and a snippet on invalid JSON", () => {
    const block = "{not valid json";

    expect(() => parser.parseJson(block)).toThrow(OutputParseError);
    try {
      parser.parseJson(block);
      expect.unreachable();
    } catch (err) {
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain("Failed to parse JSON");
      expect(parseErr.rawOutput).toBe(block.slice(0, 500));
    }
  });

  it("falls back to String(err) when JSON.parse throws a non-Error value", () => {
    const parseSpy = vi.spyOn(JSON, "parse").mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "a plain string failure";
    });

    try {
      expect(() => parser.parseJson("irrelevant")).toThrow(OutputParseError);
      try {
        parser.parseJson("irrelevant");
        expect.unreachable();
      } catch (err) {
        const parseErr = err as OutputParseError;
        expect(parseErr.message).toBe("Failed to parse JSON: a plain string failure");
      }
    } finally {
      parseSpy.mockRestore();
    }
  });

  it("truncates the rawOutput head to the first 500 chars on a long invalid block", () => {
    const block = "{" + "x".repeat(900);

    try {
      parser.parseJson(block);
      expect.unreachable();
    } catch (err) {
      const parseErr = err as OutputParseError;
      expect(parseErr.rawOutput).toHaveLength(500);
    }
  });
});

describe("OutputParser.validate", () => {
  const parser = new OutputParser();

  it("returns the parsed data when it matches the schema", () => {
    const data = { success: true, payload: { value: "ok" } };

    expect(parser.validate(data, schema)).toEqual(data);
  });

  it("throws OutputParseError with per-field issue messages when validation fails", () => {
    const data = { success: "not-a-boolean", payload: { value: 42 } };

    expect(() => parser.validate(data, schema)).toThrow(OutputParseError);
    try {
      parser.validate(data, schema);
      expect.unreachable();
    } catch (err) {
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain("Structured output failed schema validation");
      expect(parseErr.message).toContain("success:");
      expect(parseErr.message).toContain("payload.value:");
      expect(parseErr.rawOutput).toBe(JSON.stringify(data).slice(0, 500));
    }
  });

  it("truncates the rawOutput of a large invalid payload to 500 chars", () => {
    const data = { success: "nope", payload: { value: "x".repeat(900) } };

    try {
      parser.validate(data, schema);
      expect.unreachable();
    } catch (err) {
      const parseErr = err as OutputParseError;
      expect(parseErr.rawOutput).toHaveLength(500);
    }
  });
});

describe("OutputParser.parse (end-to-end)", () => {
  const parser = new OutputParser();

  it("extracts, parses and validates a well-formed structured block", () => {
    const raw = `chatter before\n${STRUCTURED_OUTPUT_BEGIN}\n${JSON.stringify({
      success: true,
      payload: { value: "ok" },
    })}\n${STRUCTURED_OUTPUT_END}\nchatter after`;

    const result = parser.parse(raw, schema);

    expect(result).toEqual({ success: true, payload: { value: "ok" } });
  });

  it("propagates the extraction failure when no delimiter is present", () => {
    expect(() => parser.parse("no delimiters here", schema)).toThrow(OutputParseError);
  });

  it("propagates the JSON parse failure when the block is not valid JSON", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\nnot json at all\n${STRUCTURED_OUTPUT_END}`;

    expect(() => parser.parse(raw, schema)).toThrow(/Failed to parse JSON/);
  });

  it("propagates the schema validation failure when JSON is valid but shape is wrong", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n${JSON.stringify({ wrong: "shape" })}\n${STRUCTURED_OUTPUT_END}`;

    expect(() => parser.parse(raw, schema)).toThrow(/failed schema validation/);
  });
});
