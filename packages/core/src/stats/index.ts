import type { SkillIR, Block } from "../parse/types.js";
import { encoding_for_model } from "tiktoken";

const ENCODER = encoding_for_model("gpt-4o");

export interface CompressionDetail {
  target: string;
  maxTokens: number;
  compiledTokens: number;
  rawTokens: number;
  compressionPasses: string[];
  originalBlocks: number;
  compressedBlocks: number;
  spilledReferences: number;
  distilledRules: number;
  distilledSteps: number;
  overBudget: boolean;
}

export interface TokenStats {
  alwaysLoaded: number;
  onDemand: number;
  total: number;
  savings: number;
  savingsPercent: number;
  compression?: CompressionDetail;
}

export function computeTokenStats(ir: SkillIR): TokenStats {
  let alwaysLoaded = 0;
  let onDemand = 0;

  const metaTokens = ENCODER.encode(JSON.stringify(ir.meta)).length;
  alwaysLoaded += metaTokens;

  const triggers = ir.blocks.filter((b: Block) => b.type === "Trigger");
  const rules = ir.blocks.filter((b: Block) => b.type === "Rule");
  const steps = ir.blocks.filter((b: Block) => b.type === "Step");
  const checks = ir.blocks.filter((b: Block) => b.type === "Check");
  const actions = ir.blocks.filter((b: Block) => b.type === "Action");
  const references = ir.blocks.filter((b: Block) => b.type === "Reference");
  const scripts = ir.blocks.filter((b: Block) => b.type === "Script");
  const macros = ir.blocks.filter((b: Block) => b.type === "Macro");

  alwaysLoaded += triggers.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0);
  alwaysLoaded += rules.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0);

  onDemand += steps.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0);
  onDemand += checks.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0);
  onDemand += actions.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0);
  onDemand += references.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0);
  onDemand += scripts.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0);
  onDemand += macros.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0);

  const total = alwaysLoaded + onDemand;
  const originalEstimate = estimateOriginalTokens(ir);
  const savings = Math.max(0, originalEstimate - total);
  const savingsPercent = originalEstimate > 0 ? ((savings / originalEstimate) * 100) : 0;

  return {
    alwaysLoaded,
    onDemand,
    total,
    savings,
    savingsPercent: Math.round(savingsPercent * 10) / 10,
  };
}

function estimateBlockTokens(block: Block): number {
  try {
    return ENCODER.encode(JSON.stringify(block)).length;
  } catch {
    return JSON.stringify(block).length / 4;
  }
}

function estimateOriginalTokens(ir: SkillIR): number {
  return ir.blocks.reduce((sum: number, b: Block) => sum + estimateBlockTokens(b), 0) + 500;
}

export function formatTokenStats(stats: TokenStats): string {
  return `Token Analysis
  Always Loaded: ${stats.alwaysLoaded} tokens
  On-Demand: ${stats.onDemand} tokens
  Total: ${stats.total} tokens
  Savings: ${stats.savings} tokens (${stats.savingsPercent}%)`;
}