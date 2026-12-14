import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TextEncryption } from "@/components/tools/TextEncryption";

// printf 'hello world' | openssl enc -aes-256-cbc -pbkdf2 -iter 10000 -md sha256 -a -A -pass pass:secret
const OPENSSL_VECTOR = "U2FsdGVkX19mLH5lQRRQjGewVt1L2rRTbPCU/YQCyLA=";
// PBKDF2 with 600,000 iterations takes about half a second in Node.
const SLOW = { timeout: 10_000 };

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const result = () => screen.getByLabelText("Result", { selector: "pre" });

describe("TextEncryption", () => {
  it("shows the empty state and the iteration count on open", () => {
    render(<TextEncryption />);
    expect(screen.getByText("No input yet")).toBeInTheDocument();
    expect(screen.getByText("PBKDF2-SHA256 · 600,000 iterations")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Iterations")).not.toBeInTheDocument();
  });

  it("encrypts, then decrypts the output back to the text", async () => {
    render(<TextEncryption />);
    change("Input", "Grüße 👋");
    change("Password", "pa55word");
    await waitFor(() => expect(result().textContent).toMatch(/^RFRFM/), SLOW);
    const encrypted = result().textContent ?? "";

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decrypt" }));
    change("Input", encrypted);
    expect(screen.getByRole("status")).toHaveTextContent("Detected AES-256-GCM format");
    await waitFor(() => expect(result()).toHaveTextContent("Grüße 👋"), SLOW);
  }, 20_000);

  it("shows one alert and no stale result for a wrong password", async () => {
    render(<TextEncryption />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decrypt" }));
    change("Input", OPENSSL_VECTOR);
    change("Password", "secret");
    await waitFor(() => expect(result()).toHaveTextContent("hello world"), SLOW);

    change("Password", "wrong");
    expect(await screen.findAllByRole("alert", {}, SLOW)).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Wrong password, or the encrypted text was changed.");
    expect(screen.queryByText("hello world")).not.toBeInTheDocument();
    expect(screen.getByText("Check your input")).toBeInTheDocument();
  });

  it("toggles the password field between hidden and shown", () => {
    render(<TextEncryption />);
    const field = screen.getByLabelText<HTMLInputElement>("Password");
    expect(field.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(field.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(field.type).toBe("password");
  });

  it("selects the OpenSSL format when OpenSSL output is pasted in Decrypt mode", () => {
    render(<TextEncryption />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decrypt" }));
    change("Input", OPENSSL_VECTOR);
    expect(screen.getByLabelText<HTMLSelectElement>("Format").value).toBe("openssl-cbc");
    expect(screen.getByRole("status")).toHaveTextContent("Detected OpenSSL format");
    expect(screen.getByLabelText<HTMLInputElement>("Iterations").value).toBe("10000");
    expect(screen.getByText("PBKDF2-SHA256")).toBeInTheDocument();
  });

  it("asks for a password before it runs", () => {
    render(<TextEncryption />);
    change("Input", "hello");
    expect(screen.getByText("No password yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("TextEncryption raw key mode", () => {
  const openRaw = () => {
    render(<TextEncryption />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Raw key" }));
  };

  it("matches openssl enc -aes-256-cbc -K -iv in hex", async () => {
    // printf 'hello world' | openssl enc -aes-256-cbc -K 000102...1f -iv 0f0e0d...00 | xxd -p
    openRaw();
    expect(screen.getByLabelText<HTMLSelectElement>("Cipher").value).toBe("aes-cbc");
    change("Key", "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
    change("IV", "0f0e0d0c0b0a09080706050403020100");
    change("Input", "hello world");
    await waitFor(() => expect(result()).toHaveTextContent("7e9a97128ef0b4a45935313b08430fda"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("decrypts the NIST SP 800-38A F.2.1 block with no padding and shows bytes as hex", async () => {
    openRaw();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decrypt" }));
    change("Padding", "none");
    change("Key", "2b7e151628aed2a6abf7158809cf4f3c");
    change("IV", "000102030405060708090a0b0c0d0e0f");
    change("Input", "7649abac8119b246cee98e9b12e9197d");
    await waitFor(() => expect(result()).toHaveTextContent("6bc1bee22e409f96e93d7e117393172a"));
    expect(screen.getByText("Not UTF-8 text, shown as hex")).toBeInTheDocument();
  });

  it("shows one alert with the key sizes for a short key", async () => {
    openRaw();
    change("Key", "00112233445566778899");
    change("IV", "000102030405060708090a0b0c0d0e0f");
    change("Input", "hello");
    expect(await screen.findAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("AES needs a 16, 24 or 32 byte key. This key has 10 bytes.");
    expect(screen.queryByLabelText("Result", { selector: "pre" })).not.toBeInTheDocument();
  });

  it("warns for an insecure cipher and hides the IV for ECB and RC4", () => {
    openRaw();
    expect(screen.queryByText(/is not secure/)).not.toBeInTheDocument();
    change("Cipher", "des-cbc");
    expect(screen.getByText("DES-CBC is not secure. Use it only for old data.")).toBeInTheDocument();
    expect(screen.getByLabelText("IV")).toBeInTheDocument();
    change("Cipher", "rc4");
    expect(screen.queryByLabelText("IV")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Padding")).not.toBeInTheDocument();
    change("Cipher", "aes-ecb");
    expect(screen.queryByLabelText("IV")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Padding")).toBeInTheDocument();
  });

  it("fills a random nonce and never shows plaintext for a changed tag", async () => {
    openRaw();
    change("Cipher", "chacha20-poly1305");
    change("Key", "00".repeat(32));
    fireEvent.click(screen.getByRole("button", { name: "Random nonce" }));
    expect(screen.getByLabelText<HTMLInputElement>("Nonce").value).toMatch(/^[0-9a-f]{24}$/);
    change("Input", "secret text");
    await waitFor(() => expect(result().textContent).toMatch(/^[0-9a-f]{54}$/));
    const sealed = result().textContent ?? "";

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decrypt" }));
    change("Input", sealed);
    await waitFor(() => expect(result()).toHaveTextContent("secret text"));
    change("Input", sealed.slice(0, -2) + (sealed.endsWith("00") ? "01" : "00"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong key or IV, or the data was changed.");
    expect(screen.queryByText("secret text")).not.toBeInTheDocument();
  });

  it("keeps the password flow when switching back", () => {
    openRaw();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Password" }));
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByText("PBKDF2-SHA256 · 600,000 iterations")).toBeInTheDocument();
  });
});
