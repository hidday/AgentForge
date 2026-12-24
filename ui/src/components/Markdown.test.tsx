import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders plain paragraph text", () => {
    render(<Markdown>Hello world</Markdown>);
    expect(screen.getByText("Hello world")).toBeDefined();
  });

  it("renders bold and italic emphasis", () => {
    const { container } = render(<Markdown>**bold** and *italic*</Markdown>);
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector("em")?.textContent).toBe("italic");
  });

  it("renders a bulleted list", () => {
    const { container } = render(<Markdown>{"- one\n- two"}</Markdown>);
    const items = container.querySelectorAll("ul li");
    expect(items.length).toBe(2);
    expect(items[0]?.textContent).toBe("one");
  });

  it("renders a numbered list", () => {
    const { container } = render(<Markdown>{"1. first\n2. second"}</Markdown>);
    const items = container.querySelectorAll("ol li");
    expect(items.length).toBe(2);
    expect(items[1]?.textContent).toBe("second");
  });

  it("renders an inline code span distinctly from a fenced code block with a language tag", () => {
    const { container } = render(
      <Markdown>{"`inline`\n\n```js\nblock\n```"}</Markdown>,
    );
    const codes = container.querySelectorAll("code");
    expect(codes.length).toBe(2);
    // The fenced block (language-tagged) gets the "block" display styling,
    // the inline code does not.
    expect(codes[0]?.className).not.toContain("block");
    expect(codes[1]?.className).toContain("block");
  });

  it("renders a link with target=_blank and rel=noreferrer noopener", () => {
    const { container } = render(<Markdown>{"[link](https://example.com)"}</Markdown>);
    const a = container.querySelector("a");
    expect(a?.getAttribute("href")).toBe("https://example.com");
    expect(a?.getAttribute("target")).toBe("_blank");
    expect(a?.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("renders a GFM table via remark-gfm", () => {
    const table = "| A | B |\n| - | - |\n| 1 | 2 |";
    const { container } = render(<Markdown>{table}</Markdown>);
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelectorAll("th").length).toBe(2);
    expect(container.querySelectorAll("td").length).toBe(2);
  });

  it("renders headings at each supported level", () => {
    const { container } = render(
      <Markdown>{"# H1\n\n## H2\n\n### H3\n\n#### H4"}</Markdown>,
    );
    expect(container.querySelector("h1")?.textContent).toBe("H1");
    expect(container.querySelector("h2")?.textContent).toBe("H2");
    expect(container.querySelector("h3")?.textContent).toBe("H3");
    expect(container.querySelector("h4")?.textContent).toBe("H4");
  });

  it("renders a blockquote and a horizontal rule", () => {
    const { container } = render(<Markdown>{"> quoted\n\n---"}</Markdown>);
    expect(container.querySelector("blockquote")?.textContent).toContain("quoted");
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("merges a custom className onto the wrapper", () => {
    const { container } = render(<Markdown className="extra-class">text</Markdown>);
    expect(container.firstElementChild?.className).toContain("extra-class");
  });

  it("renders an empty string without throwing", () => {
    const { container } = render(<Markdown>{""}</Markdown>);
    expect(container.firstElementChild).not.toBeNull();
  });
});
