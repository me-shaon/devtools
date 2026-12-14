import { createRequire } from "node:module";
import { gzipSync, deflateSync } from "node:zlib";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const saveFile = vi.fn(async (_blob: Blob, _name: string) => true);
vi.mock("@/lib/desktop", () => ({ saveFile: (b: Blob, n: string) => saveFile(b, n) }));
// The web build of brotli-wasm fetches its .wasm file, which Node cannot do. Use the Node build here.
vi.mock("brotli-wasm", () => ({ default: Promise.resolve(createRequire(import.meta.url)("brotli-wasm")) }));

import { Compression } from "@/components/tools/Compression";

const gzipBase64 = (text: string) => gzipSync(Buffer.from(text)).toString("base64");

const readBlob = (blob: Blob) =>
  new Promise<Uint8Array>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
  });

describe("Compression", () => {
  beforeEach(() => saveFile.mockClear());

  it("decompresses gzip Base64 as the user types and says what it found", async () => {
    render(<Compression />);
    fireEvent.change(screen.getByLabelText("Compressed"), { target: { value: gzipBase64("hello from helm") } });
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue("hello from helm"));
    expect(screen.getByRole("status")).toHaveTextContent("GZIP from Base64");
  });

  it("decompresses zlib hex", async () => {
    render(<Compression />);
    const hex = deflateSync(Buffer.from("zlib text")).toString("hex");
    fireEvent.change(screen.getByLabelText("Compressed"), { target: { value: hex } });
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue("zlib text"));
    expect(screen.getByRole("status")).toHaveTextContent("zlib from hex");
  });

  it("decodes Kubernetes Secret data that wraps the Base64 twice", async () => {
    render(<Compression />);
    const twice = Buffer.from(gzipBase64('{"name":"release"}')).toString("base64");
    fireEvent.change(screen.getByLabelText("Compressed"), { target: { value: twice } });
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue('{"name":"release"}'));
    expect(screen.getByRole("status")).toHaveTextContent("Base64 twice");
  });

  it("reports corrupt input", async () => {
    render(<Compression />);
    fireEvent.change(screen.getByLabelText("Compressed"), { target: { value: "H4sIAAAAAAAAE8tIzcnJVyjP" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/not valid GZIP/);
  });

  it("shows hex for binary output and saves the bytes", async () => {
    render(<Compression />);
    const binary = gzipSync(Buffer.from([0xff, 0xfe, 0x00, 0x01])).toString("base64");
    fireEvent.change(screen.getByLabelText("Compressed"), { target: { value: binary } });
    await waitFor(() => expect(screen.getByLabelText("Hex")).toHaveValue("ff fe 00 01"));
    fireEvent.click(screen.getByRole("button", { name: "Save file" }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile.mock.calls[0][1]).toBe("decompressed.bin");
    expect(Array.from(await readBlob(saveFile.mock.calls[0][0]))).toEqual([0xff, 0xfe, 0x00, 0x01]);
  });

  it("opens a .gz file and saves it without the extension", async () => {
    render(<Compression />);
    const file = new File([gzipSync(Buffer.from("log line"))], "app.log.gz");
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue("log line"));
    expect(screen.getByText("app.log.gz")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save file" }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile.mock.calls[0][1]).toBe("app.log");
  });

  it("compresses text to Base64 and hex, and the result decompresses back", async () => {
    render(<Compression />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Compress" }));
    fireEvent.change(await screen.findByLabelText("Text"), { target: { value: "round trip ".repeat(10) } });
    await waitFor(() => expect(String((screen.getByLabelText("Base64") as HTMLTextAreaElement).value)).toMatch(/^H4sI/));
    expect(screen.getByText(/% of original/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Hex" }));
    await waitFor(() => expect(String((screen.getByLabelText("Hex") as HTMLTextAreaElement).value)).toMatch(/^1f8b/));
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue("round trip ".repeat(10)));
  });

  it("saves compressed text as a .gz file", async () => {
    render(<Compression />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Compress" }));
    fireEvent.change(await screen.findByLabelText("Text"), { target: { value: "save me" } });
    await waitFor(() => expect(String((screen.getByLabelText("Base64") as HTMLTextAreaElement).value)).toMatch(/^H4sI/));
    fireEvent.click(screen.getByRole("button", { name: "Save file" }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile.mock.calls[0][1]).toBe("compressed.gz");
  });

  it("disables the Compress tab when a decompress-only format is picked", async () => {
    render(<Compression />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Other" }));
    const select = await screen.findByLabelText("Other format");
    expect(screen.getByRole("tab", { name: "Compress" })).not.toBeDisabled();
    fireEvent.change(select, { target: { value: "bzip2" } });
    expect(screen.getByRole("option", { name: "bzip2 (decompress only)" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Compress" })).toBeDisabled();
  });

  it("does not carry a decompress-only format into Compress", async () => {
    render(<Compression />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Compress" }));
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Other" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decompress" }));
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Other" }));
    fireEvent.change(await screen.findByLabelText("Other format"), { target: { value: "bzip2" } });
    // Auto turns the Compress tab on again while bzip2 is still the stored format.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Auto" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Compress" }));
    expect(await screen.findByLabelText("Other format")).toHaveValue("brotli");
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "brotli ".repeat(20) } });
    await waitFor(() => expect(String((screen.getByLabelText("Base64") as HTMLTextAreaElement).value)).not.toBe(""));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the decompressed bytes when the archive inside is damaged", async () => {
    render(<Compression />);
    // A ZIP signature with nothing valid after it.
    const damaged = gzipSync(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xff, 0xff, 0xff])).toString("base64");
    fireEvent.change(screen.getByLabelText("Compressed"), { target: { value: damaged } });
    await waitFor(() => expect(screen.getByLabelText("Hex")).toHaveValue("50 4b 03 04 ff ff ff ff"));
    expect(screen.getByRole("status")).toHaveTextContent("The file list could not be read.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save file" }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
  });

  it("detects bzip2 from its magic bytes", async () => {
    render(<Compression />);
    // printf 'hello hello hello\n' | bzip2 -c | base64
    fireEvent.change(screen.getByLabelText("Compressed"), { target: { value: "QlpoOTFBWSZTWeW18wkAAARRAAAQQAACRKAAIbUYDAKQacKjC7kinChIctr5hIA=" } });
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue("hello hello hello\n"));
    expect(screen.getByRole("status")).toHaveTextContent("Detected bzip2 from Base64 input.");
  });

  it("lists the files in a ZIP file and saves one", async () => {
    render(<Compression />);
    // zip -X -r t.zip docs a.txt, with docs/b.txt
    const zip = Buffer.from(
      "UEsDBAoAAAAAAJVujl0AAAAAAAAAAAAAAAAFAAAAZG9jcy9QSwMECgAAAAAAlW6OXYL/cuQMAAAADAAAAAoAAABkb2NzL2IudHh0c2Vjb25kIGZpbGUKUEsDBAoAAAAAAJVujl3fMNv0CwAAAAsAAAAFAAAAYS50eHRmaXJzdCBmaWxlClBLAQIeAwoAAAAAAJVujl0AAAAAAAAAAAAAAAAFAAAAAAAAAAAAEADtQQAAAABkb2NzL1BLAQIeAwoAAAAAAJVujl2C/3LkDAAAAAwAAAAKAAAAAAAAAAEAAACkgSMAAABkb2NzL2IudHh0UEsBAh4DCgAAAAAAlW6OXd8w2/QLAAAACwAAAAUAAAAAAAAAAQAAAKSBVwAAAGEudHh0UEsFBgAAAAADAAMAngAAAIUAAAAAAA==",
      "base64",
    );
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File([zip], "t.zip")] } });
    const list = await screen.findByRole("list", { name: "Archive files" });
    expect(list).toHaveTextContent("docs/b.txt");
    expect(list).toHaveTextContent("a.txt");
    expect(screen.getByRole("status")).toHaveTextContent("Detected a ZIP archive in t.zip.");
    expect(screen.queryByRole("button", { name: "Save file" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save docs/b.txt" }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile.mock.calls[0][1]).toBe("b.txt");
    expect(new TextDecoder().decode(await readBlob(saveFile.mock.calls[0][0]))).toBe("second file\n");
  });

  it("compresses and decompresses LZ-String text", async () => {
    render(<Compression />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Compress" }));
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Other" }));
    fireEvent.change(await screen.findByLabelText("Other format"), { target: { value: "lz-string" } });
    fireEvent.change(screen.getByLabelText("LZ-String variant"), { target: { value: "uri" } });
    expect(screen.queryByRole("tab", { name: "Hex" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "hello" } });
    await waitFor(() => expect(String((screen.getByLabelText("Compressed") as HTMLTextAreaElement).value)).not.toBe(""));
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue("hello"));
    expect(screen.getByRole("status")).toHaveTextContent("LZ-String in the URI component variant");
  });

  it("round-trips Brotli, which needs a manual pick", async () => {
    render(<Compression />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Compress" }));
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Other" }));
    expect(await screen.findByLabelText("Other format")).toHaveValue("brotli");
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "brotli ".repeat(20) } });
    await waitFor(() => expect(String((screen.getByLabelText("Base64") as HTMLTextAreaElement).value)).not.toBe(""));
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue("brotli ".repeat(20)));
    expect(screen.getByRole("status")).toHaveTextContent("Read as Brotli");
  });

  it("shows one alert for LZ-String text that does not decode", async () => {
    render(<Compression />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Other" }));
    fireEvent.change(await screen.findByLabelText("Other format"), { target: { value: "lz-string" } });
    fireEvent.change(screen.getByLabelText("Compressed"), { target: { value: "not lz-string!" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/not LZ-String/);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});
