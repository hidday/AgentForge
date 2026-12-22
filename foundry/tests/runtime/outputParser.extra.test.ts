import { describe, it, expect, vi, afterEach } from "vitest";
import { OutputParser } from "../../src/runtime/outputParser.js";
import { OutputParseError } from "../../src/utils/errors.js";

describe("OutputParser.parseJson — non-Error throw from JSON.parse", () => {
  const parser = new OutputParser();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("falls back to String(err) in the message when JSON.parse throws a non-Error value", () => {
    vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "a plain string rejection, not an Error instance";
    });

    try {
      parser.parseJson('{"irrelevant":true}');
      expect.fail("expected parseJson to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain(
        "a plain string rejection, not an Error instance",
      );
    }
  });

  it("uses err.message when JSON.parse throws a real Error (SyntaxError)", () => {
    try {
      parser.parseJson("{not valid json");
      expect.fail("expected parseJson to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(OutputParseError);
      expect((err as OutputParseError).message).toContain("Failed to parse JSON:");
    }
  });
});
