import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HexViewer } from "@/components/tools/HexViewer";

const rows = () => document.querySelectorAll("[data-row]");
const selection = () => screen.getByTestId("hex-selection");

describe("HexViewer", () => {
  it("shows the empty state and no alert on open", () => {
    render(<HexViewer />);
    expect(screen.getByText("Drop a file or paste text or a hex dump.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the hex and the ASCII text of pasted text", async () => {
    render(<HexViewer />);
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "Hello" } });
    await waitFor(() => expect(rows()).toHaveLength(1));
    const row = rows()[0];
    expect(row.querySelector("[data-part=hex]")?.textContent).toBe("4865 6c6c 6f");
    expect(row.querySelector("[data-part=ascii]")?.textContent).toBe("Hello");
    expect(screen.getByText("5 bytes")).toBeInTheDocument();
  });

  it("moves the selection to a search match", async () => {
    render(<HexViewer />);
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "Hello" } });
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Find"), { target: { value: "6c6c" } });
    fireEvent.keyDown(screen.getByLabelText("Find"), { key: "Enter" });
    expect(selection()).toHaveTextContent("Offset 0x00000002 (2)");
    expect(selection()).toHaveTextContent("Length 2");
    expect(selection()).toHaveTextContent('UTF-8 "ll"');

    fireEvent.change(screen.getByLabelText("Find"), { target: { value: "zz" } });
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter hex digits, such as 6c 6c.");
  });

  it("finds text and reports no match", async () => {
    render(<HexViewer />);
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "Hello" } });
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Text" }));
    fireEvent.change(screen.getByLabelText("Find"), { target: { value: "lo" } });
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(selection()).toHaveTextContent("Offset 0x00000003 (3)");
    fireEvent.change(screen.getByLabelText("Find"), { target: { value: "xyz" } });
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByText("No match")).toBeInTheDocument();
  });

  it("selects a byte by click and moves it with the arrow keys", async () => {
    render(<HexViewer />);
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "ABCDEFGHIJKLMNOPQRS" } });
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.mouseDown(document.querySelector('[data-part=hex] [data-offset="1"]')!);
    expect(selection()).toHaveTextContent("Offset 0x00000001 (1)");
    expect(selection()).toHaveTextContent("u8 66");
    const grid = screen.getByRole("region", { name: "Byte grid" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(selection()).toHaveTextContent("Offset 0x00000011 (17)");
    fireEvent.keyDown(grid, { key: "ArrowRight", shiftKey: true });
    expect(selection()).toHaveTextContent("Length 2");
    // "RS" read as 16-bit numbers
    expect(selection()).toHaveTextContent("u16 LE 21330");
    expect(selection()).toHaveTextContent("u16 BE 21075");
  });

  it("goes to an offset", async () => {
    render(<HexViewer />);
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "ABCDEFGHIJKLMNOPQRS" } });
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.change(screen.getByLabelText("Go to offset"), { target: { value: "0x10" } });
    fireEvent.keyDown(screen.getByLabelText("Go to offset"), { key: "Enter" });
    expect(selection()).toHaveTextContent("Offset 0x00000010 (16)");
    fireEvent.change(screen.getByLabelText("Go to offset"), { target: { value: "99" } });
    fireEvent.keyDown(screen.getByLabelText("Go to offset"), { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent("Offset 99 is past the end. The data has 19 bytes.");
  });

  it("parses a pasted xxd dump and offers the bytes for download", async () => {
    render(<HexViewer />);
    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Text is a hex dump" }));
    // printf 'Hello, world!\n' | xxd
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "00000000: 4865 6c6c 6f2c 2077 6f72 6c64 210a       Hello, world!.\n" } });
    await waitFor(() => expect(screen.getByText("14 bytes")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Download" })).toBeEnabled();
    expect(rows()[0].querySelector("[data-part=ascii]")?.textContent).toBe("Hello, world!.");
  });

  it("shows one alert and no stale bytes for a bad dump", async () => {
    render(<HexViewer />);
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "Hello" } });
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole("switch", { name: "Text is a hex dump" }));
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert")).toHaveTextContent('Line 1 has "H", which is not a hex digit.');
    expect(rows()).toHaveLength(0);
  });

  it("changes the row width and the group size", async () => {
    render(<HexViewer />);
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "ABCDEFGHIJKLMNOPQRS" } });
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.change(screen.getByLabelText("Per row"), { target: { value: "8" } });
    expect(rows()).toHaveLength(3);
    fireEvent.change(screen.getByLabelText("Group"), { target: { value: "4" } });
    expect(rows()[0].querySelectorAll("[data-part=hex] [data-group-start]")).toHaveLength(1);
  });

  it("draws only the rows on screen for a 1 MB file", async () => {
    render(<HexViewer />);
    const bytes = new Uint8Array(1024 * 1024).map((_, i) => i & 0xff);
    const file = new File([bytes], "big.bin");
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Open a file"), { target: { files: [file] } });
    });
    await waitFor(() => expect(screen.getByText("1,048,576 bytes")).toBeInTheDocument());
    expect(rows().length).toBeGreaterThan(0);
    expect(rows().length).toBeLessThan(100);
    expect(screen.getByText("big.bin")).toBeInTheDocument();
  });
});
