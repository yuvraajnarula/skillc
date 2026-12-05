import { encoding_for_model, TiktokenModel } from "tiktoken";

export interface TokenAnalysis {
  originalTokens: number;
  optimizedTokens: number;
  savings: number;
  savingsPercent: number;
}

export function countTokens(text: string, model: TiktokenModel = "gpt-4"): number {
  try {
    const enc = encoding_for_model(model);
    const tokens = enc.encode(text);
    enc.free();
    return tokens.length;
  } catch {
    return Math.ceil(text.length / 4);
  }
}

export function analyzeTokens(original: string, optimized: string): TokenAnalysis {
  const originalTokens = countTokens(original);
  const optimizedTokens = countTokens(optimized);
  return {
    originalTokens,
    optimizedTokens,
    savings: originalTokens - optimizedTokens,
    savingsPercent: originalTokens > 0 ? ((originalTokens - optimizedTokens) / originalTokens) * 100 : 0,
  };
}

export function estimateActivationRate(ir: any, goldenPrompts: string[]): number {
  if (goldenPrompts.length === 0) return 1.0;

  let matches = 0;
  const triggers = ir.blocks.filter((b: any) => b.type === "Trigger") as any[];

  for (const prompt of goldenPrompts) {
    const lowerPrompt = prompt.toLowerCase();
    for (const trigger of triggers) {
      for (const phrase of trigger.phrases) {
        if (lowerPrompt.includes(phrase.toLowerCase())) {
          matches++;
          break;
        }
      }
      for (const glob of trigger.globs) {
        if (matchGlob(lowerPrompt, glob)) {
          matches++;
          break;
        }
      }
    }
  }

  return matches / goldenPrompts.length;
}

function matchGlob(text: string, glob: string): boolean {
  const regex = glob
    .replace(/\./g, "\\.")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(regex).test(text);
}