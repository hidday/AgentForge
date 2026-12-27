import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders headings with the expected tag and styling", () => {
    render(<Markdown>{"# Heading One\n\n## Heading Two"}</Markdown>);

    const h1 = screen.getByRole("heading", { level: 1, name: "Heading One" });
    expect(h1.tagName).toBe("H1");
    expect(h1.className).toContain("font-semibold");

    const h2 = screen.getByRole("heading", { level: 2, name: "Heading Two" });
    expect(h2.tagName).toBe("H2");
  });

  it("renders h3 and h4 headings with the expected tag", () => {
    render(<Markdown>{"### Heading Three\n\n#### Heading Four"}</Markdown>);

    const h3 = screen.getByRole("heading", { level: 3, name: "Heading Three" });
    expect(h3.tagName).toBe("H3");

    const h4 = screen.getByRole("heading", { level: 4, name: "Heading Four" });
    expect(h4.tagName).toBe("H4");
  });

  it("renders a horizontal rule", () => {
    const { container } = render(<Markdown>{"above\n\n---\n\nbelow"}</Markdown>);
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("renders an unordered list with its items", () => {
    render(<Markdown>{"- one\n- two\n- three"}</Markdown>);

    const list = screen.getByRole("list");
    expect(list.tagName).toBe("UL");
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toBe("one");
  });

  it("renders an ordered list as an <ol>", () => {
    render(<Markdown>{"1. first\n2. second"}</Markdown>);

    const list = screen.getByRole("list");
    expect(list.tagName).toBe("OL");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("renders a fenced code block with block styling", () => {
    const { container } = render(<Markdown>{"```js\nconst x = 1;\n```"}</Markdown>);

    const code = container.querySelector("pre code");
    expect(code).not.toBeNull();
    expect(code?.className).toContain("block");
    expect(code?.textContent).toContain("const x = 1;");
  });

  it("renders inline code without block styling", () => {
    render(<Markdown>{"Use `foo()` to call it"}</Markdown>);

    const code = screen.getByText("foo()");
    expect(code.tagName).toBe("CODE");
    expect(code.className).not.toContain("block");
  });

  it("renders a link with target=_blank and rel=noreferrer noopener", () => {
    render(<Markdown>{"[click me](https://example.com)"}</Markdown>);

    const link = screen.getByRole("link", { name: "click me" });
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("renders bold and italic text", () => {
    render(<Markdown>{"**bold** and *italic*"}</Markdown>);

    const bold = screen.getByText("bold");
    expect(bold.tagName).toBe("STRONG");
    const italic = screen.getByText("italic");
    expect(italic.tagName).toBe("EM");
  });

  it("renders a blockquote", () => {
    render(<Markdown>{"> quoted text"}</Markdown>);

    const quote = screen.getByText("quoted text");
    expect(quote.closest("blockquote")).not.toBeNull();
  });

  it("renders a GFM table with headers and cells", () => {
    render(<Markdown>{"| A | B |\n| --- | --- |\n| 1 | 2 |"}</Markdown>);

    expect(screen.getByRole("table")).toBeDefined();
    const headerCell = screen.getByText("A");
    expect(headerCell.tagName).toBe("TH");
    const dataCell = screen.getByText("1");
    expect(dataCell.tagName).toBe("TD");
  });

  it("does not render raw HTML/script tags as live elements (sanitized by default)", () => {
    const { container } = render(
      <Markdown>{'before <script>window.__xss = true;</script> after'}</Markdown>,
    );

    expect(container.querySelector("script")).toBeNull();
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();
  });

  it("merges a custom className onto the wrapper", () => {
    const { container } = render(<Markdown className="custom-md">hello</Markdown>);
    expect(container.firstChild).not.toBeNull();
    expect((container.firstChild as HTMLElement).className).toContain("custom-md");
  });
});
