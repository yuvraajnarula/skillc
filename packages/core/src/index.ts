export * from "./config.js";
export type { SectionType } from "./parse/classifier.js";
export * from "./parse/types.js";
export * from "./validate/index.js";
export * from "./emit/skill/index.js";
export * from "./emit/policy/index.js";
export * from "./stats/index.js";
export * from "./analyzer/tokenizer.js";
export type { TokenBudgetConfig, MinifyOptions, SectionPriority } from "./emit/skill/prose-minifier.js";
export type { EmitOptions } from "./emit/skill/claude.js";
export type { CompileResult, CompileOptions, EvalFixture } from "./parse/types.js";

import type { SkillIR, SkillMeta, Block, ClassifiedBlock, CompileResult, CompileOptions, EvalFixture, CompressionTier } from "./parse/types.js";
import type { TargetConfig } from "./config.js";
import { compressWithTiers } from "./validate/compress.js";
import { parseSkillSource } from "./parse/ast.js";
import { createHash } from "crypto";
import { encoding_for_model } from "tiktoken";

const TIKTOKEN_ENCODER = encoding_for_model("gpt-4o");

function countTokens(text: string): number {
  try {
    return TIKTOKEN_ENCODER.encode(text).length;
  } catch {
    return Math.ceil(text.length / 4);
  }
}

function countBlockTokensLocal(block: Block): number {
  try {
    return TIKTOKEN_ENCODER.encode(JSON.stringify(block)).length;
  } catch {
    return Math.ceil(JSON.stringify(block).length / 4);
  }
}
import { extractNodesWithLocation } from "./parse/ast.js";
import { classifyNodes } from "./parse/classifier.js";
import { extractBlocks } from "./parse/classifier.js";
import { buildGraph, compressGraph, computeIRHash, computeSourceHash, serializeIR, deserializeIR, lintSkill, generateEvalFixture, serializeEvalFixture } from "./validate/index.js";
import { evaluateTriggers } from "./analyzer/tokenizer.js";
import { generateSkillMarkdown } from "./emit/skill/prose-minifier.js";
import { generateScript } from "./emit/skill/script-synth.js";
import { emitGateManifest, type GateManifest } from "./emit/policy/index.js";
import { computeTokenStats, type TokenStats } from "./stats/index.js";
import { minifyProse, minifyProseStream, type MinifyOptions } from "./emit/skill/prose-minifier.js";
import { compressIR } from "./validate/compress.js";

export function compileSkill(source: string, options?: CompileOptions): CompileResult {
  const { meta, ast, contentLines } = parseSkillSource(source);
  const nodes = extractNodesWithLocation(ast, source);
  const classifiedBlocks = classifyNodes(nodes, meta);
  const blocks = extractBlocks(classifiedBlocks);
  const edges = buildGraph(blocks);
  const { blocks: compressedBlocks, edges: compressedEdges } = compressGraph(blocks, edges);

  const ir: SkillIR = {
    version: "0.1",
    meta: meta as SkillMeta,
    blocks: compressedBlocks,
    edges: compressedEdges,
    hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks: compressedBlocks, edges: compressedEdges }),
  };

  const target = options?.target || "claude";
  const targetConfig: TargetConfig = {
    maxTokens: options?.tokenBudget?.[target] ?? options?.tokenBudget?.default ??
      (target === "claude" ? 150 : target === "cursor" ? 200 : 5000),
    compressionLevel: options?.compression?.aggressive ? "aggressive" :
      (options?.compression?.tier0Only ? "lossless" : "structural"),
    spillDir: "refs",
  };

  // Tier-aware compression before emission (replaces naive truncation)
  const { blocks: tieredBlocks, edges: tieredEdges, stats: compressionStats } = compressWithTiers(ir, targetConfig);

  const compiledIR: SkillIR = {
    version: "0.1",
    meta: meta as SkillMeta,
    blocks: tieredBlocks,
    edges: tieredEdges,
    hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks: tieredBlocks, edges: tieredEdges }),
  };

  const minifyOptions: MinifyOptions = {
    maxTokens: targetConfig.maxTokens,
    includeTriggers: true,
    includeRules: true,
    includeSteps: true,
    includeReferences: true,
    compressionLevel: targetConfig.compressionLevel,
    spillDir: targetConfig.spillDir,
  };

  const markdown = generateSkillMarkdown(compiledIR, minifyOptions);
  const compiledTokens = countTokens(markdown);

  const language = options?.scriptLanguage === "auto" ? "javascript" : options?.scriptLanguage || "javascript";
  const script = generateScript(compiledIR, language, options?.maxOutputTokens);
  const gateManifest = emitGateManifest(compiledIR);
  const tokenStats = computeTokenStats(compiledIR);

  // Attach compression stats to token stats for the CLI stats command
  tokenStats.compression = {
    target,
    maxTokens: targetConfig.maxTokens,
    compiledTokens,
    rawTokens: countTokens(serializeIR(ir)),
    compressionPasses: compressionStats.passes,
    originalBlocks: compressionStats.originalBlocks,
    compressedBlocks: compressionStats.compressedBlocks,
    spilledReferences: compressionStats.spilledReferences,
    distilledRules: compressionStats.distilledRules,
    distilledSteps: compressionStats.distilledSteps,
    overBudget: compiledTokens > targetConfig.maxTokens,
  };

  return {
    ir: compiledIR,
    skillMarkdown: markdown,
    script,
    gateManifest,
    tokenStats,
  };
}

export { parseSkillSource, extractNodesWithLocation, classifyNodes, extractBlocks };
export { buildGraph, compressGraph, computeIRHash, computeSourceHash, serializeIR, deserializeIR };
export { evaluateTriggers };
export { generateSkillMarkdown, generateScript };
export { emitGateManifest };
export { computeTokenStats };
export { lintSkill };
export { generateEvalFixture, serializeEvalFixture };
export async function* compileStream(ir: SkillIR, targetConfig: TargetConfig): AsyncGenerator<{ block: Block; cumulativeTokens: number; spilled: boolean }> {
  const { maxTokens } = targetConfig;
  
  // Priority order: Triggers → Rules → Steps → Checks → References → Actions
  const priorityOrder: Record<string, number> = {
    Trigger: 0,
    Rule: 1,
    Step: 2,
    Check: 3,
    Reference: 4,
    Action: 5,
    Branch: 6,
    Script: 7,
    Macro: 8,
  };
  
  const sortedBlocks = [...ir.blocks].sort((a, b) => {
    const pa = priorityOrder[a.type] ?? 99;
    const pb = priorityOrder[b.type] ?? 99;
    return pa - pb;
  });
  
  let cumulativeTokens = 0;
  
  for (const block of sortedBlocks) {
    const blockTokens = countBlockTokensLocal(block);
    
    if (cumulativeTokens + blockTokens > maxTokens) {
      // Spill this block instead of emitting
      yield { block, cumulativeTokens, spilled: true };
      continue;
    }
    
    cumulativeTokens += blockTokens;
    yield { block, cumulativeTokens, spilled: false };
  }
}