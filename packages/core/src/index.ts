export * from "./parse/index.js";
export * from "./validate/index.js";
export * from "./emit/skill/index.js";
export * from "./emit/policy/index.js";
export * from "./stats/index.js";
export * from "./analyzer/tokenizer.js";

import type { SkillIR, SkillMeta, Block } from "./parse/types.js";
import { parseSkillSource } from "./parse/ast.js";
import { extractNodesWithLocation } from "./parse/ast.js";
import { classifyNodes } from "./parse/classifier.js";
import { extractBlocks } from "./parse/classifier.js";
import { buildGraph } from "./validate/graph.js";
import { compressGraph } from "./validate/graph.js";
import { computeIRHash } from "./validate/graph.js";
import { computeSourceHash } from "./validate/graph.js";
import { serializeIR } from "./validate/graph.js";
import { deserializeIR } from "./validate/graph.js";
import { evaluateTriggers } from "./analyzer/tokenizer.js";
import { generateSkillMarkdown } from "./emit/skill/prose-minifier.js";
import { generateScript } from "./emit/skill/script-synth.js";
import { emitGateManifest, type GateManifest } from "./emit/policy/index.js";
import { computeTokenStats, type TokenStats } from "./stats/index.js";

export interface CompileResult {
  ir: SkillIR;
  skillMarkdown: string;
  script: string;
  gateManifest: GateManifest;
  tokenStats: TokenStats;
}

export async function parseSkill(source: string): Promise<{
  meta: SkillMeta;
  ast: any;
  contentLines: string[];
}> {
  return parseSkillSource(source);
}

export function lintSkill(ir: SkillIR): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!ir.meta.name) errors.push("Missing required field: name");
  if (!ir.meta.description) errors.push("Missing required field: description");
  if (ir.meta.description && ir.meta.description.length > 500) {
    warnings.push("Description exceeds 500 chars (may affect trigger matching)");
  }

  const triggers = ir.blocks.filter((b) => b.type === "Trigger");
  if (triggers.length === 0) {
    warnings.push("No Trigger blocks found - skill may not activate");
  }

  if (ir.meta.description) {
    const desc = ir.meta.description.toLowerCase();
    const genericWords = ["code", "review", "analyze", "check", "process", "handle", "manage", "work with", "help with", "assist with"];
    const vagueCount = genericWords.filter((w) => desc.includes(w)).length;
    if (vagueCount >= 3 || (ir.meta.description.length < 30 && vagueCount >= 1)) {
      warnings.push("Description uses many generic terms - may reduce LLM routing precision");
    }

    const triggerPhrases = triggers.flatMap((t) => (t as any).phrases).map((p: string) => p.toLowerCase());
    const descWords = desc.split(/\s+/).filter((w: string) => w.length > 3);
    const phraseWords = triggerPhrases.flatMap((p: string) => p.split(/\s+/).filter((w: string) => w.length > 3));
    const overlap = descWords.filter((w: string) => phraseWords.includes(w)).length;
    if (overlap > 5) {
      warnings.push("High keyword overlap between description and trigger phrases - consider diversifying");
    }
  }

  const rules = ir.blocks.filter((b) => b.type === "Rule");
  const checks = ir.blocks.filter((b) => b.type === "Check");

  const ruleTokens = rules.reduce((sum, r) => sum + (r as any).text.length, 0);
  if (ruleTokens > 2000) {
    warnings.push(`Rules section large (${ruleTokens} chars) - consider progressive disclosure`);
  }

  for (const check of checks) {
    const c = check as any;
    if (c.kind === "exit" && !c.params.command) {
      errors.push(`Check ${c.id}: exit kind requires command param`);
    }
  }

  return { errors, warnings };
}

export function compileSkill(source: string, options?: { scriptLanguage?: "javascript" | "python" | "auto"; maxOutputTokens?: number }): CompileResult {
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

  const skillMarkdown = generateSkillMarkdown(ir, { maxTokens: 150 });
  const language = options?.scriptLanguage === "auto" ? "javascript" : options?.scriptLanguage || "javascript";
  const script = generateScript(ir, language, options?.maxOutputTokens);
  const gateManifest = emitGateManifest(ir);
  const tokenStats = computeTokenStats(ir);

  return { ir, skillMarkdown, script, gateManifest, tokenStats };
}

export { parseSkillSource, extractNodesWithLocation, classifyNodes, extractBlocks };
export { buildGraph, compressGraph, computeIRHash, computeSourceHash };
export { serializeIR, deserializeIR };
export { evaluateTriggers };
export { generateSkillMarkdown, generateScript };
export { emitGateManifest };
export { computeTokenStats };