import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders paragraphs and bold text", () => {
    render(<Markdown>{"Hello **world**"}</Markdown>);
    expect(screen.getByText("world")).toBeDefined();
    expect(screen.getByText("world").tagName).toBe("STRONG");
  });

  it("renders unordered list items", () => {
    render(<Markdown>{"- one\n- two"}</Markdown>);
    expect(screen.getByText("one")).toBeDefined();
    expect(screen.getByText("two")).toBeDefined();
    expect(screen.getByText("one").closest("ul")).not.toBeNull();
  });

  it("renders ordered list items", () => {
    render(<Markdown>{"1. first\n2. second"}</Markdown>);
    expect(screen.getByText("first").closest("ol")).not.toBeNull();
  });

  it("renders inline code without the block styling class", () => {
    render(<Markdown>{"use `inline()` here"}</Markdown>);
    const code = screen.getByText("inline()");
    expect(code.tagName).toBe("CODE");
    expect(code.className).not.toContain("block");
  });

  it("renders fenced code blocks with block styling", () => {
    render(<Markdown>{"```js\nconst x = 1;\n```"}</Markdown>);
    const code = screen.getByText("const x = 1;");
    expect(code.tagName).toBe("CODE");
    expect(code.className).toContain("block");
  });

  it("renders links that open in a new tab safely", () => {
    render(<Markdown>{"[click me](https://example.com)"}</Markdown>);
    const link = screen.getByText("click me");
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("renders headings, blockquotes and horizontal rules", () => {
    const { container } = render(
      <Markdown>{"# Title\n\n> a quote\n\n---"}</Markdown>,
    );
    expect(screen.getByText("Title").tagName).toBe("H1");
    expect(screen.getByText("a quote").closest("blockquote")).not.toBeNull();
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("renders italic text", () => {
    render(<Markdown>{"*italic text*"}</Markdown>);
    expect(screen.getByText("italic text").tagName).toBe("EM");
  });

  it("renders h2, h3, and h4 headings", () => {
    render(<Markdown>{"## Two\n\n### Three\n\n#### Four"}</Markdown>);
    expect(screen.getByText("Two").tagName).toBe("H2");
    expect(screen.getByText("Three").tagName).toBe("H3");
    expect(screen.getByText("Four").tagName).toBe("H4");
  });

  it("renders GFM tables via remark-gfm", () => {
    const table = "| A | B |\n| --- | --- |\n| 1 | 2 |";
    render(<Markdown>{table}</Markdown>);
    expect(screen.getByText("A").tagName).toBe("TH");
    expect(screen.getByText("1").tagName).toBe("TD");
  });

  it("merges a custom className onto the wrapper", () => {
    const { container } = render(
      <Markdown className="custom-wrap">{"text"}</Markdown>,
    );
    expect(container.firstElementChild?.className).toContain("custom-wrap");
  });
});
