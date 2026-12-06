import type { SkillMeta, TokenBudgetConfig } from "@skillc/core";
import { parseSkillSource, extractNodesWithLocation, classifyNodes, extractBlocks } from "@skillc/core";
import { buildGraph, compressGraph, computeIRHash, computeSourceHash } from "@skillc/core";
import { lintSkill, compileSkill, type CompileResult } from "@skillc/core";

export interface ScaffoldOptions {
  name: string;
  description: string;
  triggers?: string[];
  globs?: string[];
  rules?: string[];
  steps?: string[];
  checks?: string[];
  actions?: string[];
  references?: string[];
}

export function scaffoldSkill(options: ScaffoldOptions): string {
  const frontmatter = {
    name: options.name,
    description: options.description,
    version: "1.0.0",
    globs: options.globs || [],
    alwaysApply: false,
  };

  const yaml = Object.entries(frontmatter)
    .map(([k, v]) => {
      if (Array.isArray(v)) {
        return `${k}:\n${v.map((item) => `  - ${JSON.stringify(item)}`).join("\n")}`;
      }
      return `${k}: ${JSON.stringify(v)}`;
    })
    .join("\n");

  const sections: string[] = [];

  if (options.triggers && options.triggers.length > 0) {
    sections.push("## Triggers");
    sections.push(`phrase: ${options.triggers.map((t) => JSON.stringify(t)).join(", ")}`);
    if (options.globs && options.globs.length > 0) {
      sections.push(`globs: ${options.globs.join(", ")}`);
    }
    sections.push("");
  }

  if (options.rules && options.rules.length > 0) {
    sections.push("## Rules");
    for (const rule of options.rules) {
      sections.push(`- ${rule}`);
    }
    sections.push("");
  }

  if (options.steps && options.steps.length > 0) {
    sections.push("## Steps");
    for (const step of options.steps) {
      sections.push(`- ${step}`);
    }
    sections.push("");
  }

  if (options.checks && options.checks.length > 0) {
    sections.push("## Checks");
    for (const check of options.checks) {
      sections.push(`- ${check}`);
    }
    sections.push("");
  }

  if (options.actions && options.actions.length > 0) {
    sections.push("## Actions");
    for (const action of options.actions) {
      sections.push(`\`\`\`bash\n${action}\n\`\`\``);
    }
    sections.push("");
  }

  if (options.references && options.references.length > 0) {
    sections.push("## References");
    for (const ref of options.references) {
      sections.push(`- ${ref}`);
    }
    sections.push("");
  }

  return `---\n${yaml}\n---\n\n# ${options.name}\n\n${sections.join("\n")}`;
}

export async function validateSkillSource(source: string): Promise<{ valid: boolean; errors: string[]; warnings: string[] }> {
  const { meta, ast, contentLines } = parseSkillSource(source);
  const nodes = extractNodesWithLocation(ast, source);
  const classifiedBlocks = classifyNodes(nodes, meta);
  const blocks = extractBlocks(classifiedBlocks);
  const edges = buildGraph(blocks);
  const { blocks: compressedBlocks, edges: compressedEdges } = compressGraph(blocks, edges);

  const ir = {
    version: "0.1" as const,
    meta: meta as SkillMeta,
    blocks: compressedBlocks,
    edges: compressedEdges,
    hash: computeIRHash({ version: "0.1" as const, meta: meta as SkillMeta, blocks: compressedBlocks, edges: compressedEdges }),
  };

  const { errors, warnings } = lintSkill(ir);
  return { valid: errors.length === 0, errors, warnings };
}

export async function compileSkillSource(source: string, options?: { scriptLanguage?: "javascript" | "python" | "auto"; maxOutputTokens?: number; tokenBudget?: TokenBudgetConfig; target?: "claude" | "cursor" | "markdown" }): Promise<CompileResult> {
  return compileSkill(source, options);
}

export function importFromRunbook(runbookPath: string, content: string): ScaffoldOptions {
  const lines = content.split("\n");
  const name = runbookPath.split("/").pop()?.replace(/\.md$/, "") || "imported-skill";
  const description = lines.find((l) => l.startsWith("# "))?.slice(2) || "Imported from runbook";

  const triggers: string[] = [];
  const rules: string[] = [];
  const steps: string[] = [];
  const checks: string[] = [];
  const actions: string[] = [];
  const references: string[] = [];

  let currentSection = "";

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("## ")) {
      currentSection = trimmed.slice(3).toLowerCase();
      continue;
    }
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      const item = trimmed.slice(2).trim();
      switch (currentSection) {
        case "triggers":
          triggers.push(item);
          break;
        case "rules":
          rules.push(item);
          break;
        case "steps":
          steps.push(item);
          break;
        case "checks":
          checks.push(item);
          break;
        case "references":
          references.push(item);
          break;
      }
    }
    if (trimmed.startsWith("```bash") || trimmed.startsWith("```sh") || trimmed.startsWith("```shell")) {
      currentSection = "actions";
      continue;
    }
    if (trimmed === "```") {
      currentSection = "";
      continue;
    }
    if (currentSection === "actions" && trimmed) {
      actions.push(trimmed);
    }
  }

  return { name, description, triggers, rules, steps, checks, actions, references };
}