import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown.tsx";

describe("Markdown", () => {
  it("renders plain text with no markdown syntax", () => {
    render(<Markdown>Just plain text</Markdown>);
    expect(screen.getByText("Just plain text")).toBeDefined();
  });

  it("renders bold text as a <strong> element", () => {
    const { container } = render(<Markdown>**bold text**</Markdown>);
    const strong = container.querySelector("strong");
    expect(strong).not.toBeNull();
    expect(strong?.textContent).toBe("bold text");
    expect(strong?.className).toContain("font-semibold");
  });

  it("renders italic text as an <em> element", () => {
    const { container } = render(<Markdown>*italic text*</Markdown>);
    const em = container.querySelector("em");
    expect(em).not.toBeNull();
    expect(em?.textContent).toBe("italic text");
    expect(em?.className).toContain("italic");
  });

  it("renders inline code as a non-block <code> element", () => {
    const { container } = render(<Markdown>`inline code`</Markdown>);
    const code = container.querySelector("code");
    expect(code).not.toBeNull();
    expect(code?.textContent).toBe("inline code");
    // inline code should not have the block-specific class
    expect(code?.className).not.toContain("block");
    expect(code?.className).toContain("px-1");
  });

  it("renders a fenced code block as a block <code> element inside <pre>", () => {
    const { container } = render(
      <Markdown>{"```js\nconst x = 1;\n```"}</Markdown>,
    );
    const pre = container.querySelector("pre");
    expect(pre).not.toBeNull();
    const code = container.querySelector("pre code");
    expect(code).not.toBeNull();
    expect(code?.textContent).toContain("const x = 1;");
    expect(code?.className).toContain("block");
    expect(code?.className).toContain("whitespace-pre");
  });

  it("renders a link as an <a> element with href and target blank", () => {
    render(<Markdown>[a link](https://example.com)</Markdown>);
    const link = screen.getByRole("link", { name: "a link" });
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("renders an unordered list with list items", () => {
    const { container } = render(<Markdown>{"- one\n- two"}</Markdown>);
    const ul = container.querySelector("ul");
    expect(ul).not.toBeNull();
    const items = container.querySelectorAll("li");
    expect(items.length).toBe(2);
    expect(items[0].textContent).toBe("one");
    expect(items[1].textContent).toBe("two");
  });

  it("renders an ordered list as <ol>", () => {
    const { container } = render(<Markdown>{"1. first\n2. second"}</Markdown>);
    const ol = container.querySelector("ol");
    expect(ol).not.toBeNull();
    const items = container.querySelectorAll("li");
    expect(items.length).toBe(2);
    expect(items[0].textContent).toBe("first");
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

  it("renders a blockquote", () => {
    const { container } = render(<Markdown>{"> quoted text"}</Markdown>);
    const bq = container.querySelector("blockquote");
    expect(bq).not.toBeNull();
    expect(bq?.textContent?.trim()).toBe("quoted text");
  });

  it("renders a horizontal rule", () => {
    const { container } = render(<Markdown>{"---"}</Markdown>);
    const hr = container.querySelector("hr");
    expect(hr).not.toBeNull();
  });

  it("renders a GFM table with th and td cells", () => {
    const { container } = render(
      <Markdown>
        {"| A | B |\n| --- | --- |\n| 1 | 2 |"}
      </Markdown>,
    );
    const table = container.querySelector("table");
    expect(table).not.toBeNull();
    const th = container.querySelectorAll("th");
    expect(th.length).toBe(2);
    expect(th[0].textContent).toBe("A");
    const td = container.querySelectorAll("td");
    expect(td.length).toBe(2);
    expect(td[0].textContent).toBe("1");
  });

  it("applies the passed className to the wrapping div", () => {
    const { container } = render(
      <Markdown className="custom-class">text</Markdown>,
    );
    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain("custom-class");
    expect(wrapper?.className).toContain("text-text-secondary");
  });

  it("renders a paragraph wrapped in a <p> element", () => {
    const { container } = render(<Markdown>A simple paragraph.</Markdown>);
    const p = container.querySelector("p");
    expect(p).not.toBeNull();
    expect(p?.textContent).toBe("A simple paragraph.");
  });
});
