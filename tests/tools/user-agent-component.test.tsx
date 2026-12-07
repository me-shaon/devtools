import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UserAgentParser } from "@/components/tools/UserAgentParser";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const input = () => screen.getByRole("textbox", { name: "User-Agent" });
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const cards = () => screen.queryAllByRole("article");

describe("UserAgentParser", () => {
  it("shows an empty state on open", () => {
    render(<UserAgentParser />);
    expect(screen.getByText("No user agent yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("parses an iPhone user agent", () => {
    render(<UserAgentParser />);
    type(IPHONE);
    expect(cards()).toHaveLength(1);
    const card = cards()[0];
    expect(within(card).getByText("Mobile Safari 17.1")).toBeInTheDocument();
    expect(within(card).getByText("iOS 17.1")).toBeInTheDocument();
    expect(within(card).getByText("Mobile · Apple iPhone")).toBeInTheDocument();
    expect(within(card).getByText("WebKit 605.1.15")).toBeInTheDocument();
    // The CPU is not in this string.
    expect(within(card).getByText("Unknown")).toBeInTheDocument();
  });

  it("shows Desktop when a browser has no device type", () => {
    render(<UserAgentParser />);
    type(CHROME);
    expect(within(cards()[0]).getByText("Desktop")).toBeInTheDocument();
    expect(within(cards()[0]).getByText("amd64")).toBeInTheDocument();
  });

  it("shows one card per line", () => {
    render(<UserAgentParser />);
    type(`${IPHONE}\n\n${CHROME}\ncurl/8.4.0\nhello`);
    expect(cards()).toHaveLength(4);
    expect(within(cards()[2]).getByText("curl")).toBeInTheDocument();
    // A client string shows only the values it has.
    expect(within(cards()[2]).queryByText("Unknown")).not.toBeInTheDocument();
    expect(within(cards()[3]).getByText("Not recognized")).toBeInTheDocument();
    expect(screen.getByText("4 lines · 1 not recognized")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("fills the input with this app's user agent", () => {
    render(<UserAgentParser />);
    fireEvent.click(screen.getByRole("button", { name: "Use this app's user agent" }));
    expect(input()).toHaveValue(navigator.userAgent);
  });

  it("shows one alert when nothing is recognized", () => {
    render(<UserAgentParser />);
    type("hello world");
    expect(screen.getByRole("alert")).toHaveTextContent("No browser, OS, or client found.");
    expect(cards()).toHaveLength(0);
  });
});
