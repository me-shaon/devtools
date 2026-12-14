import { zipSync } from "fflate";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const saveFile = vi.fn(async (_blob: Blob, _name: string) => true);
vi.mock("@/lib/desktop", () => ({ saveFile: (b: Blob, n: string) => saveFile(b, n) }));

import { Base64Converter } from "@/components/tools/Base64Converter";

describe("Base64Converter", () => {
  beforeEach(() => saveFile.mockClear());

  it("encodes text as the user types", async () => {
    render(<Base64Converter />);
    fireEvent.change(screen.getByPlaceholderText("Enter text to encode to Base64..."), {
      target: { value: "hello" },
    });
    expect(await screen.findByDisplayValue("aGVsbG8=")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Encode to Base64/ })).toBeNull();
  });

  it("encodes URL-safe without padding", async () => {
    render(<Base64Converter />);
    fireEvent.click(screen.getByRole("switch", { name: /URL-safe/ }));
    fireEvent.change(screen.getByPlaceholderText("Enter text to encode to Base64..."), {
      target: { value: "???>>>a" },
    });
    expect(await screen.findByDisplayValue("Pz8_Pj4-YQ")).toBeInTheDocument();
  });

  it("encodes a file and shows an image preview with a data URI", async () => {
    render(<Base64Converter />);
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "a.png", {
      type: "image/png",
    });
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    });
    await waitFor(() => expect(screen.getByDisplayValue("iVBORw==")).toBeInTheDocument());
    expect(screen.getByAltText("Preview of the selected file")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Data URI" }));
    expect(screen.getByDisplayValue("data:image/png;base64,iVBORw==")).toBeInTheDocument();
  });

  it("decodes live and reports invalid input inline", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    const box = await screen.findByPlaceholderText(/Enter Base64 string/);
    fireEvent.change(box, { target: { value: "aGVsbG8=" } });
    expect(await screen.findByDisplayValue("hello")).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "***" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid Base64 format");
  });

  it("swaps the encoded result into the decoder", async () => {
    render(<Base64Converter />);
    fireEvent.change(screen.getByPlaceholderText("Enter text to encode to Base64..."), {
      target: { value: "hi" },
    });
    await screen.findByDisplayValue("aGk=");
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    expect(screen.getByPlaceholderText(/Enter Base64 string/)).toHaveValue("aGk=");
    expect(await screen.findByDisplayValue("hi")).toBeInTheDocument();
  });

  it("encodes Base32 with optional padding and the hex alphabet", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Base32" }));
    const box = await screen.findByPlaceholderText("Enter text to encode to Base32...");
    fireEvent.change(box, { target: { value: "foobar" } });
    const output = await screen.findByLabelText("Base32");
    await waitFor(() => expect(output).toHaveValue("MZXW6YTBOI======"));
    fireEvent.click(screen.getByRole("switch", { name: "Padding" }));
    await waitFor(() => expect(screen.getByLabelText("Base32")).toHaveValue("MZXW6YTBOI"));
    fireEvent.click(screen.getByRole("switch", { name: "Hex alphabet" }));
    await waitFor(() => expect(screen.getByLabelText("Base32")).toHaveValue("CPNMUOJ1E8"));
    expect(screen.queryByRole("switch", { name: /URL-safe/ })).toBeNull();
  });

  it("decodes a lowercase, grouped Base32 TOTP secret to hex", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Base32" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    const box = await screen.findByPlaceholderText("Enter Base32 string to decode...");
    fireEvent.change(box, { target: { value: "jbsw y3dp ehpk 3pxp" } });
    const output = await screen.findByLabelText("Hex");
    await waitFor(() => expect(output).toHaveValue("48656c6c6f21deadbeef"));
    fireEvent.change(box, { target: { value: "JBSW1" } });
    expect(await screen.findByRole("alert")).toHaveTextContent('Invalid Base32 character "1" at position 5.');
  });

  it("names a saved file by its detected type", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    const box = await screen.findByPlaceholderText(/Enter Base64 string/);
    const docx = zipSync({ "[Content_Types].xml": new Uint8Array(1), "word/document.xml": new Uint8Array(1) });
    fireEvent.change(box, { target: { value: Buffer.from(docx).toString("base64") } });
    fireEvent.click(await screen.findByRole("button", { name: /Save as file/ }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile.mock.calls[0][1]).toBe("decoded.docx");
  });

  it("saves a decoded data URI as a file", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    const box = await screen.findByPlaceholderText(/Enter Base64 string/);
    fireEvent.change(box, { target: { value: "data:text/plain;base64,aGk=" } });
    fireEvent.click(screen.getByRole("button", { name: /Save as file/ }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(saveFile.mock.calls[0][1]).toBe("decoded.txt");
  });

  it("builds a Basic auth header from a user name and password", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Basic auth" }));
    expect(screen.queryByRole("switch", { name: /URL-safe/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Open file/ })).toBeNull();
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAttribute("type", "password");
    fireEvent.change(screen.getByLabelText("User name"), { target: { value: "Aladdin" } });
    fireEvent.change(password, { target: { value: "open sesame" } });
    expect(await screen.findByText("Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==")).toBeInTheDocument();
    expect(screen.getByText("QWxhZGRpbjpvcGVuIHNlc2FtZQ==")).toBeInTheDocument();
    expect(screen.getByText("-u 'Aladdin:open sesame'")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");
    fireEvent.change(screen.getByLabelText("User name"), { target: { value: "a:b" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The user name cannot contain a colon (RFC 7617).");
    expect(screen.queryByText(/Authorization: Basic/)).toBeNull();
  });

  it("decodes a Basic auth header and swaps it back into the form", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Basic auth" }));
    expect(screen.queryByRole("button", { name: /Save as file/ })).toBeNull();
    const box = await screen.findByPlaceholderText(/Paste an Authorization header/);
    fireEvent.change(box, { target: { value: "Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==" } });
    expect(await screen.findByText("Aladdin")).toBeInTheDocument();
    expect(screen.getByText("open sesame")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    expect(screen.getByLabelText("User name")).toHaveValue("Aladdin");
    expect(screen.getByLabelText("Password")).toHaveValue("open sesame");
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    expect(screen.getByPlaceholderText(/Paste an Authorization header/)).toHaveValue("Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==");
    fireEvent.change(screen.getByPlaceholderText(/Paste an Authorization header/), { target: { value: "aGVsbG8=" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The decoded value has no colon.");
    expect(screen.queryByText("Aladdin")).toBeNull();
  });

  it("offers to decode a Basic auth header typed into the encoder", async () => {
    render(<Base64Converter />);
    const box = screen.getByPlaceholderText("Enter text to encode to Base64...");
    fireEvent.change(box, { target: { value: "hello world" } });
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(box, { target: { value: "Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==" } });
    expect(screen.getByRole("status")).toHaveTextContent("This looks like a Basic auth header.");
    fireEvent.click(screen.getByRole("button", { name: "Decode it" }));
    expect(screen.getByRole("tab", { name: "Basic auth" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Aladdin")).toBeInTheDocument();
  });
  it("encodes Base58 from the Other list", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Other" }));
    expect(screen.getByRole("combobox", { name: "Other encoding" })).toHaveValue("base58");
    expect(screen.queryByRole("switch", { name: /URL-safe/ })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Enter text to encode to Base58..."), {
      target: { value: "Hello World!" },
    });
    const output = await screen.findByLabelText("Base58");
    await waitFor(() => expect(output).toHaveValue("2NEpo7TZRRrLZSi2U"));
  });

  it("decodes Base45 (RFC 9285)", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Other" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Other encoding" }), { target: { value: "base45" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    const box = await screen.findByPlaceholderText("Enter Base45 string to decode...");
    fireEvent.change(box, { target: { value: "QED8WEX0" } });
    expect(await screen.findByDisplayValue("ietf!")).toBeInTheDocument();
  });

  it("shows one alert for invalid Base58", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Other" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    const box = await screen.findByPlaceholderText("Enter Base58 string to decode...");
    fireEvent.change(box, { target: { value: "2NEpo7TZRRrLZSi2U" } });
    expect(await screen.findByDisplayValue("Hello World!")).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "2NE0" } });
    expect(await screen.findByRole("alert")).toHaveTextContent('Invalid Base58 character "0" at position 4.');
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByDisplayValue("Hello World!")).toBeNull();
  });

  it("reports Z85 input that is not whole 4-byte groups", async () => {
    render(<Base64Converter />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Other" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Other encoding" }), { target: { value: "z85" } });
    fireEvent.change(screen.getByPlaceholderText("Enter text to encode to Z85..."), { target: { value: "abc" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Z85 needs a byte count that is a multiple of 4.");
  });
});
