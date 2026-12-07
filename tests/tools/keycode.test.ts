import { describe, expect, it } from "vitest";
import { comboLabel, displayKey, isModifierKey, jsCondition, keyInfoFrom, locationName, modifierNames, type KeyInfo } from "@/utils/keycode";

const info = (overrides: Partial<KeyInfo>): KeyInfo => ({
  key: "a",
  code: "KeyA",
  keyCode: 65,
  which: 65,
  location: 0,
  repeat: false,
  isComposing: false,
  alt: false,
  ctrl: false,
  meta: false,
  shift: false,
  ...overrides,
});

describe("keyInfoFrom", () => {
  it("copies the event fields and maps the modifier flags", () => {
    expect(
      keyInfoFrom({
        key: "Enter",
        code: "NumpadEnter",
        keyCode: 13,
        which: 13,
        location: 3,
        repeat: true,
        isComposing: false,
        altKey: false,
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
      }),
    ).toEqual(info({ key: "Enter", code: "NumpadEnter", keyCode: 13, which: 13, location: 3, repeat: true, ctrl: true, shift: true }));
  });

  it("treats an unknown location as Standard", () => {
    const result = keyInfoFrom({ key: "a", code: "KeyA", keyCode: 65, which: 65, location: 9, repeat: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false });
    expect(result.location).toBe(0);
  });
});

describe("locationName", () => {
  it("names each location", () => {
    expect(locationName(0)).toBe("Standard");
    expect(locationName(1)).toBe("Left");
    expect(locationName(2)).toBe("Right");
    expect(locationName(3)).toBe("Numpad");
  });
});

describe("displayKey", () => {
  it("names the space key and uses arrows for arrow keys", () => {
    expect(displayKey(" ")).toBe("Space");
    expect(displayKey("ArrowUp")).toBe("↑");
    expect(displayKey("ArrowLeft")).toBe("←");
  });

  it("upper-cases a single letter and keeps other keys", () => {
    expect(displayKey("a")).toBe("A");
    expect(displayKey("Enter")).toBe("Enter");
    expect(displayKey("ß")).toBe("ß");
  });

  it("uses the short modifier names", () => {
    expect(displayKey("Control")).toBe("Ctrl");
    expect(displayKey("Shift")).toBe("Shift");
  });
});

describe("modifierNames", () => {
  it("lists the held modifiers in a fixed order", () => {
    expect(modifierNames(info({ meta: true, shift: true, ctrl: true, alt: true }))).toEqual(["Ctrl", "Alt", "Shift", "Meta"]);
    expect(modifierNames(info({}))).toEqual([]);
  });
});

describe("jsCondition", () => {
  it("checks the modifier before the key for Ctrl+Enter", () => {
    expect(jsCondition(info({ key: "Enter", code: "Enter", ctrl: true }))).toBe('event.ctrlKey && event.key === "Enter"');
  });

  it("checks only the key for a plain letter", () => {
    expect(jsCondition(info({}))).toBe('event.key === "a"');
  });

  it("escapes a quote and a backslash", () => {
    expect(jsCondition(info({ key: '"', code: "Quote" }))).toBe('event.key === "\\""');
    expect(jsCondition(info({ key: "\\", code: "Backslash" }))).toBe('event.key === "\\\\"');
  });

  it("lists every held modifier", () => {
    expect(jsCondition(info({ key: "K", shift: true, alt: true, meta: true }))).toBe('event.altKey && event.shiftKey && event.metaKey && event.key === "K"');
  });

  it("skips the flag of a pressed modifier key", () => {
    expect(jsCondition(info({ key: "Shift", code: "ShiftLeft", location: 1, shift: true }))).toBe('event.key === "Shift"');
    expect(jsCondition(info({ key: "Control", code: "ControlLeft", location: 1, ctrl: true, shift: true }))).toBe('event.shiftKey && event.key === "Control"');
  });
});

describe("isModifierKey", () => {
  it("tells modifier keys from other keys", () => {
    expect(isModifierKey("Control")).toBe(true);
    expect(isModifierKey("Meta")).toBe(true);
    expect(isModifierKey("a")).toBe(false);
  });
});

describe("comboLabel", () => {
  it("joins the modifiers and the key", () => {
    expect(comboLabel(info({ ctrl: true, shift: true }))).toBe("Ctrl + Shift + A");
    expect(comboLabel(info({ key: " ", code: "Space" }))).toBe("Space");
  });

  it("does not repeat a modifier key", () => {
    expect(comboLabel(info({ key: "Shift", code: "ShiftLeft", shift: true }))).toBe("Shift");
    expect(comboLabel(info({ key: "Meta", code: "MetaLeft", meta: true, alt: true }))).toBe("Alt + Meta");
  });
});
