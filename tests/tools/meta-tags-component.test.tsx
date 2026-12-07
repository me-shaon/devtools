import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MetaTags } from "@/components/tools/MetaTags";

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const output = () => document.getElementById("meta-tags-output");

describe("MetaTags", () => {
  it("shows an empty state on open", () => {
    render(<MetaTags />);
    expect(screen.getByText("Start with a title")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Warnings" })).not.toBeInTheDocument();
    expect(output()).toBeNull();
  });

  it("writes og:title from the title field and counts characters", () => {
    render(<MetaTags />);
    change("Title", "Ship faster");
    expect(output()).toHaveTextContent('<meta property="og:title" content="Ship faster">');
    expect(screen.getByText("11 / 60")).toBeInTheDocument();
  });

  it("never renders an <img> for the image URL", () => {
    const { container } = render(<MetaTags />);
    change("Title", "Ship faster");
    change("Image URL", "https://example.com/og.png");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Image: https://example.com/og.png")).toBeInTheDocument();
    expect(output()).toHaveTextContent('og:image" content="https://example.com/og.png"');
  });

  it("lists warnings", () => {
    render(<MetaTags />);
    change("Title", "x".repeat(70));
    change("Image URL", "/og.png");
    const warnings = screen.getByRole("list", { name: "Warnings" });
    expect(warnings).toHaveTextContent("70 characters");
    expect(warnings).toHaveTextContent("image URL must be absolute");
  });

  it("imports the fields from pasted HTML", () => {
    render(<MetaTags />);
    fireEvent.click(screen.getByRole("button", { name: "Import HTML" }));
    const dialog = screen.getByRole("dialog", { name: "Import HTML" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "HTML" }), {
      target: { value: '<title>From a page</title><meta property="og:image" content="https://e.com/a.png">' },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("From a page");
    expect(screen.getByLabelText<HTMLInputElement>("Image URL").value).toBe("https://e.com/a.png");
  });

  it("shows an alert when the pasted HTML has no tags", () => {
    render(<MetaTags />);
    fireEvent.click(screen.getByRole("button", { name: "Import HTML" }));
    fireEvent.change(screen.getByRole("textbox", { name: "HTML" }), { target: { value: "<p>Hello</p>" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(screen.getByRole("alert")).toHaveTextContent("No title or meta tags found.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
