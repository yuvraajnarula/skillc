import type { Block, Edge, SkillIR, SkillMeta } from "../parse/types.js";
import { createHash } from "crypto";

export function buildGraph(blocks: Block[]): Edge[] {
  const edges: Edge[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block) continue;
    const prevBlock = blocks[i - 1];

    if (block.type === "Trigger") {
      continue;
    }

    if (prevBlock) {
      if (prevBlock.type === "Step" && block.type === "Step") {
        edges.push({ from: prevBlock.id, to: block.id, type: "seq" });
      } else if (prevBlock.type === "Check" && (block.type === "Step" || block.type === "Action")) {
        edges.push({ from: prevBlock.id, to: block.id, type: "onSuccess" });
        edges.push({ from: prevBlock.id, to: block.id, type: "onFail" });
      } else if (block.type === "Step" || block.type === "Action" || block.type === "Check") {
        edges.push({ from: prevBlock.id, to: block.id, type: "seq" });
      }
    }

    if (block.type === "Branch") {
      const branchBlock = block as any;
      for (const thenId of branchBlock.thenBlocks) {
        edges.push({ from: block.id, to: thenId, type: "onSuccess" });
      }
      for (const elseId of branchBlock.elseBlocks || []) {
        edges.push({ from: block.id, to: elseId, type: "onFail" });
      }
    }
  }

  return edges;
}

export function detectMotifs(blocks: Block[]): Map<string, string[]> {
  const motifs = new Map<string, string[]>();
  const signatures = new Map<string, string[]>();

  for (const block of blocks) {
    const sig = computeBlockSignature(block);
    if (!signatures.has(sig)) {
      signatures.set(sig, []);
    }
    signatures.get(sig)!.push(block.id);
  }

  for (const [sig, ids] of signatures) {
    if (ids.length > 1) {
      motifs.set(sig, ids);
    }
  }

  return motifs;
}

function computeBlockSignature(block: Block): string {
  switch (block.type) {
    case "Check": {
      const c = block as any;
      const canonicalParams = canonicalize(c.params);
      return `Check:${c.kind}:${JSON.stringify(canonicalParams)}:${c.onFail}`;
    }
    case "Action": {
      const a = block as any;
      const canonicalEnv = a.env ? canonicalize(a.env) : {};
      return `Action:${a.command}:${a.args.join(" ")}:${JSON.stringify(canonicalEnv)}:${a.shell ?? false}:${a.cwd ?? ""}`;
    }
    case "Rule": {
      const r = block as any;
      return `Rule:${r.priority}:${r.category ?? "general"}:${r.text}`;
    }
    default:
      return `${block.type}:${block.id}`;
  }
}

export function compressGraph(blocks: Block[], edges: Edge[]): { blocks: Block[]; edges: Edge[] } {
  const motifs = detectMotifs(blocks);
  const toRemove = new Set<string>();
  const replacementMap = new Map<string, string>();

  for (const [sig, ids] of motifs) {
    if (ids.length <= 1) continue;
    const representative = ids[0];
    if (!representative) continue;
    for (let i = 1; i < ids.length; i++) {
      const id = ids[i];
      if (!id) continue;
      toRemove.add(id);
      replacementMap.set(id, representative);
    }
  }

  const newBlocks = blocks.filter(b => !toRemove.has(b.id));
  const newEdges = edges
    .map(e => {
      const from = replacementMap.get(e.from);
      const to = replacementMap.get(e.to);
      const resolvedFrom = from !== undefined ? from : e.from;
      const resolvedTo = to !== undefined ? to : e.to;
      return {
        from: resolvedFrom,
        to: resolvedTo,
        type: e.type,
      };
    })
    .filter(e => e.from !== e.to);

  const uniqueEdges = Array.from(
    new Map(newEdges.map(e => [`${e.from}-${e.to}-${e.type}`, e])).values()
  );

  return { blocks: newBlocks, edges: uniqueEdges };
}

export function computeIRHash(ir: Pick<SkillIR, "version" | "meta" | "blocks" | "edges" | "contracts">): string {
  const hash = createHash("sha256");
  const canonical = JSON.stringify(canonicalize({
    version: ir.version,
    meta: ir.meta,
    blocks: ir.blocks,
    edges: ir.edges,
    contracts: ir.contracts,
  }));
  hash.update(canonical);
  return hash.digest("hex").slice(0, 16);
}

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.keys(record).sort().reduce<Record<string, unknown>>((result, key) => {
      result[key] = canonicalize(record[key]);
      return result;
    }, {});
  }
  return value;
}

export function computeSourceHash(source: string): string {
  const hash = createHash("sha256");
  hash.update(source);
  return hash.digest("hex").slice(0, 16);
}

export function serializeIR(ir: SkillIR): string {
  return JSON.stringify(ir, null, 2);
}

export function deserializeIR(json: string): SkillIR {
  return JSON.parse(json);
}