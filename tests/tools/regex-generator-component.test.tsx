import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RegexGenerator } from "@/components/tools/RegexGenerator";
import { ALL_TOOLS } from "@/app/toolRegistry";
import { searchTools } from "@/utils/tool-search";

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("RegexGenerator", () => {
  it("matches live and lists each match with its groups", async () => {
    render(<RegexGenerator />);
    type("Pattern", "(?<key>\\w+)=(\\d+)?");
    type("Test text", "a=1 b=");

    const list = await screen.findByRole("list", { name: "Matches" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText("a=1")).toBeInTheDocument();
    expect(within(items[0]).getByText("1 key")).toBeInTheDocument();
    expect(within(items[0]).getByText("0–3")).toBeInTheDocument();
    expect(within(items[1]).getByText("not matched")).toBeInTheDocument();
    expect(screen.getByText("Matches (2)")).toBeInTheDocument();
  });

  it("highlights matches in the test text", async () => {
    render(<RegexGenerator />);
    type("Pattern", "o");
    type("Test text", "foo");

    const highlights = screen.getByTestId("regex-highlights");
    await within(highlights).findAllByText("o", { selector: "mark" });
    expect(highlights.querySelectorAll("mark")).toHaveLength(2);
  });

  it("shows an inline error for an invalid pattern", async () => {
    render(<RegexGenerator />);
    type("Pattern", "(a");
    type("Test text", "a");
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Invalid pattern: /);
  });

  it("finds only the first match when the global flag is off", async () => {
    render(<RegexGenerator />);
    type("Pattern", "a");
    type("Test text", "aaa");
    expect(await screen.findByText("Matches (3)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Global/ }));
    expect(await screen.findByText("Matches (1)")).toBeInTheDocument();
  });

  it("replaces live with group references", async () => {
    render(<RegexGenerator />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Replace" }));
    type("Pattern", "(?<user>\\w+)@(\\w+)");
    type("Replace with", "$2/$<user> [$&]");
    type("Test text", "ann@x bob@y");
    const output = await screen.findByRole("textbox", { name: "Replaced text" });
    await waitFor(() => expect(output).toHaveValue("x/ann [ann@x] y/bob [bob@y]"));
  });

  it("fills the pattern and flags from a pasted literal", () => {
    render(<RegexGenerator />);
    fireEvent.paste(screen.getByLabelText("Pattern"), { clipboardData: { getData: () => "/\\d+/im" } });
    expect(screen.getByLabelText("Pattern")).toHaveValue("\\d+");
    expect(screen.getByRole("button", { name: /^Global/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /^Ignore case/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("applies a preset with sample text", async () => {
    render(<RegexGenerator />);
    fireEvent.change(screen.getByLabelText("Preset"), { target: { value: "Hex color" } });
    expect(screen.getByLabelText("Test text")).toHaveValue("#1e90ff\n#abc\n#12345g");
    expect(await screen.findByText("Matches (2)")).toBeInTheDocument();
  });

  it("shows the cheat sheet and FAQ", () => {
    render(<RegexGenerator />);
    expect(screen.getByText("Cheat sheet")).toBeInTheDocument();
    expect(screen.getByText("How do I use groups in the replacement?")).toBeInTheDocument();
  });

  it("inserts a cheatsheet token at the caret and keeps focus on the pattern", async () => {
    render(<RegexGenerator />);
    type("Pattern", "ab");
    type("Test text", "a12b");
    const field = screen.getByLabelText("Pattern") as HTMLInputElement;
    field.setSelectionRange(1, 1);
    fireEvent.click(screen.getByText("Cheat sheet"));
    fireEvent.click(screen.getByRole("button", { name: "\\d" }));
    expect(field).toHaveValue("a\\db");
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(3);

    fireEvent.click(screen.getByRole("button", { name: "\\d" }));
    expect(field).toHaveValue("a\\d\\db");
    expect(await screen.findByText("Matches (1)")).toBeInTheDocument();
  });

  it("appends a token to the end of a pattern without a caret", () => {
    render(<RegexGenerator />);
    fireEvent.click(screen.getByRole("button", { name: "(?<name>…)" }));
    const field = screen.getByLabelText("Pattern") as HTMLInputElement;
    expect(field).toHaveValue("(?<name>)");
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe("name");
  });

  it("puts the caret inside the brackets of an inserted class", () => {
    render(<RegexGenerator />);
    type("Pattern", "ab");
    const field = screen.getByLabelText("Pattern") as HTMLInputElement;
    field.setSelectionRange(1, 1);
    fireEvent.click(screen.getByRole("button", { name: "[abc]" }));
    expect(field).toHaveValue("a[]b");
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(2);
    expect(field.selectionEnd).toBe(2);
  });

  it("shows replacement tokens only in Replace mode and inserts them in the replacement", () => {
    render(<RegexGenerator />);
    expect(screen.queryByRole("heading", { name: "Replacement tokens" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "$&" })).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Replace" }));
    expect(screen.getByRole("heading", { name: "Replacement tokens" })).toBeInTheDocument();
    type("Replace with", "x");
    fireEvent.click(screen.getByRole("button", { name: "$&" }));
    const replacement = screen.getByLabelText("Replace with");
    expect(replacement).toHaveValue("x$&");
    expect(replacement).toHaveFocus();
    expect(screen.getByLabelText("Pattern")).toHaveValue("");
  });

  it("toggles offered flags from the cheatsheet and lists the others as text", () => {
    render(<RegexGenerator />);
    const flags = screen.getByRole("region", { name: "Flags" });
    const ignoreCase = within(flags).getByRole("button", { name: "i" });
    expect(ignoreCase).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(ignoreCase);
    expect(ignoreCase).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Ignore case/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(flags).queryByRole("button", { name: "y" })).not.toBeInTheDocument();
    expect(within(flags).getByText("y")).toBeInTheDocument();
  });

  it("filters the cheatsheet", () => {
    render(<RegexGenerator />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter tokens" }), { target: { value: "look" } });
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Lookaround"]);
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter tokens" }), { target: { value: "zzzz" } });
    expect(screen.getByText("No tokens match.")).toBeInTheDocument();
  });

  it("is named Regex Tester and still found by its old name", () => {
    const ids = (query: string) => searchTools([...ALL_TOOLS], query).map((tool) => tool.id);
    expect(ALL_TOOLS.find((tool) => tool.id === "regex-generator")?.name).toBe("Regex Tester");
    expect(ids("regex generator")[0]).toBe("regex-generator");
  });
});
