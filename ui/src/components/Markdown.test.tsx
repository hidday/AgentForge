import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders bold text through the strong override with its styling class", () => {
    const { container } = render(<Markdown>{"**Bold text**"}</Markdown>);
    const strong = container.querySelector("strong");
    expect(strong?.textContent).toBe("Bold text");
    expect(strong?.className).toContain("font-semibold");
  });

  it("renders italic text through the em override", () => {
    const { container } = render(<Markdown>{"*italic text*"}</Markdown>);
    const em = container.querySelector("em");
    expect(em?.textContent).toBe("italic text");
    expect(em?.className).toContain("italic");
  });

  it("renders an unordered list with the disc-marker styling", () => {
    const { container } = render(<Markdown>{"- one\n- two"}</Markdown>);
    const ul = container.querySelector("ul");
    expect(ul?.className).toContain("list-disc");
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(screen.getByText("one")).toBeDefined();
    expect(screen.getByText("two")).toBeDefined();
  });

  it("renders an ordered list with the decimal-marker styling", () => {
    const { container } = render(<Markdown>{"1. first\n2. second"}</Markdown>);
    const ol = container.querySelector("ol");
    expect(ol?.className).toContain("list-decimal");
  });

  it("renders inline code without the block styling", () => {
    const { container } = render(<Markdown>{"use `inline()` here"}</Markdown>);
    const code = container.querySelector("code");
    expect(code?.textContent).toBe("inline()");
    expect(code?.className).not.toContain("block");
  });

  it("renders a fenced code block with the block styling", () => {
    const { container } = render(<Markdown>{"```js\nconst x = 1;\n```"}</Markdown>);
    const code = container.querySelector("code");
    expect(code?.className).toContain("block");
    expect(code?.textContent).toContain("const x = 1;");
    const pre = container.querySelector("pre");
    expect(pre).not.toBeNull();
  });

  it("renders links that open in a new tab with safe rel attributes", () => {
    render(<Markdown>{"[Example](https://example.com)"}</Markdown>);
    const link = screen.getByText("Example") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("renders headings at the expected levels", () => {
    const { container } = render(
      <Markdown>{"# H1\n\n## H2\n\n### H3\n\n#### H4"}</Markdown>,
    );
    expect(container.querySelector("h1")?.textContent).toBe("H1");
    expect(container.querySelector("h2")?.textContent).toBe("H2");
    expect(container.querySelector("h3")?.textContent).toBe("H3");
    expect(container.querySelector("h4")?.textContent).toBe("H4");
  });

  it("renders a blockquote with the muted styling", () => {
    const { container } = render(<Markdown>{"> quoted text"}</Markdown>);
    const bq = container.querySelector("blockquote");
    expect(bq?.textContent?.trim()).toBe("quoted text");
    expect(bq?.className).toContain("border-l-2");
  });

  it("renders a thematic break as an hr", () => {
    const { container } = render(<Markdown>{"para\n\n---\n\nafter"}</Markdown>);
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("renders a GFM table with th/td overrides", () => {
    const { container } = render(
      <Markdown>{"| A | B |\n| --- | --- |\n| 1 | 2 |"}</Markdown>,
    );
    expect(container.querySelectorAll("th")).toHaveLength(2);
    expect(container.querySelectorAll("td")).toHaveLength(2);
    expect(screen.getByText("A")).toBeDefined();
    expect(screen.getByText("1")).toBeDefined();
  });

  it("renders nothing visible for an empty string without throwing", () => {
    expect(() => render(<Markdown>{""}</Markdown>)).not.toThrow();
  });

  it("merges a custom className onto the wrapper div", () => {
    const { container } = render(<Markdown className="extra-class">{"text"}</Markdown>);
    expect(container.firstElementChild?.className).toContain("extra-class");
  });
});
