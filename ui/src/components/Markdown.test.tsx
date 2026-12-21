import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders plain paragraph text", () => {
    render(<Markdown>{"Hello world"}</Markdown>);
    expect(screen.getByText("Hello world")).toBeDefined();
  });

  it("renders bold text with the strong element styling", () => {
    render(<Markdown>{"**bold text**"}</Markdown>);
    const strong = screen.getByText("bold text");
    expect(strong.tagName).toBe("STRONG");
  });

  it("renders italic text with the em element", () => {
    render(<Markdown>{"*italic text*"}</Markdown>);
    expect(screen.getByText("italic text").tagName).toBe("EM");
  });

  it("renders an unordered list", () => {
    render(<Markdown>{"- one\n- two"}</Markdown>);
    expect(screen.getByText("one").tagName).toBe("LI");
    expect(screen.getByText("two").tagName).toBe("LI");
  });

  it("renders a fenced code block distinctly from inline code", () => {
    render(<Markdown>{"```js\nconst x = 1;\n```"}</Markdown>);
    const code = screen.getByText("const x = 1;");
    expect(code.className).toContain("block");
  });

  it("renders inline code without the block styling", () => {
    render(<Markdown>{"Use `npm test` to run tests"}</Markdown>);
    const code = screen.getByText("npm test");
    expect(code.tagName).toBe("CODE");
    expect(code.className).not.toContain("block");
  });

  it("renders a link with target=_blank and rel attributes", () => {
    render(<Markdown>{"[docs](https://example.com)"}</Markdown>);
    const link = screen.getByText("docs") as HTMLAnchorElement;
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("renders a table via the GFM plugin", () => {
    const table = "| A | B |\n| --- | --- |\n| 1 | 2 |";
    render(<Markdown>{table}</Markdown>);
    expect(screen.getByText("A").tagName).toBe("TH");
    expect(screen.getByText("1").tagName).toBe("TD");
  });

  it("applies the custom className to the wrapper div", () => {
    const { container } = render(<Markdown className="extra">{"text"}</Markdown>);
    expect(container.firstElementChild!.className).toContain("extra");
  });

  it("renders a blockquote", () => {
    render(<Markdown>{"> quoted text"}</Markdown>);
    expect(screen.getByText("quoted text").closest("blockquote")).not.toBeNull();
  });

  it("renders an ordered list", () => {
    render(<Markdown>{"1. first\n2. second"}</Markdown>);
    const list = screen.getByText("first").closest("ol");
    expect(list).not.toBeNull();
    expect(screen.getByText("second").tagName).toBe("LI");
  });

  it("renders h1, h2, h3, and h4 headings", () => {
    render(
      <Markdown>
        {"# One\n\n## Two\n\n### Three\n\n#### Four"}
      </Markdown>,
    );
    expect(screen.getByText("One").tagName).toBe("H1");
    expect(screen.getByText("Two").tagName).toBe("H2");
    expect(screen.getByText("Three").tagName).toBe("H3");
    expect(screen.getByText("Four").tagName).toBe("H4");
  });

  it("renders a horizontal rule", () => {
    const { container } = render(<Markdown>{"above\n\n---\n\nbelow"}</Markdown>);
    expect(container.querySelector("hr")).not.toBeNull();
  });
});
