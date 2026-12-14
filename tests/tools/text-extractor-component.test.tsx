import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TextExtractor } from "@/components/tools/TextExtractor";

const LOG = "GET from 10.0.0.1 and 999.1.1.1 by user@example.com to https://a.example.com/x?y=1 via aa:bb:cc:dd:ee:ff";

const type = (text: string) => fireEvent.change(screen.getByLabelText("Text"), { target: { value: text } });
const group = (name: string) => screen.getByRole("region", { name });
const rows = (name: string) => within(group(name)).queryAllByRole("listitem").map((row) => row.textContent);

describe("TextExtractor", () => {
  it("shows the empty state and no alert on open", () => {
    render(<TextExtractor />);
    expect(screen.getByText("Paste text or open a file")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lists 10.0.0.1 in the IPv4 group for a pasted log line", async () => {
    render(<TextExtractor />);
    type(LOG);
    await waitFor(() => expect(within(group("IPv4")).getByRole("button", { name: "10.0.0.1" })).toBeInTheDocument());
    expect(within(group("Emails")).getByRole("button", { name: "user@example.com" })).toBeInTheDocument();
    expect(screen.queryByText("999.1.1.1")).not.toBeInTheDocument();
    // MAC addresses are off by default.
    expect(screen.queryByRole("region", { name: "MAC addresses" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "MAC addresses" }));
    await waitFor(() => expect(group("MAC addresses")).toHaveTextContent("aa:bb:cc:dd:ee:ff"));
  });

  it("shows one row per match when Unique is off", async () => {
    render(<TextExtractor />);
    type("8.8.8.8 then 8.8.8.8\nand 8.8.8.8");
    await waitFor(() => expect(rows("IPv4")).toHaveLength(1));
    expect(rows("IPv4")[0]).toContain("×3");
    fireEvent.click(screen.getByRole("switch", { name: "Unique" }));
    await waitFor(() => expect(rows("IPv4")).toHaveLength(3));
    expect(rows("IPv4").some((row) => row?.includes("×"))).toBe(false);
    expect(rows("IPv4")[2]).toContain("line 2");
  });

  it("selects a match in the input on click", async () => {
    render(<TextExtractor />);
    type("first\nsecond 192.0.2.7");
    const hit = await screen.findByRole("button", { name: "192.0.2.7" });
    fireEvent.click(hit);
    const input = screen.getByLabelText("Text") as HTMLTextAreaElement;
    expect([input.selectionStart, input.selectionEnd]).toEqual([13, 22]);
  });

  it("selects the right text after a file with CRLF line endings is opened", async () => {
    render(<TextExtractor />);
    const content = "first\r\nsecond\r\nthird 192.0.2.7\r\n";
    // jsdom has no File.text().
    const file = Object.assign(new File([content], "win.log", { type: "text/plain" }), { text: async () => content });
    fireEvent.change(screen.getByLabelText("Open a text file"), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("button", { name: "192.0.2.7" }));
    const input = screen.getByLabelText("Text") as HTMLTextAreaElement;
    // A browser textarea holds LF only, so the stored text must not keep CR.
    expect(input.value).toBe("first\nsecond\nthird 192.0.2.7\n");
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe("192.0.2.7");
  });

  it("collapses a group", async () => {
    render(<TextExtractor />);
    type("8.8.8.8");
    const toggle = await screen.findByRole("button", { name: /IPv4/, expanded: true });
    fireEvent.click(toggle);
    expect(rows("IPv4")).toHaveLength(0);
  });

  it("defangs text in Defang / Refang mode and swaps back", async () => {
    render(<TextExtractor />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Defang / Refang" }));
    type("https://evil.com");
    await waitFor(() => expect(screen.getByLabelText("Defanged")).toHaveValue("hxxps[://]evil[.]com"));
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    await waitFor(() => expect(screen.getByLabelText("Refanged")).toHaveValue("https://evil.com"));
  });
});
