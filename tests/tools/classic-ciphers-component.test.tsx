import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClassicCiphers } from "@/components/tools/ClassicCiphers";

const type = (text: string) => fireEvent.change(screen.getByLabelText("Input"), { target: { value: text } });
const chooseCipher = (value: string) => fireEvent.change(screen.getByLabelText("Cipher"), { target: { value } });
const output = () => screen.getByLabelText("Output") as HTMLTextAreaElement;

describe("ClassicCiphers", () => {
  it("shows the empty state and no alert on open", () => {
    render(<ClassicCiphers />);
    expect(screen.getByText("No input yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // ROT13 undoes itself, so it has no direction tabs.
    expect(screen.queryByRole("tab", { name: "Decrypt" })).not.toBeInTheDocument();
  });

  it("applies ROT13", async () => {
    render(<ClassicCiphers />);
    type("Hello");
    await waitFor(() => expect(output().value).toBe("Uryyb"));
  });

  it("encrypts and decrypts the Vigenère example", async () => {
    render(<ClassicCiphers />);
    chooseCipher("vigenere");
    type("ATTACKATDAWN");
    await waitFor(() => expect(screen.getByText("No key yet")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "LEMON" } });
    await waitFor(() => expect(output().value).toBe("LXFOPVEFRNHR"));
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    await waitFor(() => expect(output().value).toBe("ATTACKATDAWN"));
    expect(screen.getByRole("tab", { name: "Decrypt" })).toHaveAttribute("aria-selected", "true");
  });

  it("ranks key 7 first when brute forcing a ROT-7 sentence, and a click applies it", async () => {
    render(<ClassicCiphers />);
    chooseCipher("caesar");
    // "The quick brown fox jumps over the lazy dog" shifted by 7, checked with python3.
    type("Aol xbpjr iyvdu mve qbtwz vcly aol shgf kvn");
    fireEvent.click(screen.getByRole("switch", { name: "Brute force" }));
    const table = await screen.findByRole("table", { name: "Keys ranked by score" });
    const first = within(table).getAllByRole("row")[1];
    expect(within(first).getByRole("button", { name: "Use key 7" })).toBeInTheDocument();
    expect(first).toHaveTextContent("The quick brown fox");
    fireEvent.click(within(first).getByRole("button", { name: "Use key 7" }));
    await waitFor(() => expect(output().value).toBe("The quick brown fox jumps over the lazy dog"));
    expect(screen.getByRole("slider", { name: /Shift/ })).toHaveValue("7");
  });

  it("shows one alert for an Affine a without an inverse", async () => {
    render(<ClassicCiphers />);
    chooseCipher("affine");
    type("AFFINE CIPHER");
    await waitFor(() => expect(output().value).toBe("IHHWVC SWFRCP"));
    fireEvent.change(screen.getByLabelText("a"), { target: { value: "13" } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("coprime with 26"));
    expect(screen.queryByLabelText("Output")).not.toBeInTheDocument();
  });

  it("XORs text with a key and shows hex", async () => {
    render(<ClassicCiphers />);
    chooseCipher("xor");
    type("Hello");
    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "key" } });
    await waitFor(() => expect(output().value).toBe("230015070a"));
    fireEvent.change(screen.getByLabelText("Output format"), { target: { value: "utf8" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("not printable"));
    expect(output().value).toBe("230015070a");
  });
});
