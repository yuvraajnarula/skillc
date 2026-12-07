import type { Block, SkillIR } from "../parse/types.js";
import { buildGraph, compressGraph } from "./graph.js";

export { compressGraph } from "./graph.js";

export interface CompressionOptions {
  aggressive?: boolean;
  preserveChecks?: boolean;
  preserveReferences?: boolean;
}

export interface TierCompressionResult {
  blocks: Block[];
  edges: SkillIR["edges"];
  stats: CompressionStats;
}

export interface CompressionStats {
  passes: string[];
  originalBlocks: number;
  compressedBlocks: number;
  spilledReferences: number;
  distilledRules: number;
  distilledSteps: number;
}

export function compressIR(ir: SkillIR, options: CompressionOptions = {}): SkillIR {
  const { blocks, edges } = compressGraph(ir.blocks, ir.edges);

  let compressedBlocks = blocks;

  if (options.aggressive) {
    compressedBlocks = aggressiveCompress(blocks, options);
  }

  const newEdges = rebuildEdges(compressedBlocks, edges);

  return {
    ...ir,
    blocks: compressedBlocks,
    edges: newEdges,
    hash: "", // Will be recomputed
  };
}

export function compressWithTiers(ir: SkillIR, targetConfig: {
  maxTokens: number;
  compressionLevel: "lossless" | "structural" | "aggressive";
  spillDir: string;
}): TierCompressionResult {
  const { maxTokens, compressionLevel, spillDir } = targetConfig;

  // Tier 0 invariants stay verbatim: triggers, high-risk action guardrails (already in IR as Action blocks with risk metadata), meta.
  // Tier 1: distill Rules & Steps (strip filler, collapse bullets).
  // Tier 2: index References/Checks inline with 1-line summaries; spill heavy code blocks/schemas to refs/<hash>-<slug>.md.

  let blocks = [...ir.blocks];
  const passes: string[] = [];
  let spilledReferences = 0;
  let distilledRules = 0;
  let distilledSteps = 0;

  // Step 1: structural distillation for Rules/Steps at structural+ level
  if (compressionLevel !== "lossless") {
    const distilled = distillBlockContent(blocks);
    if (distilled.changed) {
      blocks = distilled.blocks;
      distilledRules = distilled.ruleCount;
      distilledSteps = distilled.stepCount;
      passes.push("distill-rules-steps");
    }
  }

  // Step 2: spill heavy references if over budget or aggressive
  if (compressionLevel === "aggressive" || wouldExceedBudget(blocks, maxTokens, ["Reference"])) {
    const spilled = spillHeavyReferences(blocks, spillDir);
    if (spilled.changed) {
      blocks = spilled.blocks;
      spilledReferences = spilled.count;
      passes.push("spill-references");
    }
  }

  // Step 3: if still over budget, spill large code-block-derived actions/checks that came from long fenced blocks
  if (wouldExceedBudget(blocks, maxTokens, ["Action", "Check", "Reference"])) {
    const extra = spillLongBlocks(blocks, spillDir);
    if (extra.changed) {
      blocks = extra.blocks;
      passes.push("spill-long-blocks");
    }
  }

  const edges = rebuildEdges(blocks, ir.edges);

  return {
    blocks,
    edges,
    stats: {
      passes,
      originalBlocks: ir.blocks.length,
      compressedBlocks: blocks.length,
      spilledReferences,
      distilledRules,
      distilledSteps,
    },
  };
}

function distillBlockContent(blocks: Block[]): { blocks: Block[]; changed: boolean; ruleCount: number; stepCount: number } {
  let changed = false;
  let ruleCount = 0;
  let stepCount = 0;

  const result: Block[] = blocks.map(block => {
    if (block.type === "Rule") {
      const r = block as any;
      const distilled = distillRuleText(r.text);
      if (distilled !== r.text) {
        changed = true;
        ruleCount++;
        return { ...block, text: distilled } as Block;
      }
    }

    if (block.type === "Step") {
      const s = block as any;
      const distilled = distillStepInstruction(s.instruction);
      if (distilled !== s.instruction) {
        changed = true;
        stepCount++;
        return { ...block, instruction: distilled } as Block;
      }
    }

    return block;
  });

  return { blocks: result, changed, ruleCount, stepCount };
}

function distillRuleText(text: string): string {
  // Collapse multi-paragraph filler, strip common verbose prefixes.
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return text;

  const cleaned: string[] = [];
  for (const line of lines) {
    let t = line;
    t = t.replace(/^make sure that you always\s*/i, "always ");
    t = t.replace(/^make sure to\s*/i, "");
    t = t.replace(/^please\s+/i, "");
    t = t.replace(/^remember to\s*/i, "");
    t = t.replace(/^be sure to\s*/i, "");
    t = t.replace(/^it is important to\s*/i, "");
    t = t.replace(/^you should\s*/i, "");
    t = t.replace(/^we recommend\s*/i, "");
    t = t.trim();
    if (t) cleaned.push(t);
  }

  // Collapse duplicate consecutive bullets
  const deduped: string[] = [];
  for (const line of cleaned) {
    const key = line.toLowerCase().replace(/[^\w\s]/g, " ").trim();
    const last = deduped[deduped.length - 1];
    if (deduped.length === 0 || last === undefined || last.toLowerCase().replace(/[^\w\s]/g, " ").trim() !== key) {
      deduped.push(line);
    }
  }

  return deduped.join("\n");
}

function distillStepInstruction(text: string): string {
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return text;

  const cleaned: string[] = [];
  for (const line of lines) {
    let t = line;
    t = t.replace(/^\d+[.\)\s]+/i, "");
    t = t.replace(/^\-\s+/, "");
    t = t.replace(/^\*\s+/, "");
    t = t.replace(/^step\s+/i, "");
    t = t.replace(/^then\s+/i, "");
    t = t.replace(/^next\s+/i, "");
    t = t.replace(/^finally\s+/i, "");
    t = t.replace(/^after that,?\s*/i, "");
    t = t.replace(/^once you have\s*/i, "");
    t = t.trim();
    if (t) cleaned.push(t);
  }

  return cleaned.join(" \n");
}

function wouldExceedBudget(blocks: Block[], maxTokens: number, types: string[]): boolean {
  const relevant = blocks.filter(b => types.includes(b.type));
  const tokens = relevant.reduce((sum, b) => sum + estimateBlockTokens(b), 0);
  return tokens > maxTokens;
}

function spillHeavyReferences(blocks: Block[], spillDir: string): { blocks: Block[]; changed: boolean; count: number } {
  let changed = false;
  let count = 0;

  const result: Block[] = blocks.map(block => {
    if (block.type === "Reference") {
      const r = block as any;
      const blockTokens = estimateBlockTokens(block);
      if (blockTokens > 120 && r.summary && r.summary.length > 120) {
        // Keep an inline index entry; full content goes to spill.
        changed = true;
        count++;
        const spillPath = `${spillDir}/${block.id}.md`;
        return {
          ...block,
          summary: r.summary.slice(0, 120) + "…",
          loadTrigger: "on-demand",
          compression: {
            tier: 2,
            strategy: "spill",
            spillPath,
          },
        } as Block;
      }
    }
    return block;
  });

  return { blocks: result, changed, count };
}

function spillLongBlocks(blocks: Block[], spillDir: string): { blocks: Block[]; changed: boolean } {
  let changed = false;

  const result: Block[] = blocks.map(block => {
    const blockTokens = estimateBlockTokens(block);
    if (blockTokens > 200 && (block.type === "Action" || block.type === "Check" || block.type === "Reference")) {
      const b = block as any;
      if (b.summary && b.summary.length > 100) {
        changed = true;
        return {
          ...block,
          summary: b.summary.slice(0, 100) + "…",
          compression: {
            tier: 2,
            strategy: "spill",
            spillPath: `${spillDir}/${block.id}.md`,
          },
        } as Block;
      }
    }
    return block;
  });

  return { blocks: result, changed };
}

function estimateBlockTokens(block: Block): number {
  try {
    const text = JSON.stringify(block);
    return Math.ceil(text.length / 4);
  } catch {
    return JSON.stringify(block).length / 4;
  }
}

function aggressiveCompress(blocks: Block[], options: CompressionOptions): Block[] {
  const result: Block[] = [];
  const seenRules = new Map<string, Block>();

  for (const block of blocks) {
    if (block.type === "Rule" && !options.preserveChecks) {
      const key = normalizeRuleText((block as any).text);
      if (seenRules.has(key)) {
        continue;
      }
      seenRules.set(key, block);
    }

    if (block.type === "Reference" && !options.preserveReferences) {
      const refBlock = block as any;
      if (refBlock.summary.length > 200) {
        result.push({
          ...block,
          summary: refBlock.summary.slice(0, 200) + "...",
        });
        continue;
      }
    }

    result.push(block);
  }

  return result;
}

function normalizeRuleText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

function rebuildEdges(blocks: Block[], originalEdges: Array<{ from: string; to: string; type: string }>): Array<{ from: string; to: string; type: "seq" | "dep" | "onFail" | "onSuccess" }> {
  const blockIds = new Set(blocks.map(b => b.id));
  return originalEdges
    .filter(e => blockIds.has(e.from) && blockIds.has(e.to))
    .map(e => ({ ...e, type: e.type as "seq" | "dep" | "onFail" | "onSuccess" }));
}

export function promoteToReferences(blocks: Block[], threshold: number = 500): Block[] {
  return blocks.map(block => {
    if (block.type === "Rule") {
      const ruleBlock = block as any;
      if (ruleBlock.text.length > threshold) {
        return {
          ...block,
          type: "Reference",
          path: `references/${block.id}.md`,
          summary: ruleBlock.text.slice(0, 200),
          loadTrigger: "on-demand" as const,
        };
      }
    }
    return block;
  });
}