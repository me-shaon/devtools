import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AsciiArt } from "@/components/tools/AsciiArt";

const type = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value } });
const art = () => screen.findByLabelText("Art", { selector: "pre" });

describe("AsciiArt", () => {
  it("shows an empty state on open", () => {
    render(<AsciiArt />);
    expect(screen.getByText("No text yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy art" })).not.toBeInTheDocument();
  });

  it("renders typed text as multi-line art", async () => {
    render(<AsciiArt />);
    type("Hi");
    const pre = await art();
    expect(pre.textContent).toContain("_");
    expect(pre.textContent?.split("\n").length).toBeGreaterThan(3);
    expect(screen.getByRole("button", { name: "Copy art" })).toBeInTheDocument();
  });

  it("wraps every line in a hash comment", async () => {
    render(<AsciiArt />);
    type("Hi");
    await art();
    fireEvent.change(screen.getByRole("combobox", { name: "Comment style" }), { target: { value: "hash" } });
    await waitFor(async () => {
      const lines = (await art()).textContent?.split("\n") ?? [];
      expect(lines.every((line) => line.startsWith("# "))).toBe(true);
    });
  });

  it("warns about characters that are not ASCII", async () => {
    render(<AsciiArt />);
    type("Café");
    expect(await screen.findByRole("status")).toHaveTextContent("1 character is not ASCII. It shows as ?.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lists every font and switches to the one picked", async () => {
    render(<AsciiArt />);
    type("Hi");
    await art();
    fireEvent.click(screen.getByRole("button", { name: "Show all fonts" }));
    const list = await screen.findByRole("list", { name: "All fonts" });
    await waitFor(() => expect(within(list).getByLabelText("Doom art").textContent).toContain("_"));
    fireEvent.click(within(list).getByRole("button", { name: "Use Slant" }));
    expect(screen.getByRole("combobox", { name: "Font" })).toHaveValue("Slant");
    expect(screen.queryByRole("list", { name: "All fonts" })).not.toBeInTheDocument();
    await waitFor(async () => expect((await art()).textContent).toContain("/"));
  });
});
