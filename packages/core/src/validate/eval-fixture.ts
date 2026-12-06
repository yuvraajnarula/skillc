import type { SkillIR, EvalFixture } from "../parse/types.js";

export function generateEvalFixture(ir: SkillIR, options?: {
  positivePrompts?: string[];
  negativePrompts?: string[];
  filePaths?: string[];
}): EvalFixture {
  const triggers = ir.blocks.filter((b) => b.type === "Trigger") as any[];
  
  return {
    skillName: ir.meta.name,
    irHash: ir.hash,
    triggers: triggers.map(t => ({
      phrases: t.phrases ?? [],
      globs: t.globs ?? [],
      negativePhrases: t.negativePhrases ?? [],
    })),
    testCases: {
      positive: (options?.positivePrompts ?? []).map(prompt => ({ prompt, expectedActive: true })),
      negative: (options?.negativePrompts ?? []).map(prompt => ({ prompt, expectedActive: false })),
      files: (options?.filePaths ?? []).map(path => ({ path, expectedMatch: true })),
    },
  };
}

export function serializeEvalFixture(fixture: EvalFixture): string {
  return JSON.stringify(fixture, null, 2);
}