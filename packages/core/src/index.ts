export * from "./parse/index.js";
export * from "./validate/index.js";
export * from "./emit/skill/index.js";
export * from "./emit/policy/index.js";
export * from "./stats/index.js";
export * from "./analyzer/tokenizer.js";

import type { SkillIR, SkillMeta, Block, ClassifiedBlock } from "./parse/types.js";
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

interface EvalFixture {
  skillName: string;
  irHash: string;
  triggers: Array<{
    phrases: string[];
    globs: string[];
    negativePhrases?: string[];
  }>;
  testCases: {
    positive: Array<{ prompt: string; expectedActive: true }>;
    negative: Array<{ prompt: string; expectedActive: false }>;
    files: Array<{ path: string; expectedMatch: boolean }>;
  };
}

export async function parseSkill(source: string): Promise<{
  meta: SkillMeta;
  ast: any;
  contentLines: string[];
}> {
  return parseSkillSource(source);
}

export function lintSkill(ir: SkillIR, classifiedBlocks?: ClassifiedBlock[]): { errors: string[]; warnings: string[] } {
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

  // Fallback classification warnings
  if (classifiedBlocks) {
    const fallbacks = classifiedBlocks.filter(c => c.fallbackReason);
    for (const fb of fallbacks) {
      warnings.push(`Block ${fb.block.id} (${fb.block.type}): classified via fallback - ${fb.fallbackReason}`);
    }
  }

  // Trigger quality checks
  for (const trigger of triggers) {
    const t = trigger as any;
    
    // Check for generic trigger phrases
    const genericTriggerWords = ["help", "assist", "support", "work with", "handle", "process", "do", "make", "create", "build", "run", "execute", "code", "review", "check", "analyze", "fix", "debug", "test", "deploy"];
    for (const phrase of t.phrases) {
      const words = phrase.toLowerCase().split(/\s+/);
      const genericCount = words.filter((w: string) => genericTriggerWords.includes(w)).length;
      if (genericCount >= 2 || (words.length <= 3 && genericCount >= 1)) {
        warnings.push(`Trigger phrase "${phrase}" is generic - consider more specific phrasing for precise LLM routing`);
      }
    }

    // Check for missing negative examples
    if (!t.negativePhrases || t.negativePhrases.length === 0) {
      warnings.push(`Trigger block ${t.id}: no negative phrases defined - add --negative-prompts examples to prevent false activations`);
    }

    // Check for overlapping globs
    if (t.globs.length > 1) {
      for (let i = 0; i < t.globs.length; i++) {
        for (let j = i + 1; j < t.globs.length; j++) {
          if (globsOverlap(t.globs[i], t.globs[j])) {
            warnings.push(`Trigger block ${t.id}: globs "${t.globs[i]}" and "${t.globs[j]}" overlap - consider consolidating`);
          }
        }
      }
    }
  }

  // Cross-skill trigger overlap detection (would need skill registry, warn for now)
  if (triggers.length > 1) {
    for (let i = 0; i < triggers.length; i++) {
      for (let j = i + 1; j < triggers.length; j++) {
        const t1 = triggers[i] as any;
        const t2 = triggers[j] as any;
        const phraseOverlap = t1.phrases.filter((p1: string) => t2.phrases.includes(p1)).length;
        if (phraseOverlap > 0) {
          warnings.push(`Multiple triggers share identical phrases: ${t1.phrases.filter((p: string) => t2.phrases.includes(p)).join(", ")}`);
        }
        const globOverlap = t1.globs.filter((g1: string) => t2.globs.includes(g1)).length;
        if (globOverlap > 0) {
          warnings.push(`Multiple triggers share identical globs: ${t1.globs.filter((g: string) => t2.globs.includes(g)).join(", ")}`);
        }
      }
    }
  }

  // Risky command detection in actions
  const actions = ir.blocks.filter((b) => b.type === "Action") as any[];
  for (const action of actions) {
    const cmd = action.command.toLowerCase();
    const args = action.args?.join(" ").toLowerCase() || "";
    const fullCmd = `${cmd} ${args}`;
    
    const highRiskPatterns = [
      { pattern: /rm\s+-rf/, message: "Recursive force delete (rm -rf)" },
      { pattern: /git\s+push\s+.*--force/, message: "Git force push" },
      { pattern: /git\s+push\s+.*-f\b/, message: "Git force push (short)" },
      { pattern: /git\s+reset\s+--hard/, message: "Git hard reset" },
      { pattern: /docker\s+rm\s+.*-f/, message: "Docker force remove" },
      { pattern: /kubectl\s+delete/, message: "Kubernetes resource deletion" },
      { pattern: /terraform\s+destroy/, message: "Terraform destroy" },
      { pattern: /npm\s+unpublish/, message: "NPM unpublish" },
      { pattern: /drop\s+table/i, message: "SQL DROP TABLE" },
      { pattern: /delete\s+from/i, message: "SQL DELETE FROM" },
      { pattern: /truncate\s+table/i, message: "SQL TRUNCATE TABLE" },
      { pattern: /dd\s+if=/, message: "Disk copy (dd) - can destroy data" },
      { pattern: /mkfs/, message: "Filesystem creation (mkfs)" },
      { pattern: /fdisk/, message: "Disk partitioning (fdisk)" },
      { pattern: /parted/, message: "Disk partitioning (parted)" },
      { pattern: /shutdown|reboot|poweroff|halt/, message: "System shutdown/reboot" },
    ];

    const mediumRiskPatterns = [
      { pattern: /git\s+commit/, message: "Git commit" },
      { pattern: /git\s+merge/, message: "Git merge" },
      { pattern: /git\s+rebase/, message: "Git rebase" },
      { pattern: /npm\s+publish/, message: "NPM publish" },
      { pattern: /npm\s+install/, message: "NPM install" },
      { pattern: /pip\s+install/, message: "Pip install" },
      { pattern: /docker\s+build/, message: "Docker build" },
      { pattern: /docker\s+run/, message: "Docker run" },
      { pattern: /kubectl\s+apply/, message: "Kubernetes apply" },
      { pattern: /terraform\s+apply/, message: "Terraform apply" },
      { pattern: /ansible\s+playbook/, message: "Ansible playbook" },
      { pattern: /make\s+install/, message: "Make install" },
      { pattern: /cp\s+/, message: "File copy (cp)" },
      { pattern: /mv\s+/, message: "File move/rename (mv)" },
      { pattern: /chmod\s+/, message: "Permission change (chmod)" },
      { pattern: /chown\s+/, message: "Ownership change (chown)" },
      { pattern: /systemctl\s+(start|stop|restart|enable|disable)/, message: "Systemd service control" },
      { pattern: /service\s+/, message: "Service control" },
      { pattern: /npm\s+run\s+(build|deploy|release|publish)/, message: "NPM lifecycle script" },
    ];

    for (const { pattern, message } of highRiskPatterns) {
      if (pattern.test(fullCmd)) {
        warnings.push(`Action ${action.id}: HIGH RISK - ${message}: ${action.command} ${action.args.join(" ")}`);
      }
    }

    for (const { pattern, message } of mediumRiskPatterns) {
      if (pattern.test(fullCmd)) {
        warnings.push(`Action ${action.id}: medium risk - ${message}: ${action.command} ${action.args.join(" ")}`);
      }
    }

    // Check for pipe-to-shell patterns
    if (fullCmd.includes("curl") && fullCmd.includes("|") && (fullCmd.includes("sh") || fullCmd.includes("bash"))) {
      warnings.push(`Action ${action.id}: HIGH RISK - Pipe to shell detected (curl ... | sh/bash)`);
    }
    if (fullCmd.includes("wget") && fullCmd.includes("|") && (fullCmd.includes("sh") || fullCmd.includes("bash"))) {
      warnings.push(`Action ${action.id}: HIGH RISK - Pipe to shell detected (wget ... | sh/bash)`);
    }
  }

  return { errors, warnings };
}

function globsOverlap(glob1: string, glob2: string): boolean {
  // Simple overlap detection - check if one glob is a subset of another
  // This is a basic heuristic; more sophisticated matching could be added
  if (glob1 === glob2) return true;
  if (glob1.includes("**") && glob2.includes("**")) {
    // Both are recursive - likely overlap
    const base1 = glob1.replace(/\*\*/g, "").replace(/\*/g, "");
    const base2 = glob2.replace(/\*\*/g, "").replace(/\*/g, "");
    if (base1 && base2 && (base1.startsWith(base2) || base2.startsWith(base1))) return true;
  }
  return false;
}

function generateEvalFixture(ir: SkillIR, options?: {
  positivePrompts?: string[];
  negativePrompts?: string[];
  filePaths?: string[];
}): EvalFixture {
  const triggers = ir.blocks.filter((b) => b.type === "Trigger") as any[];
  
  return {
    skillName: ir.meta.name,
    irHash: ir.hash,
    triggers: triggers.map(t => ({
      phrases: t.phrases ?? [],
      globs: t.globs ?? [],
      negativePhrases: t.negativePhrases ?? [],
    })),
    testCases: {
      positive: (options?.positivePrompts ?? []).map(prompt => ({ prompt, expectedActive: true })),
      negative: (options?.negativePrompts ?? []).map(prompt => ({ prompt, expectedActive: false })),
      files: (options?.filePaths ?? []).map(path => ({ path, expectedMatch: true })),
    },
  };
}

function serializeEvalFixture(fixture: EvalFixture): string {
  return JSON.stringify(fixture, null, 2);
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
export { generateEvalFixture, serializeEvalFixture, type EvalFixture };