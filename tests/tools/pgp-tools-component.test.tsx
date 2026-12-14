import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { PgpTools } from "@/components/tools/PgpTools";
import { encrypt, generateKey, type GeneratedKey } from "@/utils/pgp";

// OpenPGP.js checks byte arrays against the global Uint8Array. Under jsdom, Node's
// TextEncoder returns arrays from another realm, so wrap it to return local ones.
const NodeTextEncoder = globalThis.TextEncoder;
class LocalTextEncoder extends NodeTextEncoder {
  encode(input?: string) {
    return new Uint8Array(super.encode(input));
  }
}
globalThis.TextEncoder = LocalTextEncoder as typeof TextEncoder;

let sender: GeneratedKey;
let other: GeneratedKey;

beforeAll(async () => {
  [sender, other] = await Promise.all([
    generateKey({ name: "Sender", email: "sender@example.com", type: "ecc" }),
    generateKey({ name: "Other", email: "other@example.com", type: "ecc" }),
  ]);
});

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const valueOf = (label: string) => (screen.getByLabelText(label) as HTMLTextAreaElement).value;
const output = () => screen.getByLabelText(/^(Text|Message|Signature)$/, { selector: "textarea#pgp-output" }) as HTMLTextAreaElement;

describe("PgpTools", () => {
  it("shows the empty state and no alert on open", () => {
    render(<PgpTools />);
    expect(screen.getByText("No key yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate" })).toBeDisabled();
  });

  it("generates a key, shows its details and fills the other tabs", async () => {
    render(<PgpTools />);
    change("Name", "Ada");
    change("Email", "ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() => expect(screen.getByText("Ada <ada@example.com>")).toBeInTheDocument(), { timeout: 5000 });
    expect(valueOf("Key")).toContain("BEGIN PGP PUBLIC KEY BLOCK");
    expect(screen.getByRole("list", { name: "Subkeys" })).toHaveTextContent("X25519 · Encrypt");
    fireEvent.change(screen.getByRole("combobox", { name: "Part of the new key" }), { target: { value: "privateKey" } });
    expect(valueOf("Key")).toContain("BEGIN PGP PRIVATE KEY BLOCK");
    await waitFor(() => expect(screen.getByText("Present, not locked")).toBeInTheDocument());

    // The new key is ready in Encrypt, and the message decrypts in Decrypt.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Encrypt" }));
    expect(valueOf("Recipient public keys")).toContain("BEGIN PGP PUBLIC KEY BLOCK");
    change("Text", "hello pgp");
    await waitFor(() => expect(output().value).toContain("-----BEGIN PGP MESSAGE-----"), { timeout: 5000 });
    const armored = output().value;
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decrypt" }));
    change("Message", armored);
    await waitFor(() => expect(output()).toHaveValue("hello pgp"), { timeout: 5000 });
    expect(screen.getByText(/The message is not signed/)).toBeInTheDocument();
  });

  it("shows a good signature after decrypt", async () => {
    const message = await encrypt({ text: "signed hello", publicKeys: [other.publicKey], signingKey: sender.privateKey });
    render(<PgpTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decrypt" }));
    change("Your private key", other.privateKey);
    change("Sender public key", sender.publicKey);
    change("Message", message);
    await waitFor(() => expect(output()).toHaveValue("signed hello"), { timeout: 5000 });
    expect(screen.getByText(/Good signature from Sender <sender@example.com>/)).toHaveAttribute("role", "status");
  });

  it("gives a clear error for a wrong passphrase", async () => {
    const locked = await generateKey({ name: "Locked", email: "", type: "ecc", passphrase: "right" });
    const message = await encrypt({ text: "x", publicKeys: [locked.publicKey] });
    render(<PgpTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decrypt" }));
    change("Your private key", locked.privateKey);
    change("Passphrase", "wrong");
    change("Message", message);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The passphrase is wrong."), { timeout: 5000 });
    expect(screen.queryByDisplayValue("x")).not.toBeInTheDocument();
  });

  it("hides the text of a tampered signed message", async () => {
    const { sign } = await import("@/utils/pgp");
    const signed = await sign({ text: "Pay 10 USD", privateKey: sender.privateKey, mode: "cleartext" });
    render(<PgpTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Verify" }));
    change("Signer public key", sender.publicKey);
    change("Signed message", signed.replace("Pay 10 USD", "Pay 99 USD"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Bad signature from Sender <sender@example.com>/), { timeout: 5000 });
    expect(screen.getByText("Text hidden")).toBeInTheDocument();
    expect(screen.queryByText(/Pay 99 USD/, { selector: "textarea#pgp-output" })).not.toBeInTheDocument();
  });
});
