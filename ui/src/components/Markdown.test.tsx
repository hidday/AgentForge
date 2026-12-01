import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders paragraphs", () => {
    render(<Markdown>{"Hello world"}</Markdown>);
    expect(screen.getByText("Hello world").tagName).toBe("P");
  });

  it("renders bold and italic text", () => {
    const { container } = render(<Markdown>{"**bold** and *italic*"}</Markdown>);
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector("em")?.textContent).toBe("italic");
  });

  it("renders unordered and ordered lists", () => {
    const { container } = render(
      <Markdown>{"- one\n- two"}</Markdown>,
    );
    const ul = container.querySelector("ul");
    expect(ul).not.toBeNull();
    expect(container.querySelectorAll("li").length).toBe(2);
  });

  it("renders an ordered list with the decimal list class", () => {
    const { container } = render(<Markdown>{"1. first\n2. second"}</Markdown>);
    const ol = container.querySelector("ol");
    expect(ol?.className).toContain("list-decimal");
  });

  it("renders inline code without the block styling", () => {
    const { container } = render(<Markdown>{"Use `inline()` code"}</Markdown>);
    const code = container.querySelector("code");
    expect(code?.className).not.toContain("block");
  });

  it("renders a fenced code block with the block styling", () => {
    const { container } = render(
      <Markdown>{"```js\nconst a = 1;\n```"}</Markdown>,
    );
    const code = container.querySelector("code");
    expect(code?.className).toContain("block");
    expect(code?.textContent).toContain("const a = 1;");
  });

  it("renders links with target=_blank and rel attributes", () => {
    render(<Markdown>{"[click here](https://example.com)"}</Markdown>);
    const link = screen.getByText("click here") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  });

  it("renders headings h1 through h4", () => {
    const { container } = render(
      <Markdown>{"# H1\n\n## H2\n\n### H3\n\n#### H4"}</Markdown>,
    );
    expect(container.querySelector("h1")?.textContent).toBe("H1");
    expect(container.querySelector("h2")?.textContent).toBe("H2");
    expect(container.querySelector("h3")?.textContent).toBe("H3");
    expect(container.querySelector("h4")?.textContent).toBe("H4");
  });

  it("renders blockquotes and horizontal rules", () => {
    const { container } = render(
      <Markdown>{"> a quote\n\n---\n\nafter"}</Markdown>,
    );
    expect(container.querySelector("blockquote")?.textContent).toContain("a quote");
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("renders GFM tables via remark-gfm", () => {
    const { container } = render(
      <Markdown>{"| A | B |\n| --- | --- |\n| 1 | 2 |"}</Markdown>,
    );
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelectorAll("th").length).toBe(2);
    expect(container.querySelectorAll("td").length).toBe(2);
  });

  it("applies the passed className to the wrapper", () => {
    const { container } = render(
      <Markdown className="custom-class">{"text"}</Markdown>,
    );
    expect(container.firstChild).not.toBeNull();
    expect((container.firstChild as HTMLElement).className).toContain("custom-class");
  });
});
