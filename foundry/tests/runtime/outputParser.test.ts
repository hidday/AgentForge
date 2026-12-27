import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

const schema = z.object({ value: z.string() });

describe("OutputParser.extractStructuredBlock()", () => {
  it("throws OutputParseError when the BEGIN delimiter is missing", () => {
    const raw = "just some chatty text with no markers";

    expect(() => new OutputParser().extractStructuredBlock(raw)).toThrow(OutputParseError);
    try {
      new OutputParser().extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect(parseErr.rawOutput).toBe(raw.slice(-500));
    }
  });

  it("throws OutputParseError when BEGIN is found but END is missing", () => {
    const raw = `preamble\n${STRUCTURED_OUTPUT_BEGIN}\n{"value":"x"}`;

    try {
      new OutputParser().extractStructuredBlock(raw);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain(STRUCTURED_OUTPUT_BEGIN);
      expect(parseErr.message).toContain(STRUCTURED_OUTPUT_END);
      const beginIdx = raw.indexOf(STRUCTURED_OUTPUT_BEGIN);
      expect(parseErr.rawOutput).toBe(raw.slice(beginIdx, beginIdx + 500));
    }
  });

  it("extracts and trims the block between the LAST BEGIN marker and the following END marker", () => {
    const raw = [
      STRUCTURED_OUTPUT_BEGIN,
      '{"value":"stale"}',
      STRUCTURED_OUTPUT_END,
      "some chatter in between",
      STRUCTURED_OUTPUT_BEGIN,
      "  ",
      '{"value":"fresh"}',
      "  ",
      STRUCTURED_OUTPUT_END,
    ].join("\n");

    const block = new OutputParser().extractStructuredBlock(raw);
    expect(block).toBe('{"value":"fresh"}');
  });
});

describe("OutputParser.parseJson()", () => {
  it("parses a valid JSON block", () => {
    expect(new OutputParser().parseJson('{"value":"ok"}')).toEqual({ value: "ok" });
  });

  it("throws OutputParseError with a message and truncated raw block on invalid JSON", () => {
    const block = `{not valid json`;
    try {
      new OutputParser().parseJson(block);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain("Failed to parse JSON");
      expect(parseErr.rawOutput).toBe(block.slice(0, 500));
    }
  });

  it("truncates a very long invalid block to the first 500 characters in rawOutput", () => {
    const block = "{".repeat(600);
    const err = (() => {
      try {
        new OutputParser().parseJson(block);
      } catch (e) {
        return e as OutputParseError;
      }
      return undefined;
    })();

    expect(err).toBeInstanceOf(OutputParseError);
    expect(err?.rawOutput).toHaveLength(500);
    expect(err?.rawOutput).toBe(block.slice(0, 500));
  });
});

describe("OutputParser.validate()", () => {
  it("returns the typed data when the schema matches", () => {
    const data = { value: "ok" };
    expect(new OutputParser().validate(data, schema)).toEqual(data);
  });

  it("throws OutputParseError listing path and message for each failing field", () => {
    const data = { value: 42 };
    try {
      new OutputParser().validate(data, schema);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain("Structured output failed schema validation");
      expect(parseErr.message).toContain("value:");
      expect(parseErr.rawOutput).toBe(JSON.stringify(data).slice(0, 500));
    }
  });

  it("joins nested paths with dots for nested schema failures", () => {
    const nestedSchema = z.object({ outer: z.object({ inner: z.string() }) });
    try {
      new OutputParser().validate({ outer: { inner: 5 } }, nestedSchema);
      expect.unreachable();
    } catch (err) {
      const parseErr = err as OutputParseError;
      expect(parseErr.message).toContain("outer.inner:");
    }
  });
});

describe("OutputParser.parse() end-to-end", () => {
  it("extracts, parses, and validates a well-formed structured output block", () => {
    const raw = `chatter\n${STRUCTURED_OUTPUT_BEGIN}\n{"value":"ok"}\n${STRUCTURED_OUTPUT_END}`;
    expect(new OutputParser().parse(raw, schema)).toEqual({ value: "ok" });
  });

  it("propagates the extraction error when no structured block is present", () => {
    expect(() => new OutputParser().parse("no markers here", schema)).toThrow(OutputParseError);
  });

  it("propagates the JSON parse error when the block is not valid JSON", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\nnot json\n${STRUCTURED_OUTPUT_END}`;
    expect(() => new OutputParser().parse(raw, schema)).toThrow(/Failed to parse JSON/);
  });

  it("propagates the schema validation error when the parsed JSON doesn't match", () => {
    const raw = `${STRUCTURED_OUTPUT_BEGIN}\n{"value":123}\n${STRUCTURED_OUTPUT_END}`;
    expect(() => new OutputParser().parse(raw, schema)).toThrow(/failed schema validation/);
  });
});
