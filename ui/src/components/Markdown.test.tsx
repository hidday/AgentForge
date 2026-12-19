import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders a heading with the custom heading styling", () => {
    const { container } = render(<Markdown># Hello heading</Markdown>);
    const h1 = container.querySelector("h1");
    expect(h1).not.toBeNull();
    expect(h1?.textContent).toBe("Hello heading");
    expect(h1?.className).toContain("font-semibold");
  });

  it("renders h2, h3 and h4 headings with their custom styling", () => {
    const { container } = render(
      <Markdown>{"## Second\n\n### Third\n\n#### Fourth"}</Markdown>,
    );
    const h2 = container.querySelector("h2");
    const h3 = container.querySelector("h3");
    const h4 = container.querySelector("h4");
    expect(h2?.textContent).toBe("Second");
    expect(h2?.className).toContain("font-semibold");
    expect(h3?.textContent).toBe("Third");
    expect(h3?.className).toContain("font-semibold");
    expect(h4?.textContent).toBe("Fourth");
    expect(h4?.className).toContain("font-semibold");
  });

  it("renders an unordered list with list items", () => {
    render(<Markdown>{"- one\n- two\n- three"}</Markdown>);
    expect(screen.getByText("one")).toBeDefined();
    expect(screen.getByText("two")).toBeDefined();
    expect(screen.getByText("three")).toBeDefined();
    const list = screen.getByText("one").closest("ul");
    expect(list).not.toBeNull();
    expect(list?.className).toContain("list-disc");
  });

  it("renders an ordered list", () => {
    const { container } = render(<Markdown>{"1. first\n2. second"}</Markdown>);
    const ol = container.querySelector("ol");
    expect(ol).not.toBeNull();
    expect(ol?.className).toContain("list-decimal");
    expect(screen.getByText("first")).toBeDefined();
    expect(screen.getByText("second")).toBeDefined();
  });

  it("renders a fenced code block with block styling", () => {
    const { container } = render(
      <Markdown>{"```js\nconst x = 1;\n```"}</Markdown>,
    );
    const code = container.querySelector("code");
    expect(code).not.toBeNull();
    expect(code?.className).toContain("block");
    expect(code?.textContent).toContain("const x = 1;");
  });

  it("renders inline code with inline styling (not block)", () => {
    const { container } = render(<Markdown>{"Use `npm install` here"}</Markdown>);
    const code = container.querySelector("code");
    expect(code).not.toBeNull();
    expect(code?.className).not.toContain("block");
    expect(code?.textContent).toBe("npm install");
  });

  it("renders a link with target=_blank and rel attributes", () => {
    render(<Markdown>{"[Anthropic](https://anthropic.com)"}</Markdown>);
    const link = screen.getByRole("link", { name: "Anthropic" });
    expect(link.getAttribute("href")).toBe("https://anthropic.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("renders bold and italic text", () => {
    const { container } = render(<Markdown>{"**bold** and *italic*"}</Markdown>);
    const strong = container.querySelector("strong");
    const em = container.querySelector("em");
    expect(strong?.textContent).toBe("bold");
    expect(strong?.className).toContain("font-semibold");
    expect(em?.textContent).toBe("italic");
    expect(em?.className).toContain("italic");
  });

  it("renders a blockquote", () => {
    const { container } = render(<Markdown>{"> quoted text"}</Markdown>);
    const bq = container.querySelector("blockquote");
    expect(bq).not.toBeNull();
    expect(bq?.textContent?.trim()).toBe("quoted text");
  });

  it("renders a horizontal rule", () => {
    const { container } = render(<Markdown>{"above\n\n---\n\nbelow"}</Markdown>);
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("renders a GFM table via remark-gfm", () => {
    const { container } = render(
      <Markdown>{"| A | B |\n| --- | --- |\n| 1 | 2 |"}</Markdown>,
    );
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelector("th")?.textContent).toBe("A");
    expect(container.querySelector("td")?.textContent).toBe("1");
  });

  it("applies the passed className to the wrapper div", () => {
    const { container } = render(
      <Markdown className="custom-wrapper">plain text</Markdown>,
    );
    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain("custom-wrapper");
    expect(wrapper?.className).toContain("text-text-secondary");
  });

  it("renders nothing visible for an empty string input", () => {
    const { container } = render(<Markdown>{""}</Markdown>);
    const wrapper = container.firstElementChild;
    expect(wrapper?.textContent).toBe("");
  });

  it("renders unsupported/plain syntax as plain paragraph text without throwing", () => {
    render(<Markdown>{"Just plain text with no markdown syntax"}</Markdown>);
    expect(
      screen.getByText("Just plain text with no markdown syntax"),
    ).toBeDefined();
  });
});
