import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders plain text", () => {
    render(<Markdown>Just plain text.</Markdown>);
    expect(screen.getByText("Just plain text.")).toBeDefined();
  });

  it("renders an empty string without throwing and produces no visible text", () => {
    const { container } = render(<Markdown>{""}</Markdown>);
    expect(container.textContent).toBe("");
  });

  it("renders a heading with the custom heading styling", () => {
    render(<Markdown># Heading One</Markdown>);
    const heading = screen.getByRole("heading", { level: 1, name: "Heading One" });
    expect(heading.className).toContain("font-semibold");
  });

  it("renders h2, h3 and h4 headings with their custom styling", () => {
    render(<Markdown>{"## H2\n\n### H3\n\n#### H4"}</Markdown>);

    const h2 = screen.getByRole("heading", { level: 2, name: "H2" });
    const h3 = screen.getByRole("heading", { level: 3, name: "H3" });
    const h4 = screen.getByRole("heading", { level: 4, name: "H4" });
    expect(h2.className).toContain("font-semibold");
    expect(h3.className).toContain("font-semibold");
    expect(h4.className).toContain("font-semibold");
  });

  it("renders a horizontal rule", () => {
    const { container } = render(<Markdown>{"above\n\n---\n\nbelow"}</Markdown>);
    const hr = container.querySelector("hr");
    expect(hr).not.toBeNull();
    expect(hr?.className).toContain("border-border-subtle");
  });

  it("renders an unordered list with its items", () => {
    render(<Markdown>{"- First item\n- Second item"}</Markdown>);
    const list = screen.getByRole("list");
    expect(list.tagName).toBe("UL");
    expect(screen.getByText("First item")).toBeDefined();
    expect(screen.getByText("Second item")).toBeDefined();
  });

  it("renders an ordered list as an ol element", () => {
    render(<Markdown>{"1. First\n2. Second"}</Markdown>);
    const list = screen.getByRole("list");
    expect(list.tagName).toBe("OL");
  });

  it("renders bold text with strong and the emphasis font class", () => {
    render(<Markdown>**bold text**</Markdown>);
    const strong = screen.getByText("bold text");
    expect(strong.tagName).toBe("STRONG");
    expect(strong.className).toContain("font-semibold");
  });

  it("renders italic text with em", () => {
    render(<Markdown>*italic text*</Markdown>);
    const em = screen.getByText("italic text");
    expect(em.tagName).toBe("EM");
  });

  it("renders inline code with the inline code styling (no block styling)", () => {
    render(<Markdown>{"Use `inline()` here"}</Markdown>);
    const code = screen.getByText("inline()");
    expect(code.tagName).toBe("CODE");
    expect(code.className).not.toContain("block");
  });

  it("renders a fenced code block with the block code styling", () => {
    render(<Markdown>{"```js\nconsole.log('hi')\n```"}</Markdown>);
    const code = screen.getByText("console.log('hi')");
    expect(code.tagName).toBe("CODE");
    expect(code.className).toContain("block");
  });

  it("renders a link that opens in a new tab", () => {
    render(<Markdown>{"[Anthropic](https://anthropic.com)"}</Markdown>);
    const link = screen.getByRole("link", { name: "Anthropic" });
    expect(link.getAttribute("href")).toBe("https://anthropic.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("renders a GFM table via remark-gfm", () => {
    render(
      <Markdown>{"| A | B |\n| --- | --- |\n| 1 | 2 |"}</Markdown>,
    );
    expect(screen.getByRole("table")).toBeDefined();
    expect(screen.getByText("A")).toBeDefined();
    expect(screen.getByText("1")).toBeDefined();
  });

  it("renders a blockquote", () => {
    render(<Markdown>{"> quoted text"}</Markdown>);
    expect(screen.getByText("quoted text").closest("blockquote")).not.toBeNull();
  });

  it("applies an additional className to the wrapper", () => {
    const { container } = render(
      <Markdown className="extra-class">hello</Markdown>,
    );
    expect(container.firstChild).not.toBeNull();
    expect((container.firstChild as HTMLElement).className).toContain("extra-class");
  });
});
