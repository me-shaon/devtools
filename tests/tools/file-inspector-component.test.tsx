import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FileInspector } from "@/components/tools/FileInspector";

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52];

const pngBytes = () => {
  const bytes = new Uint8Array(600);
  bytes.set(PNG_HEADER);
  bytes.set(Array.from("tEXtComment", (c) => c.charCodeAt(0)), 40);
  bytes.set(Array.from("abc", (c) => c.charCodeAt(0)), 100);
  return bytes;
};

const open = (name: string, bytes: Uint8Array) => {
  const file = new File([bytes as BlobPart], name);
  fireEvent.change(screen.getByLabelText("Open a file"), { target: { files: [file] } });
};

const rows = () => Array.from(document.querySelectorAll("[data-string-row]")).map((r) => r.textContent);

describe("FileInspector", () => {
  it("shows the empty state and no alert on open", () => {
    render(<FileInspector />);
    expect(screen.getByText("Drop a file or click to open")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows PNG in the summary for PNG bytes", async () => {
    render(<FileInspector />);
    open("image.png", pngBytes());
    await waitFor(() => expect(screen.getByTestId("file-type")).toHaveTextContent("PNG image"));
    expect(screen.getByTestId("file-type")).toHaveTextContent("image/png");
    expect(screen.queryByTestId("name-mismatch")).not.toBeInTheDocument();
    expect(screen.getByText("Header bytes")).toBeInTheDocument();
  });

  it("shows the mismatch line for a PNG named photo.jpg", async () => {
    render(<FileInspector />);
    open("photo.jpg", pngBytes());
    await waitFor(() => expect(screen.getByTestId("name-mismatch")).toHaveTextContent("The name says .jpg, the content is PNG."));
  });

  it("updates the strings list when the min length changes", async () => {
    render(<FileInspector />);
    open("image.png", pngBytes());
    await waitFor(() => expect(screen.getByRole("tab", { name: /Strings/ })).toHaveTextContent(/\(\d+\)/));
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Strings/ }));
    await waitFor(() => expect(rows().some((r) => r?.includes("tEXtComment"))).toBe(true));
    expect(rows().some((r) => r?.includes("abc"))).toBe(false);

    fireEvent.change(screen.getByLabelText("Min length"), { target: { value: "3" } });
    await waitFor(() => expect(rows().some((r) => r?.includes("abc"))).toBe(true));

    fireEvent.change(screen.getByLabelText("Filter strings"), { target: { value: "comment" } });
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it("lists an embedded file with a save button", async () => {
    render(<FileInspector />);
    const bytes = new Uint8Array(2000);
    bytes.set(PNG_HEADER, 1200);
    open("blob.bin", bytes);
    await waitFor(() => expect(screen.getByRole("tab", { name: /Embedded \(1\)/ })).toBeInTheDocument());
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Embedded/ }));
    expect(screen.getByRole("button", { name: "Save from 0x000004b0" })).toBeInTheDocument();
    expect(screen.getByText("PNG image")).toBeInTheDocument();
  });

  it("shows the offset of a clicked entropy bar", async () => {
    render(<FileInspector />);
    open("data.bin", new Uint8Array(1024).map((_, i) => i % 7));
    await waitFor(() => expect(document.querySelectorAll("[data-block]")).toHaveLength(4));
    fireEvent.click(document.querySelector('[data-block="2"]')!);
    expect(screen.getByRole("status")).toHaveTextContent("0x00000200 to 0x000002ff");
  });
});
