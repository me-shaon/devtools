import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UrlEncoder } from "@/components/tools/UrlEncoder";

describe("UrlEncoder", () => {
  it("encodes as the user types and swaps the result into the decoder", async () => {
    render(<UrlEncoder />);
    fireEvent.change(screen.getByPlaceholderText(/Enter text to encode/), { target: { value: "a b&c" } });
    expect(await screen.findByDisplayValue("a%20b%26c")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Swap" }));
    expect(screen.getByPlaceholderText(/Enter URL-encoded text/)).toHaveValue("a%20b%26c");
    expect(await screen.findByDisplayValue("a b&c")).toBeInTheDocument();
  });

  it("encodes spaces as + when asked", async () => {
    render(<UrlEncoder />);
    fireEvent.click(screen.getByRole("switch", { name: "Spaces as +" }));
    fireEvent.change(screen.getByPlaceholderText(/Enter text to encode/), { target: { value: "a b" } });
    expect(await screen.findByDisplayValue("a+b")).toBeInTheDocument();
  });

  it("reports malformed percent-encoding inline", async () => {
    render(<UrlEncoder />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Decode" }));
    fireEvent.change(screen.getByPlaceholderText(/Enter URL-encoded text/), { target: { value: "%E0%A4%A" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Invalid percent-encoding/);
  });

  it("parses a URL and rebuilds it after a parameter edit", async () => {
    render(<UrlEncoder />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Parse URL" }));
    fireEvent.change(screen.getByLabelText("URL"), { target: { value: "https://example.com/p?q=1" } });
    const value = await screen.findByLabelText("Parameter 1 value");
    fireEvent.change(value, { target: { value: "two words" } });
    expect(screen.getByLabelText("Rebuilt URL")).toHaveValue("https://example.com/p?q=two%20words");
  });

  const target = "https://example.com/path?a=1";
  const safeLink = (url: string) =>
    `https://nam12.safelinks.protection.outlook.com/?url=${encodeURIComponent(url)}&data=05%7C02%7C0&reserved=0`;
  const openParse = (value: string) => {
    render(<UrlEncoder />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Parse URL" }));
    fireEvent.change(screen.getByLabelText("URL"), { target: { value } });
  };

  it("unwraps a Safe Link as plain text and parses the target on request", async () => {
    openParse(safeLink(`https://www.google.com/url?q=${encodeURIComponent(target)}&sa=D`));
    expect(await screen.findByTestId("unwrapped-target")).toHaveTextContent(target);
    expect(screen.getByText("Microsoft Safe Links → Google redirect")).toBeInTheDocument();
    expect(document.querySelector("a[href]")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Parse target" }));
    expect(screen.getByLabelText("URL")).toHaveValue(target);
  });

  it("warns when the target is not an http link", async () => {
    openParse(safeLink("javascript:alert(1)"));
    expect(await screen.findByRole("alert")).toHaveTextContent("not an http or https link");
    expect(screen.getByTestId("unwrapped-target")).toHaveTextContent("javascript:alert(1)");
    expect(document.querySelector("a[href]")).toBeNull();
  });

  it("says a Mimecast link needs the vendor server", async () => {
    openParse("https://protect-us.mimecast.com/s/AbCdEf?domain=example.com");
    expect(await screen.findByText("This Mimecast link needs the vendor's server to resolve.")).toBeInTheDocument();
    expect(screen.queryByTestId("unwrapped-target")).toBeNull();
  });

  it("shows no unwrap rows for a plain URL", async () => {
    openParse(target);
    expect(await screen.findByLabelText("Rebuilt URL")).toBeInTheDocument();
    expect(screen.queryByTestId("unwrapped-target")).toBeNull();
  });
});
