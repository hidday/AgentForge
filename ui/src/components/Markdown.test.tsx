import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders paragraph text", () => {
    render(<Markdown>Hello world</Markdown>);
    expect(screen.getByText("Hello world")).toBeDefined();
  });

  it("applies the custom className to the wrapping div", () => {
    const { container } = render(
      <Markdown className="my-extra-class">text</Markdown>,
    );
    expect(container.firstChild).not.toBeNull();
    expect((container.firstChild as HTMLElement).className).toContain("my-extra-class");
  });

  it("renders bold and italic text with custom styling classes", () => {
    render(<Markdown>**bold** and *italic*</Markdown>);
    const strong = screen.getByText("bold");
    expect(strong.tagName).toBe("STRONG");
    expect(strong.className).toContain("font-semibold");

    const em = screen.getByText("italic");
    expect(em.tagName).toBe("EM");
    expect(em.className).toContain("italic");
  });

  it("renders an unordered list with custom list classes", () => {
    render(<Markdown>{"- one\n- two"}</Markdown>);
    const ul = screen.getByText("one").closest("ul");
    expect(ul).not.toBeNull();
    expect(ul!.className).toContain("list-disc");
    expect(screen.getByText("two")).toBeDefined();
  });

  it("renders an ordered list with custom list classes", () => {
    render(<Markdown>{"1. first\n2. second"}</Markdown>);
    const ol = screen.getByText("first").closest("ol");
    expect(ol).not.toBeNull();
    expect(ol!.className).toContain("list-decimal");
  });

  it("renders a fenced code block with the block-code styling", () => {
    render(<Markdown>{"```js\nconst x = 1;\n```"}</Markdown>);
    const code = screen.getByText("const x = 1;");
    expect(code.tagName).toBe("CODE");
    expect(code.className).toContain("block");
  });

  it("renders inline code with the inline-code styling", () => {
    render(<Markdown>{"Use `foo()` here"}</Markdown>);
    const code = screen.getByText("foo()");
    expect(code.tagName).toBe("CODE");
    expect(code.className).not.toContain("block");
  });

  it("renders a link that opens in a new tab", () => {
    render(<Markdown>{"[click me](https://example.com)"}</Markdown>);
    const link = screen.getByRole("link", { name: "click me" });
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("renders headings h1-h4 with distinct sizing classes", () => {
    render(<Markdown>{"# H1\n\n## H2\n\n### H3\n\n#### H4"}</Markdown>);
    const h1 = screen.getByText("H1");
    const h3 = screen.getByText("H3");
    expect(h1.tagName).toBe("H1");
    expect(h1.className).toContain("text-sm");
    expect(h3.tagName).toBe("H3");
    expect(h3.className).toContain("text-xs");
  });

  it("renders a blockquote with the quote styling", () => {
    render(<Markdown>{"> quoted text"}</Markdown>);
    const quote = screen.getByText("quoted text").closest("blockquote");
    expect(quote).not.toBeNull();
    expect(quote!.className).toContain("border-l-2");
  });

  it("renders a horizontal rule", () => {
    const { container } = render(<Markdown>{"above\n\n---\n\nbelow"}</Markdown>);
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("renders a GFM table with custom th/td styling", () => {
    const table = "| A | B |\n| --- | --- |\n| 1 | 2 |";
    render(<Markdown>{table}</Markdown>);
    const th = screen.getByText("A");
    expect(th.tagName).toBe("TH");
    expect(th.className).toContain("border");

    const td = screen.getByText("1");
    expect(td.tagName).toBe("TD");
    expect(td.className).toContain("align-top");
  });
});
