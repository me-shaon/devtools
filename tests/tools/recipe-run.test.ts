import { describe, expect, it } from "vitest";
import { text, toText } from "@/utils/recipe/ops";
import { runRecipe, RunAborted } from "@/utils/recipe/run";
import { createStep } from "@/utils/recipe/serialize";

// gzip of {"a":1} with mtime 0, from Python: base64.b64encode(gzip.compress(b'{"a":1}', mtime=0))
const GZIP_JSON = "H4sIAAAAAAAC/6tWSlSyMqwFAK+sG1YHAAAA";

describe("runRecipe", () => {
  it("chains From Base64, Gunzip and JSON format", async () => {
    const run = await runRecipe(text(GZIP_JSON), [createStep("from-base64"), createStep("gunzip"), createStep("json-format")]);
    expect(run.failedAt).toBeUndefined();
    expect(toText(run.output!)).toBe('{\n  "a": 1\n}');
    expect(run.results).toHaveLength(3);
  });

  it("stops at the step that fails and keeps the steps before it", async () => {
    const run = await runRecipe(text("aGVsbG8="), [createStep("from-base64"), createStep("gunzip"), createStep("to-hex"), createStep("to-base64")]);
    expect(run.failedAt).toBe(1);
    expect(toText(run.results[0].output!)).toBe("hello");
    expect(run.results[1].error).toMatch(/not valid GZIP/);
    expect(run.results).toHaveLength(2);
    expect(run.output).toBeUndefined();
  });

  it("skips a disabled step", async () => {
    const hex = { ...createStep("to-hex"), enabled: false };
    const run = await runRecipe(text("aGVsbG8="), [createStep("from-base64"), hex]);
    expect(run.results[1].skipped).toBe(true);
    expect(toText(run.output!)).toBe("hello");
  });

  it("returns the input when there are no steps", async () => {
    const run = await runRecipe(text("x"), []);
    expect(toText(run.output!)).toBe("x");
  });

  it("stops when the signal aborts", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(runRecipe(text("x"), [createStep("to-hex")], { signal: controller.signal })).rejects.toBeInstanceOf(RunAborted);
  });
});
