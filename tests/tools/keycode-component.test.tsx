import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KeycodeInfo } from "@/components/tools/KeycodeInfo";

const box = () => screen.getByRole("application", { name: "Key capture area. Press a key." });
const field = (name: string) => screen.getByRole("group", { name });

describe("KeycodeInfo", () => {
  it("focuses the capture box on open and asks for a key", () => {
    render(<KeycodeInfo />);
    expect(box()).toHaveFocus();
    expect(box()).toHaveTextContent("Press any key");
    expect(screen.queryByRole("group", { name: "key" })).not.toBeInTheDocument();
  });

  it("asks for a click when the box loses focus", () => {
    render(<KeycodeInfo />);
    fireEvent.blur(box());
    expect(box()).toHaveTextContent("Click here, then press a key");
  });

  it("shows the key details and the condition for Enter", () => {
    render(<KeycodeInfo />);
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter", keyCode: 13 });
    expect(within(field("key")).getByText("Enter")).toBeInTheDocument();
    expect(within(field("code")).getByText("Enter")).toBeInTheDocument();
    expect(within(field("keyCode")).getByText("13")).toBeInTheDocument();
    expect(within(field("keyCode")).getByText("deprecated")).toBeInTheDocument();
    expect(within(field("location")).getByText("0")).toBeInTheDocument();
    expect(within(field("location")).getByText("Standard")).toBeInTheDocument();
    expect(within(field("modifiers")).getByText("None")).toBeInTheDocument();
    expect(screen.getByText('event.key === "Enter"')).toBeInTheDocument();
  });

  it("adds ctrlKey to the condition for Ctrl+A", () => {
    render(<KeycodeInfo />);
    fireEvent.keyDown(box(), { key: "a", code: "KeyA", keyCode: 65, ctrlKey: true });
    expect(screen.getByText('event.ctrlKey && event.key === "a"')).toBeInTheDocument();
    expect(within(field("modifiers")).getByText("Ctrl")).toBeInTheDocument();
  });

  it("keeps app shortcuts: no preventDefault with Ctrl, Meta, or Shift+Tab", () => {
    render(<KeycodeInfo />);
    expect(fireEvent.keyDown(box(), { key: "k", code: "KeyK", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(box(), { key: "w", code: "KeyW", metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(box(), { key: "Tab", code: "Tab", shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(box(), { key: "Tab", code: "Tab" })).toBe(false);
    expect(fireEvent.keyDown(box(), { key: " ", code: "Space" })).toBe(false);
  });

  it("lists the last ten keys, newest first, and clears them", () => {
    render(<KeycodeInfo />);
    for (const key of "abcdefghijk") fireEvent.keyDown(box(), { key, code: `Key${key.toUpperCase()}` });
    // A held key repeats. The repeats do not fill the history.
    fireEvent.keyDown(box(), { key: "k", code: "KeyK", repeat: true });
    // A modifier key alone shows in the box, but not in the history.
    fireEvent.keyDown(box(), { key: "Shift", code: "ShiftLeft", shiftKey: true });
    const items = within(screen.getByRole("list", { name: "History" })).getAllByRole("listitem");
    expect(items).toHaveLength(10);
    expect(items[0]).toHaveTextContent("K");
    expect(items[1]).toHaveTextContent("J");
    expect(items[9]).toHaveTextContent("B");
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    expect(screen.queryByRole("list", { name: "History" })).not.toBeInTheDocument();
  });
});
