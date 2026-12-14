import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EscapeTools } from "@/components/tools/EscapeTools";

describe("EscapeTools", () => {
  it("escapes HTML and swaps the result into the decoder", async () => {
    render(<EscapeTools />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "<b>&</b>" } });
    expect(await screen.findByDisplayValue("&lt;b&gt;&amp;&lt;/b&gt;")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    expect(screen.getByLabelText("Escaped text")).toHaveValue("&lt;b&gt;&amp;&lt;/b&gt;");
    expect(await screen.findByDisplayValue("<b>&</b>")).toBeInTheDocument();
  });

  it("reports invalid hex inline", async () => {
    render(<EscapeTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Hex" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    fireEvent.change(screen.getByLabelText("Hex"), { target: { value: "486" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/3 digits/);
  });

  it("escapes Unicode with braces when asked", async () => {
    render(<EscapeTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Unicode" }));
    fireEvent.click(screen.getByRole("switch", { name: "Use \\u{…}" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "a\u{1F600}" } });
    expect(await screen.findByDisplayValue("a\\u{1F600}")).toBeInTheDocument();
  });

  it("converts domains with Punycode and reports invalid labels", async () => {
    render(<EscapeTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Punycode" }));
    fireEvent.change(screen.getByLabelText("Domain"), { target: { value: "https://bücher.de/path" } });
    expect(await screen.findByDisplayValue("https://xn--bcher-kva.de/path")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    expect(await screen.findByDisplayValue("https://bücher.de/path")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Punycode domain"), { target: { value: "xn--zz.de" } });
    expect(await screen.findByRole("alert")).toHaveTextContent('Invalid Punycode label "xn--zz"');
  });

  it("spells text with NATO code words", async () => {
    render(<EscapeTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "NATO" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "SOS" } });
    expect(await screen.findByDisplayValue("Sierra Oscar Sierra")).toBeInTheDocument();
    expect(screen.getByLabelText("Code words")).toHaveValue("Sierra Oscar Sierra");
  });

  it("reports invalid binary with one alert", async () => {
    render(<EscapeTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Binary" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    fireEvent.change(screen.getByLabelText("Binary"), { target: { value: "0100100" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/7 bits/);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByLabelText("Text")).not.toBeInTheDocument();
  });

  it("writes Morse code and uses custom symbols", async () => {
    render(<EscapeTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Morse" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "SOS" } });
    expect(await screen.findByDisplayValue("... --- ...")).toBeInTheDocument();
    expect(screen.getByLabelText("Morse code")).toHaveValue("... --- ...");

    fireEvent.change(screen.getByLabelText("Dot"), { target: { value: "·" } });
    expect(await screen.findByDisplayValue("··· --- ···")).toBeInTheDocument();
    expect(screen.getByLabelText("Letter gap")).toHaveValue("\u2423");
  });

  it("encodes with the chosen Bacon alphabet", async () => {
    render(<EscapeTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Bacon" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "J" } });
    expect(await screen.findByDisplayValue("ABAAA")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Alphabet" }), { target: { value: "26" } });
    expect(await screen.findByDisplayValue("ABAAB")).toBeInTheDocument();
  });

  it("reports an unknown braille cell with one alert", async () => {
    render(<EscapeTools />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Braille" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    fireEvent.change(screen.getByLabelText("Braille"), { target: { value: "⠓⠿" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("⠿");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByLabelText("Text")).not.toBeInTheDocument();
  });
});
