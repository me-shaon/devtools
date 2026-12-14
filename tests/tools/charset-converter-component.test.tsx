import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CharsetConverter } from "@/components/tools/CharsetConverter";

const hexOutput = () => screen.getByLabelText("Hex") as HTMLTextAreaElement;

describe("CharsetConverter", () => {
  it("shows the empty state and no alert on open", () => {
    render(<CharsetConverter />);
    expect(screen.getByText("No input yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Typed text needs no input encoding.
    expect(screen.queryByLabelText("Input encoding")).not.toBeInTheDocument();
  });

  it("converts é to Windows-1252", async () => {
    render(<CharsetConverter />);
    fireEvent.change(screen.getByLabelText("Output encoding"), { target: { value: "windows-1252" } });
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "é" } });
    await waitFor(() => expect(hexOutput().value).toBe("e9"));
    expect(screen.getByText("1 byte")).toBeInTheDocument();
  });

  it("lists characters that Shift_JIS cannot hold", async () => {
    render(<CharsetConverter />);
    fireEvent.change(screen.getByLabelText("Output encoding"), { target: { value: "shift_jis" } });
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "日本😀" } });
    await waitFor(() => expect(hexOutput().value).toBe("93 fa 96 7b 3f"));
    expect(screen.getByRole("status")).toHaveTextContent("1 character not in this encoding became ?: 😀");
  });

  it("reads hex bytes in the input encoding", async () => {
    render(<CharsetConverter />);
    fireEvent.change(screen.getByLabelText("Input format"), { target: { value: "hex" } });
    fireEvent.change(screen.getByLabelText("Input encoding"), { target: { value: "windows-1251" } });
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "cf f0 e8 e2 e5 f2" } });
    await waitFor(() => expect((screen.getByLabelText("Text") as HTMLTextAreaElement).value).toBe("Привет"));
    expect(hexOutput().value).toBe("d0 9f d1 80 d0 b8 d0 b2 d0 b5 d1 82");
  });

  it("shows one alert for bad hex", async () => {
    render(<CharsetConverter />);
    fireEvent.change(screen.getByLabelText("Input format"), { target: { value: "hex" } });
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: "zz" } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("not a hex digit"));
    expect(screen.queryByLabelText("Hex")).not.toBeInTheDocument();
  });

  it("fixes CafÃ© and copies the first fix on click", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<CharsetConverter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Fix garbled text" }));
    fireEvent.click(screen.getByRole("tab", { name: "Fix garbled text" }));
    fireEvent.change(await screen.findByLabelText("Input"), { target: { value: "CafÃ©" } });
    const list = await screen.findByRole("list", { name: "Fixes, best first" });
    const first = within(list).getAllByRole("button")[0];
    expect(first).toHaveTextContent("Café");
    expect(first).toHaveTextContent("UTF-8 read as Windows-1252");
    fireEvent.click(first);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Café"));
  });
});
