import { describe, expect, it } from "vitest";
import { evaluateTriggers } from "../tokenizer.js";
import type { TriggerBlock } from "../../parse/types.js";

const trigger: TriggerBlock = {
  id: "trigger-0",
  type: "Trigger",
  phrases: ["code review"],
  globs: ["**/*.ts"],
  alwaysApply: false,
  sourceRef: { startLine: 0, endLine: 0, sourceHash: "source" },
  confidence: 1,
};

describe("evaluateTriggers", () => {
  it("checks positive and negative prompts separately from file globs", () => {
    const report = evaluateTriggers(
      { blocks: [trigger] },
      {
        positivePrompts: ["Please do a code review."],
        negativePrompts: ["Explain TypeScript generics."],
        filePaths: ["src/app.ts", "app.ts"],
      },
    );

    expect(report.passed).toBe(true);
    expect(report.positivePrompts[0]?.matched).toBe(true);
    expect(report.negativePrompts[0]?.matched).toBe(false);
    expect(report.filePaths.map(result => result.matched)).toEqual([true, true]);
  });

  it("fails when a negative prompt matches or a positive prompt misses", () => {
    const report = evaluateTriggers(
      { blocks: [trigger] },
      {
        positivePrompts: ["Review this change."],
        negativePrompts: ["Please do a code review."],
        filePaths: ["src/app.js"],
      },
    );

    expect(report.passed).toBe(false);
    expect(report.positivePrompts[0]?.matched).toBe(false);
    expect(report.negativePrompts[0]?.matched).toBe(true);
    expect(report.filePaths[0]?.matched).toBe(false);
  });
});
