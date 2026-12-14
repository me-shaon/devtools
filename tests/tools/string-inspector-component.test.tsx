import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StringInspector } from "@/components/tools/StringInspector";

describe("StringInspector", () => {
  it("shows stats and flags hidden characters", async () => {
    render(<StringInspector />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "ab​c\r\nd" } });
    expect(await screen.findByRole("status")).toHaveTextContent("1 hidden or control character found: ZWSP ×1");
    const characters = screen.getByText("Characters", { selector: ".result-row-label" }).nextElementSibling;
    expect(characters).toHaveTextContent("6");
    expect(screen.getByText("LF (Unix)")).toBeInTheDocument();
    expect(screen.getByText("U+200B")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy without flagged characters" })).toBeInTheDocument();
  });

  it("reports clean text in the status bar", async () => {
    render(<StringInspector />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "hello" } });
    expect(await screen.findByText("No hidden characters")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows normalization forms and warns about two spellings", async () => {
    render(<StringInspector />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "caf\u00E9 cafe\u0301" } });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "1 character written in more than one way: \u00E9 (U+00E9 or U+0065 U+0301).",
    );
    const nfd = screen.getByText("NFD", { selector: ".result-row-label" }).nextElementSibling;
    expect(nfd).toHaveTextContent("Differs from input · 11 code points, 11 UTF-16 units, 13 bytes");
    expect(screen.getByRole("button", { name: "Copy NFC" })).toBeInTheDocument();
  });

  it("says when the variant check covers only the start of long text", async () => {
    render(<StringInspector />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: `\u00E9${"a".repeat(200_000)}e\u0301` } });
    expect(
      await screen.findByText("The check for characters written in more than one way covered only the first 200,000 characters."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps the entropy section closed until asked", async () => {
    render(<StringInspector />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "aaaa" } });
    const toggle = await screen.findByRole("button", { name: "Entropy and frequency" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Shannon entropy")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    const entropy = screen.getByText("Shannon entropy", { selector: ".result-row-label" }).nextElementSibling;
    expect(entropy).toHaveTextContent("0.00 bits per byte · Constant");
    const table = screen.getByRole("table", { name: "Character frequency" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
  });

  it("drops digits from the table with Letters only", async () => {
    render(<StringInspector />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "ab12" } });
    fireEvent.click(await screen.findByRole("button", { name: "Entropy and frequency" }));
    const table = screen.getByRole("table", { name: "Character frequency" });
    const symbols = () => within(table).getAllByRole("row").slice(1).map((r) => r.firstElementChild?.textContent);
    expect(symbols()).toEqual(["a", "b", "1", "2"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Letters only" }));
    expect(symbols()).toEqual(["a", "b"]);
    expect(screen.getByRole("button", { name: "Copy frequency table as CSV" })).toBeInTheDocument();
  });

  it("sorts the table by character", async () => {
    render(<StringInspector />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "cbbaaa" } });
    fireEvent.click(await screen.findByRole("button", { name: "Entropy and frequency" }));
    const table = screen.getByRole("table", { name: "Character frequency" });
    const symbols = () => within(table).getAllByRole("row").slice(1).map((r) => r.firstElementChild?.textContent);
    expect(symbols()).toEqual(["a", "b", "c"]);
    fireEvent.click(within(table).getByRole("button", { name: "Character" }));
    expect(symbols()).toEqual(["a", "b", "c"]);
    fireEvent.click(within(table).getByRole("button", { name: "Character" }));
    expect(symbols()).toEqual(["c", "b", "a"]);
  });
});
