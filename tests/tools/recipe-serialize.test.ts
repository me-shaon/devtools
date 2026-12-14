import { beforeEach, describe, expect, it } from "vitest";
import { createStep, deleteSavedRecipe, loadSavedRecipes, parseRecipe, saveRecipe, SAVED_RECIPES_KEY, serializeRecipe } from "@/utils/recipe/serialize";

const strip = (steps: ReturnType<typeof parseRecipe>) => steps.map(({ opId, args, enabled }) => ({ opId, args, enabled }));

describe("recipe strings", () => {
  beforeEach(() => localStorage.clear());

  it("serializes and parses the same chain", () => {
    const steps = [createStep("from-base64"), { ...createStep("to-hex", { spaced: true }), enabled: false }, createStep("caesar", { shift: 7 })];
    const textValue = serializeRecipe(steps);
    expect(textValue).toBe('[{"op":"from-base64"},{"op":"to-hex","args":{"spaced":true},"off":true},{"op":"caesar","args":{"shift":7}}]');
    expect(strip(parseRecipe(textValue))).toEqual(strip(steps));
  });

  it("gives a clear error for an unknown operation", () => {
    expect(() => parseRecipe('[{"op":"from-base64"},{"op":"nope"}]')).toThrow('Step 2 uses an unknown operation "nope".');
    expect(() => parseRecipe("not json")).toThrow("This is not a recipe.");
  });

  it("drops arguments of the wrong type", () => {
    const [step] = parseRecipe('[{"op":"to-base64","args":{"alphabet":"klingon","extra":1}}]');
    expect(step.args).toEqual({ alphabet: "standard" });
  });

  it("never saves or copies keys", () => {
    const steps = [createStep("aes-decrypt", { key: "00112233445566778899aabbccddeeff", iv: "0f".repeat(16), mode: "aes-ctr" }), createStep("xor", { key: "2a" }), createStep("hmac", { key: "hunter2" })];
    const copied = serializeRecipe(steps);
    expect(copied).not.toMatch(/00112233|"2a"|hunter2|"key"/);
    saveRecipe("Decrypt", steps);
    const stored = localStorage.getItem(SAVED_RECIPES_KEY)!;
    expect(stored).not.toMatch(/00112233|hunter2|key\\"/);
    const loaded = parseRecipe(loadSavedRecipes()[0].recipe);
    expect(loaded.map((s) => s.args.key)).toEqual(["", "", ""]);
    expect(loaded[0].args.mode).toBe("aes-ctr");
    expect(loaded[0].args.iv).toBe("0f".repeat(16));
  });

  it("saves named recipes, replaces a name and deletes", () => {
    saveRecipe("One", [createStep("to-hex")]);
    saveRecipe("Two", [createStep("to-base64")]);
    saveRecipe("One", [createStep("rot13")]);
    expect(loadSavedRecipes().map((r) => r.name)).toEqual(["One", "Two"]);
    expect(parseRecipe(loadSavedRecipes()[0].recipe)[0].opId).toBe("rot13");
    expect(deleteSavedRecipe("One").map((r) => r.name)).toEqual(["Two"]);
    expect(() => saveRecipe("  ", [])).toThrow("Enter a name.");
  });

  it("reads broken storage as an empty list", () => {
    localStorage.setItem(SAVED_RECIPES_KEY, "{broken");
    expect(loadSavedRecipes()).toEqual([]);
  });
});
