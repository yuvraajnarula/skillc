export * from "./config.js";
export * from "./parse/index.js";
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
import { parseSkillSource } from "./parse/ast.js";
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

  // Assign compression tiers to blocks
  const tieredBlocks = assignCompressionTiers(compressedBlocks);

  const ir: SkillIR = {
    version: "0.1",
    meta: meta as SkillMeta,
    blocks: tieredBlocks,
    edges: compressedEdges,
    hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks: tieredBlocks, edges: compressedEdges }),
  };

  const target = options?.target || "claude";
  const maxTokens = options?.tokenBudget?.[target] ?? options?.tokenBudget?.default ??
    (target === "claude" ? 150 : target === "cursor" ? 200 : 5000);

  // Step-down compression loop
  const compressionPasses: string[] = [];
  let currentIR = ir;
  let markdown = generateSkillMarkdown(currentIR, { maxTokens });

  // Estimate token count (rough: 4 chars per token)
  const estimateTokens = (text: string) => Math.ceil(text.length / 4);

  if (estimateTokens(markdown) > maxTokens) {
    // Pass 1: Strip prose filler & collapse whitespace
    compressionPasses.push("strip-prose-filler");
    currentIR = compressIR(currentIR, { aggressive: true, preserveChecks: true, preserveReferences: true });
    markdown = generateSkillMarkdown(currentIR, { maxTokens });
  }

  if (estimateTokens(markdown) > maxTokens) {
    // Pass 2: Extract code examples >10 lines to spill files
    compressionPasses.push("extract-code-examples");
    currentIR = compressIR(currentIR, { aggressive: true, preserveChecks: true, preserveReferences: false });
    markdown = generateSkillMarkdown(currentIR, { maxTokens });
  }

  if (estimateTokens(markdown) > maxTokens) {
    // Pass 3: Summarize steps into dense checklist
    compressionPasses.push("summarize-steps");
    currentIR = compressIR(currentIR, { aggressive: true, preserveChecks: false, preserveReferences: false });
    markdown = generateSkillMarkdown(currentIR, { maxTokens });
  }

  const language = options?.scriptLanguage === "auto" ? "javascript" : options?.scriptLanguage || "javascript";
  const script = generateScript(currentIR, language, options?.maxOutputTokens);
  const gateManifest = emitGateManifest(currentIR);
  const tokenStats = computeTokenStats(currentIR);

  // Add compression metadata to token stats
  const compressionStats = {
    target,
    maxTokens,
    actualTokens: estimateTokens(markdown),
    compressionPasses,
    overBudget: estimateTokens(markdown) > maxTokens,
  };

  return {
    ir: currentIR,
    skillMarkdown: markdown,
    script,
    gateManifest,
    tokenStats,
  };
}

function assignCompressionTiers(blocks: Block[]): Block[] {
  return blocks.map((block) => {
    let tier: CompressionTier = 1;
    let strategy: "verbatim" | "distill" | "index" | "spill" = "distill";

    // Tier 0: Invariants (never compressed)
    if (block.type === "Trigger") {
      tier = 0;
      strategy = "verbatim";
    } else if (block.type === "Action") {
      tier = 0;
      strategy = "verbatim";
    } else if (block.type === "Meta" as any) {
      tier = 0;
      strategy = "verbatim";
    }

    // Tier 1: Structural distillation (Rules & Steps)
    if (block.type === "Rule" || block.type === "Step") {
      tier = 1;
      strategy = "distill";
    }

    // Tier 2: Progressive disclosure (References & Checks)
    if (block.type === "Reference" || block.type === "Check") {
      tier = 2;
      strategy = "index";
    }

    // Large references get spilled
    if (block.type === "Reference") {
      const ref = block as any;
      if (ref.summary && ref.summary.length > 200) {
        strategy = "spill";
      }
    }

    return {
      ...block,
      compression: { tier, strategy },
    };
  });
}

export { parseSkillSource, extractNodesWithLocation, classifyNodes, extractBlocks };
export { buildGraph, compressGraph, computeIRHash, computeSourceHash, serializeIR, deserializeIR };
export { evaluateTriggers };
export { generateSkillMarkdown, generateScript };
export { emitGateManifest };
export { computeTokenStats };
export { lintSkill };
export { generateEvalFixture, serializeEvalFixture };
export async function* compileStream(ir: SkillIR, targetConfig: { maxTokens: number; compressionLevel: string; spillDir: string }): AsyncGenerator<{ block: Block; cumulativeTokens: number; spilled: boolean }, void, unknown> {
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
    const blockTokens = estimateBlockTokens(block);
    
    if (cumulativeTokens + blockTokens > maxTokens) {
      // Spill this block instead of emitting
      yield { block, cumulativeTokens, spilled: true };
      continue;
    }
    
    cumulativeTokens += blockTokens;
    yield { block, cumulativeTokens, spilled: false };
  }
}

function estimateBlockTokens(block: Block): number {
  const text = JSON.stringify(block);
  return Math.ceil(text.length / 4);
}