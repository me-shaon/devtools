import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Recipe } from "@/components/tools/Recipe";

// gzip of {"a":1} with mtime 0, from Python: base64.b64encode(gzip.compress(b'{"a":1}', mtime=0))
const GZIP_JSON = "H4sIAAAAAAAC/6tWSlSyMqwFAK+sG1YHAAAA";

const operations = () => screen.getByRole("searchbox", { name: "Search operations" }).closest(".recipe-ops") as HTMLElement;
const add = (name: string) => fireEvent.click(within(operations()).getByRole("button", { name }));
const typeInput = (value: string) => fireEvent.change(screen.getByLabelText("Input"), { target: { value } });
const output = () => screen.getByLabelText("Output") as HTMLTextAreaElement;
const steps = () => within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem");

describe("Recipe", () => {
  beforeEach(() => localStorage.clear());

  it("shows examples on open and no alert", () => {
    render(<Recipe />);
    expect(screen.getByText("No steps yet")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Examples" })).getAllByRole("button")).toHaveLength(3);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("runs, chains and skips steps", async () => {
    render(<Recipe />);
    add("From Base64");
    typeInput("aGVsbG8=");
    await waitFor(() => expect(output().value).toBe("hello"));
    add("To Hex");
    await waitFor(() => expect(output().value).toBe("68656c6c6f"));
    fireEvent.click(screen.getByRole("switch", { name: "Run step 2" }));
    await waitFor(() => expect(output().value).toBe("hello"));
    expect(screen.getByText("1 of 2 steps", { exact: false })).toBeInTheDocument();
  });

  it("loads an example with its input", async () => {
    render(<Recipe />);
    fireEvent.click(screen.getByRole("button", { name: /Unpack gzip JSON/ }));
    expect(steps()).toHaveLength(3);
    await waitFor(() => expect(output().value).toContain('"tool": "recipe"'));
  });

  it("shows the failing step inline and one alert", async () => {
    render(<Recipe />);
    add("From Base64");
    add("Gunzip");
    add("To Hex");
    typeInput("aGVsbG8=");
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Step 2, Gunzip");
    expect(steps()[1]).toHaveAccessibleName("Step 2: Gunzip, failed");
    expect(steps()[1]).toHaveTextContent("not valid GZIP");
    expect(screen.queryByLabelText("Output")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear steps" }));
    expect(screen.getByText("No steps yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("previews one step's output on click", async () => {
    render(<Recipe />);
    add("From Base64");
    add("To Hex");
    typeInput("aGVsbG8=");
    await waitFor(() => expect(output().value).toBe("68656c6c6f"));
    fireEvent.click(steps()[0]);
    expect(screen.getByText("Step 1 output")).toBeInTheDocument();
    expect(output().value).toBe("hello");
    fireEvent.click(screen.getByRole("button", { name: "Show last" }));
    expect(output().value).toBe("68656c6c6f");
  });

  it("moves a step with Alt+Down and keeps focus on it", () => {
    render(<Recipe />);
    add("From Base64");
    add("To Hex");
    const first = steps()[0];
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown", altKey: true });
    expect(steps().map((s) => s.getAttribute("aria-label"))).toEqual(["Step 1: To Hex", "Step 2: From Base64"]);
    expect(document.activeElement).toBe(steps()[1]);
    fireEvent.keyDown(steps()[1], { key: "ArrowUp", altKey: true });
    expect(document.activeElement).toBe(steps()[0]);
    expect(steps()[0]).toHaveAccessibleName("Step 1: From Base64");
  });

  it("applies a Magic suggestion", async () => {
    render(<Recipe />);
    typeInput(GZIP_JSON);
    fireEvent.click(screen.getByRole("button", { name: "Magic" }));
    const popover = screen.getByRole("dialog", { name: "Magic suggestions" });
    const suggestion = await within(popover).findByRole("button", { name: /^From Base64 → Gunzip/ });
    fireEvent.click(suggestion);
    expect(steps().map((s) => s.getAttribute("aria-label"))).toEqual(["Step 1: From Base64", "Step 2: Gunzip"]);
    await waitFor(() => expect(output().value).toBe('{"a":1}'));
  });

  it("puts a Magic chain before a step that fails and keeps the other steps", async () => {
    render(<Recipe />);
    typeInput(GZIP_JSON);
    add("JSON format");
    fireEvent.click(screen.getByRole("button", { name: "Magic" }));
    const popover = screen.getByRole("dialog", { name: "Magic suggestions" });
    const suggestion = await within(popover).findByRole("button", { name: /^From Base64 → Gunzip/ });
    expect(popover).toHaveTextContent("Step 1 fails. A chain goes in before it.");
    fireEvent.click(suggestion);
    expect(steps().map((s) => s.getAttribute("aria-label"))).toEqual(["Step 1: From Base64", "Step 2: Gunzip", "Step 3: JSON format"]);
    await waitFor(() => expect(output().value).toBe('{\n  "a": 1\n}'));
  });

  it("starts Magic from the output of a step that was added a moment ago", async () => {
    render(<Recipe />);
    typeInput(GZIP_JSON);
    add("From Base64");
    // No wait here: the live run has not seen the new step yet.
    fireEvent.click(screen.getByRole("button", { name: "Magic" }));
    const popover = screen.getByRole("dialog", { name: "Magic suggestions" });
    fireEvent.click(await within(popover).findByRole("button", { name: /^Gunzip/ }));
    expect(steps().map((s) => s.getAttribute("aria-label"))).toEqual(["Step 1: From Base64", "Step 2: Gunzip"]);
    await waitFor(() => expect(output().value).toBe('{"a":1}'));
  });

  it("says when the input is plain text already", async () => {
    render(<Recipe />);
    typeInput("The quick brown fox jumps over the lazy dog.");
    fireEvent.click(screen.getByRole("button", { name: "Magic" }));
    expect(await screen.findByText("Looks like plain text already.")).toBeInTheDocument();
  });

  it("saves, clears and loads a recipe without its key", async () => {
    render(<Recipe />);
    add("XOR");
    fireEvent.change(screen.getByRole("textbox", { name: "Key, step 1" }), { target: { value: "2a" } });
    add("To Hex");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Recipe name" }), { target: { value: "Xor hex" } });
    fireEvent.submit(screen.getByRole("textbox", { name: "Recipe name" }).closest("form")!);
    expect(localStorage.getItem("devtools-recipe-saved")).not.toContain("2a");
    fireEvent.click(screen.getByRole("button", { name: "Clear steps" }));
    expect(screen.getByText("No steps yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load" }));
    fireEvent.click(screen.getByRole("button", { name: "Xor hex" }));
    expect(steps().map((s) => s.getAttribute("aria-label"))).toEqual(["Step 1: XOR", "Step 2: To Hex"]);
    expect(screen.getByRole("textbox", { name: "Key, step 1" })).toHaveValue("");
    expect(localStorage.getItem("devtools-recipe-current")).not.toContain("2a");
  });

  it("pastes a recipe from the clipboard", async () => {
    const readText = vi.fn().mockResolvedValue('[{"op":"rot13"}]');
    Object.assign(navigator, { clipboard: { readText, writeText: vi.fn() } });
    render(<Recipe />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Paste recipe" })));
    expect(steps()).toHaveLength(1);
    expect(steps()[0]).toHaveAccessibleName("Step 1: ROT13");
  });
});
