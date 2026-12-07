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
