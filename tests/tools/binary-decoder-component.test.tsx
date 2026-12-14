import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BinaryDecoder } from "@/components/tools/BinaryDecoder";

const typeBytes = (text: string) => fireEvent.change(screen.getByLabelText("Bytes"), { target: { value: text } });
const output = () => screen.getByLabelText("JSON") as HTMLTextAreaElement;

describe("BinaryDecoder", () => {
  it("shows the empty state and no alert on open", () => {
    render(<BinaryDecoder />);
    expect(screen.getByText("No input yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("decodes 08 96 01 as Protobuf field 1 = 150", async () => {
    render(<BinaryDecoder />);
    typeBytes("08 96 01");
    await waitFor(() => expect(screen.getByLabelText("Result")).toHaveValue(JSON.stringify({ "1": 150 }, null, 2)));
    expect(screen.getByRole("option", { name: "Auto (Protobuf)" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fields" }));
    const table = screen.getByRole("table", { name: "Protobuf fields" });
    const row = within(table).getAllByRole("row")[1];
    expect(row).toHaveTextContent("varint");
    const reading = within(row).getByRole("combobox", { name: "Reading of field 1 at byte 0" });
    expect(reading).toHaveDisplayValue("Unsigned: 150");
    fireEvent.change(reading, { target: { value: "sint" } });
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    await waitFor(() => expect(screen.getByLabelText("Result")).toHaveValue(JSON.stringify({ "1": 75 }, null, 2)));
  });

  it("shows a nested message in the Fields view", async () => {
    render(<BinaryDecoder />);
    typeBytes("1a 03 08 96 01");
    await screen.findByRole("button", { name: "Fields" });
    fireEvent.click(screen.getByRole("button", { name: "Fields" }));
    const rows = within(screen.getByRole("table", { name: "Protobuf fields" })).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent("len");
    expect(within(rows[2]).getByRole("combobox", { name: "Reading of field 3.1 at byte 2" })).toBeInTheDocument();
  });

  it("decodes MessagePack from Base64", async () => {
    render(<BinaryDecoder />);
    // 81 a1 61 01 as Base64.
    typeBytes("gaFhAQ==");
    await waitFor(() => expect(output().value).toBe(JSON.stringify({ a: 1 }, null, 2)));
    expect(screen.getByRole("option", { name: "Auto (MessagePack)" })).toBeInTheDocument();
    expect(screen.getByText("4 B")).toBeInTheDocument();
  });

  it('encodes {"a":1} as MessagePack hex 81a16101', async () => {
    render(<BinaryDecoder />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Encode" }));
    fireEvent.change(await screen.findByLabelText("JSON"), { target: { value: '{"a":1}' } });
    await waitFor(() => expect(screen.getByLabelText("Bytes")).toHaveValue("81a16101"));
    fireEvent.change(screen.getByLabelText("Format"), { target: { value: "cbor" } });
    await waitFor(() => expect(screen.getByLabelText("Bytes")).toHaveValue("a1616101"));
    fireEvent.change(screen.getByLabelText("Output encoding"), { target: { value: "base64" } });
    expect(screen.getByLabelText("Bytes")).toHaveValue("oWFhAQ==");
  });

  it("shows one alert for bad hex", async () => {
    render(<BinaryDecoder />);
    fireEvent.change(screen.getByLabelText("Input encoding"), { target: { value: "hex" } });
    typeBytes("zz");
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert")).toHaveTextContent("not a hex digit");
    expect(screen.queryByLabelText("JSON")).not.toBeInTheDocument();
  });

  it("shows one alert for invalid JSON when encoding", async () => {
    render(<BinaryDecoder />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Encode" }));
    fireEvent.change(await screen.findByLabelText("JSON"), { target: { value: "{a" } });
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid JSON");
  });
});
