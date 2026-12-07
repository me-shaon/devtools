export type KeyLocation = 0 | 1 | 2 | 3;

export interface KeyInfo {
  key: string;
  code: string;
  keyCode: number;
  which: number;
  location: KeyLocation;
  repeat: boolean;
  isComposing: boolean;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

type ModifierFlag = "ctrl" | "alt" | "shift" | "meta";

export type KeyEventLike = Pick<
  KeyboardEvent,
  "key" | "code" | "keyCode" | "which" | "location" | "repeat" | "isComposing" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
>;

const LOCATION_NAMES = ["Standard", "Left", "Right", "Numpad"] as const;

// Order of the flags in a condition and in the modifier list.
const MODIFIERS: { flag: ModifierFlag; key: string; property: string; label: string }[] = [
  { flag: "ctrl", key: "Control", property: "ctrlKey", label: "Ctrl" },
  { flag: "alt", key: "Alt", property: "altKey", label: "Alt" },
  { flag: "shift", key: "Shift", property: "shiftKey", label: "Shift" },
  { flag: "meta", key: "Meta", property: "metaKey", label: "Meta" },
];

const KEY_LABELS: Record<string, string> = {
  " ": "Space",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

export function keyInfoFrom(event: KeyEventLike): KeyInfo {
  const location = event.location >= 0 && event.location <= 3 ? (event.location as KeyLocation) : 0;
  return {
    key: event.key,
    code: event.code,
    keyCode: event.keyCode,
    which: event.which,
    location,
    repeat: event.repeat,
    isComposing: event.isComposing,
    alt: event.altKey,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    shift: event.shiftKey,
  };
}

export function locationName(location: number): (typeof LOCATION_NAMES)[number] {
  return LOCATION_NAMES[location] ?? "Standard";
}

/** A short label for a key: " " becomes "Space", "ArrowUp" becomes "↑", "Control" becomes "Ctrl", "a" becomes "A". */
export function displayKey(key: string): string {
  if (KEY_LABELS[key]) return KEY_LABELS[key];
  const modifier = MODIFIERS.find((entry) => entry.key === key);
  if (modifier) return modifier.label;
  if (/^[a-z]$/.test(key)) return key.toUpperCase();
  return key;
}

export function isModifierKey(key: string): boolean {
  return MODIFIERS.some((modifier) => modifier.key === key);
}

export function modifierNames(info: KeyInfo): string[] {
  return MODIFIERS.filter((modifier) => info[modifier.flag]).map((modifier) => modifier.label);
}

// A modifier key sets its own flag, so leave that flag out: Shift alone is "Shift", not "Shift + Shift".
const heldWith = (info: KeyInfo) => MODIFIERS.filter((modifier) => info[modifier.flag] && modifier.key !== info.key);

/** The modifiers and the key, such as "Ctrl + Shift + A". A pressed modifier key shows once. */
export function comboLabel(info: KeyInfo): string {
  return [...heldWith(info).map((modifier) => modifier.label), displayKey(info.key)].join(" + ");
}

/** A JavaScript condition that matches this key press, such as `event.ctrlKey && event.key === "Enter"`. */
export function jsCondition(info: KeyInfo): string {
  return [...heldWith(info).map((modifier) => `event.${modifier.property}`), `event.key === ${JSON.stringify(info.key)}`].join(" && ");
}
