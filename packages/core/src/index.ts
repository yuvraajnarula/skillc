export * from "./parse/index.js";
export * from "./validate/index.js";
export * from "./emit/skill/index.js";
export * from "./emit/policy/index.js";
export * from "./stats/index.js";
export * from "./analyzer/tokenizer.js";
export type { TokenBudgetConfig, MinifyOptions, SectionPriority } from "./emit/skill/prose-minifier.js";
export type { EmitOptions } from "./emit/skill/claude.js";
export type { CompileResult, CompileOptions, EvalFixture } from "./parse/types.js";

import type { SkillIR, SkillMeta, Block, ClassifiedBlock, CompileResult, CompileOptions, EvalFixture } from "./parse/types.js";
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
import { minifyProse, minifyProseStream } from "./emit/skill/prose-minifier.js";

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
  const maxTokens = options?.tokenBudget?.[target] ?? options?.tokenBudget?.default ?? 
    (target === "claude" ? 150 : target === "cursor" ? 200 : 5000);
  
  const skillMarkdown = generateSkillMarkdown(ir, { maxTokens });
  const language = options?.scriptLanguage === "auto" ? "javascript" : options?.scriptLanguage || "javascript";
  const script = generateScript(ir, language, options?.maxOutputTokens);
  const gateManifest = emitGateManifest(ir);
  const tokenStats = computeTokenStats(ir);

  return { ir, skillMarkdown, script, gateManifest, tokenStats };
}

export { parseSkillSource, extractNodesWithLocation, classifyNodes, extractBlocks };
export { buildGraph, compressGraph, computeIRHash, computeSourceHash, serializeIR, deserializeIR };
export { evaluateTriggers };
export { generateSkillMarkdown, generateScript };
export { emitGateManifest };
export { computeTokenStats };
export { lintSkill };
export { generateEvalFixture, serializeEvalFixture };
export { minifyProse, minifyProseStream };