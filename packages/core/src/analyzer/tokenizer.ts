import type { TiktokenModel } from "tiktoken";
import { encoding_for_model } from "tiktoken";
import type { SkillIR, TriggerBlock } from "../parse/types.js";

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

export interface TriggerTestCases {
  positivePrompts?: string[];
  negativePrompts?: string[];
  filePaths?: string[];
}

export interface TriggerTestResult {
  positivePrompts: Array<{ prompt: string; matched: boolean }>;
  negativePrompts: Array<{ prompt: string; matched: boolean }>;
  filePaths: Array<{ path: string; matched: boolean }>;
  passed: boolean;
}

export function evaluateTriggers(ir: Pick<SkillIR, "blocks">, cases: TriggerTestCases): TriggerTestResult {
  const triggers = ir.blocks.filter((block): block is TriggerBlock => block.type === "Trigger");
  const positivePrompts = (cases.positivePrompts ?? []).map((prompt) => ({
    prompt,
    matched: matchesPrompt(prompt, triggers),
  }));
  const negativePrompts = (cases.negativePrompts ?? []).map((prompt) => ({
    prompt,
    matched: matchesPrompt(prompt, triggers),
  }));
  const filePaths = (cases.filePaths ?? []).map((path) => ({
    path,
    matched: triggers.some((trigger) =>
      trigger.globs.some((glob) => matchesGlob(path, glob))
    ),
  }));

  return {
    positivePrompts,
    negativePrompts,
    filePaths,
    passed:
      positivePrompts.every(result => result.matched) &&
      negativePrompts.every(result => !result.matched) &&
      filePaths.every(result => result.matched),
  };
}

function matchesPrompt(prompt: string, triggers: TriggerBlock[]): boolean {
  const normalizedPrompt = prompt.toLowerCase();
  return triggers.some((trigger) =>
    trigger.alwaysApply ||
    trigger.phrases.some((phrase) => phrase.trim() !== "" && normalizedPrompt.includes(phrase.toLowerCase()))
  );
}

function matchesGlob(path: string, glob: string): boolean {
  const normalizedPath = path.replace(/\\/g, "/").replace(/^\.\//, "");
  let pattern = "^";

  for (let index = 0; index < glob.length; index++) {
    const character = glob[index];
    if (character === undefined) continue;
    if (character === "*" && glob[index + 1] === "*") {
      if (glob[index + 2] === "/") {
        pattern += "(?:.*/)?";
        index += 2;
      } else {
        pattern += ".*";
        index++;
      }
    } else if (character === "*") {
      pattern += "[^/]*";
    } else if (character === "?") {
      pattern += "[^/]";
    } else {
      pattern += character.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
    }
  }

  return new RegExp(`${pattern}$`).test(normalizedPath);
}