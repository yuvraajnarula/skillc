import type { Block, SkillIR } from "../parse/types.js";
import { buildGraph, compressGraph } from "./graph.js";

export { compressGraph } from "./graph.js";

export interface CompressionOptions {
  aggressive?: boolean;
  preserveChecks?: boolean;
  preserveReferences?: boolean;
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