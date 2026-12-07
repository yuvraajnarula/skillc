import type { SkillIR, Block, RuleBlock, StepBlock, TriggerBlock, ReferenceBlock } from "../../parse/types.js";

export interface MinifyOptions {
  maxTokens?: number;
  includeTriggers?: boolean;
  includeRules?: boolean;
  includeSteps?: boolean;
  includeReferences?: boolean;
  onTokenCount?: (count: number) => void;
  priorityThreshold?: number;
  compressionLevel?: "lossless" | "structural" | "aggressive";
  spillDir?: string;
}

export interface TokenBudgetConfig {
  claude?: number;
  cursor?: number;
  markdown?: number;
  default?: number;
}

export interface SectionPriority {
  type: "Trigger" | "Rule" | "Step" | "Check" | "Action" | "Reference" | "Script" | "Macro";
  priority: number;
  include: boolean;
}

export interface MinifyStats {
  tokenCount: number;
  sections: { type: string; included: boolean; tokens: number }[];
  spilledReferences: { id: string; path: string }[];
}

export function minifyProse(ir: SkillIR, options: MinifyOptions = {}): string {
  const {
    maxTokens = 150,
    includeTriggers = true,
    includeRules = true,
    includeSteps = true,
    includeReferences = true,
    onTokenCount,
    priorityThreshold = 0,
    compressionLevel = "lossless",
    spillDir = "refs",
  } = options;

  const parts: string[] = [];
  let tokenCount = 0;
  const stats: MinifyStats = { tokenCount: 0, sections: [], spilledReferences: [] };

  const triggers = ir.blocks.filter(b => b.type === "Trigger") as TriggerBlock[];
  const rules = ir.blocks.filter(b => b.type === "Rule") as RuleBlock[];
  const steps = ir.blocks.filter(b => b.type === "Step") as StepBlock[];
  const references = ir.blocks.filter(b => b.type === "Reference") as ReferenceBlock[];
  const checks = ir.blocks.filter(b => b.type === "Check");

  const sectionConfigs: SectionPriority[] = [
    { type: "Trigger", priority: 10, include: includeTriggers },
    { type: "Rule", priority: 8, include: includeRules },
    { type: "Step", priority: 6, include: includeSteps },
    { type: "Reference", priority: 2, include: includeReferences },
  ];

  const activeSections = sectionConfigs.filter(s => s.include && s.priority >= priorityThreshold);

  for (const section of activeSections) {
    if (tokenCount >= maxTokens) break;

    switch (section.type) {
      case "Trigger": {
        if (triggers.length === 0) break;
        const triggerSection = renderTriggers(triggers);
        const triggerTokens = estimateTokens(triggerSection);
        if (tokenCount + triggerTokens <= maxTokens) {
          parts.push(triggerSection);
          tokenCount += triggerTokens;
          stats.sections.push({ type: "Trigger", included: true, tokens: triggerTokens });
          onTokenCount?.(tokenCount);
        } else {
          stats.sections.push({ type: "Trigger", included: false, tokens: triggerTokens });
        }
        break;
      }
      case "Rule": {
        if (rules.length === 0) break;
        const sortedRules = [...rules].sort((a, b) => a.priority - b.priority);
        const ruleLines: string[] = [];
        for (const rule of sortedRules) {
          if (tokenCount >= maxTokens) break;
          const ruleText = `- ${rule.text}`;
          const ruleTokens = estimateTokens(ruleText);
          if (tokenCount + ruleTokens <= maxTokens) {
            ruleLines.push(ruleText);
            tokenCount += ruleTokens;
          } else {
            // Structural distillation: emit a dense summary for remaining rules
            const remaining = sortedRules.slice(sortedRules.indexOf(rule));
            const denseSummary = renderRuleIndex(remaining);
            const denseTokens = estimateTokens(denseSummary);
            if (tokenCount + denseTokens <= maxTokens) {
              ruleLines.push(denseSummary);
              tokenCount += denseTokens;
            }
            break;
          }
        }
        if (ruleLines.length > 0) {
          parts.push(...ruleLines);
          const lastPart = parts[parts.length - 1];
          stats.sections.push({ type: "Rule", included: true, tokens: lastPart ? tokenCount - estimateTokens(lastPart) : tokenCount });
          onTokenCount?.(tokenCount);
        } else {
          stats.sections.push({ type: "Rule", included: false, tokens: 0 });
        }
        break;
      }
      case "Step": {
        if (steps.length === 0) break;
        const sortedSteps = [...steps].sort((a, b) => a.order - b.order);
        const stepLines: string[] = [];
        stepLines.push("");
        stepLines.push("## Procedure");
        tokenCount += estimateTokens("\n## Procedure\n");
        onTokenCount?.(tokenCount);
        for (const step of sortedSteps) {
          if (tokenCount >= maxTokens) break;
          const stepText = `${step.order + 1}. ${step.instruction}`;
          const stepTokens = estimateTokens(stepText);
          if (tokenCount + stepTokens <= maxTokens) {
            stepLines.push(stepText);
            tokenCount += stepTokens;
          } else {
            const remaining = sortedSteps.slice(sortedSteps.indexOf(step));
            const denseSummary = renderStepIndex(remaining);
            const denseTokens = estimateTokens(denseSummary);
            if (tokenCount + denseTokens <= maxTokens) {
              stepLines.push(denseSummary);
              tokenCount += denseTokens;
            }
            break;
          }
        }
        if (stepLines.length > 0) {
          parts.push(...stepLines);
          stats.sections.push({ type: "Step", included: true, tokens: 0 });
          onTokenCount?.(tokenCount);
        } else {
          stats.sections.push({ type: "Step", included: false, tokens: 0 });
        }
        break;
      }
      case "Reference": {
        if (references.length === 0) break;
        parts.push("");
        parts.push("## References");
        tokenCount += estimateTokens("\n## References\n");
        onTokenCount?.(tokenCount);

        // Emit a structural index of references, not blind truncation
        const refIndex = renderReferenceIndex(references, maxTokens - tokenCount, spillDir);
        parts.push(refIndex.body);
        tokenCount += refIndex.tokensUsed;
        stats.spilledReferences = refIndex.spilled;
        stats.sections.push({ type: "Reference", included: true, tokens: refIndex.tokensUsed });
        onTokenCount?.(tokenCount);
        break;
      }
    }
  }

  stats.tokenCount = tokenCount;
  return parts.join("\n");
}

export async function* minifyProseStream(ir: SkillIR, options: MinifyOptions = {}): AsyncGenerator<{ chunk: string; tokenCount: number; stats: MinifyStats }> {
  const {
    maxTokens = 150,
    includeTriggers = true,
    includeRules = true,
    includeSteps = true,
    includeReferences = true,
    onTokenCount,
    priorityThreshold = 0,
    compressionLevel = "lossless",
    spillDir = "refs",
  } = options;

  let tokenCount = 0;
  const stats: MinifyStats = { tokenCount: 0, sections: [], spilledReferences: [] };

  const triggers = ir.blocks.filter(b => b.type === "Trigger") as TriggerBlock[];
  const rules = ir.blocks.filter(b => b.type === "Rule") as RuleBlock[];
  const steps = ir.blocks.filter(b => b.type === "Step") as StepBlock[];
  const references = ir.blocks.filter(b => b.type === "Reference") as ReferenceBlock[];

  const sectionConfigs: SectionPriority[] = [
    { type: "Trigger", priority: 10, include: includeTriggers },
    { type: "Rule", priority: 8, include: includeRules },
    { type: "Step", priority: 6, include: includeSteps },
    { type: "Reference", priority: 2, include: includeReferences },
  ];

  const activeSections = sectionConfigs.filter(s => s.include && s.priority >= priorityThreshold);

  for (const section of activeSections) {
    if (tokenCount >= maxTokens) break;

    switch (section.type) {
      case "Trigger": {
        if (triggers.length === 0) break;
        const triggerSection = renderTriggers(triggers);
        const triggerTokens = estimateTokens(triggerSection);
        if (tokenCount + triggerTokens <= maxTokens) {
          yield { chunk: triggerSection, tokenCount: tokenCount + triggerTokens, stats };
          tokenCount += triggerTokens;
          stats.sections.push({ type: "Trigger", included: true, tokens: triggerTokens });
          onTokenCount?.(tokenCount);
        } else {
          stats.sections.push({ type: "Trigger", included: false, tokens: triggerTokens });
        }
        break;
      }
      case "Rule": {
        if (rules.length === 0) break;
        const sortedRules = [...rules].sort((a, b) => a.priority - b.priority);
        const ruleLines: string[] = [];
        for (const rule of sortedRules) {
          if (tokenCount >= maxTokens) break;
          const ruleText = `- ${rule.text}`;
          const ruleTokens = estimateTokens(ruleText);
          if (tokenCount + ruleTokens <= maxTokens) {
            ruleLines.push(ruleText);
            tokenCount += ruleTokens;
          } else {
            const remaining = sortedRules.slice(sortedRules.indexOf(rule));
            const denseSummary = renderRuleIndex(remaining);
            const denseTokens = estimateTokens(denseSummary);
            if (tokenCount + denseTokens <= maxTokens) {
              ruleLines.push(denseSummary);
              tokenCount += denseTokens;
            }
            break;
          }
        }
        if (ruleLines.length > 0) {
          yield { chunk: ruleLines.join("\n"), tokenCount, stats };
          stats.sections.push({ type: "Rule", included: true, tokens: 0 });
          onTokenCount?.(tokenCount);
        } else {
          stats.sections.push({ type: "Rule", included: false, tokens: 0 });
        }
        break;
      }
      case "Step": {
        if (steps.length === 0) break;
        const sortedSteps = [...steps].sort((a, b) => a.order - b.order);
        const stepLines: string[] = [];
        stepLines.push("");
        stepLines.push("## Procedure");
        tokenCount += estimateTokens("\n## Procedure\n");
        onTokenCount?.(tokenCount);
        for (const step of sortedSteps) {
          if (tokenCount >= maxTokens) break;
          const stepText = `${step.order + 1}. ${step.instruction}`;
          const stepTokens = estimateTokens(stepText);
          if (tokenCount + stepTokens <= maxTokens) {
            stepLines.push(stepText);
            tokenCount += stepTokens;
          } else {
            const remaining = sortedSteps.slice(sortedSteps.indexOf(step));
            const denseSummary = renderStepIndex(remaining);
            const denseTokens = estimateTokens(denseSummary);
            if (tokenCount + denseTokens <= maxTokens) {
              stepLines.push(denseSummary);
              tokenCount += denseTokens;
            }
            break;
          }
        }
        if (stepLines.length > 0) {
          yield { chunk: stepLines.join("\n"), tokenCount, stats };
          stats.sections.push({ type: "Step", included: true, tokens: 0 });
          onTokenCount?.(tokenCount);
        } else {
          stats.sections.push({ type: "Step", included: false, tokens: 0 });
        }
        break;
      }
      case "Reference": {
        if (references.length === 0) break;
        const header = "\n## References\n";
        tokenCount += estimateTokens(header);
        onTokenCount?.(tokenCount);
        const refIndex = renderReferenceIndex(references, maxTokens - tokenCount, spillDir);
        yield { chunk: header + refIndex.body, tokenCount: tokenCount + refIndex.tokensUsed, stats };
        tokenCount += refIndex.tokensUsed;
        stats.spilledReferences = refIndex.spilled;
        stats.sections.push({ type: "Reference", included: true, tokens: refIndex.tokensUsed });
        onTokenCount?.(tokenCount);
        break;
      }
    }
  }

  stats.tokenCount = tokenCount;
}

function renderTriggers(triggers: TriggerBlock[]): string {
  const parts: string[] = [];
  for (const t of triggers) {
    if (t.phrases.length > 0) {
      parts.push(`**Triggers:** ${t.phrases.join(", ")}`);
    }
    if (t.globs.length > 0) {
      parts.push(`**Globs:** ${t.globs.join(", ")}`);
    }
    if (t.when) {
      parts.push(`**When:** ${t.when}`);
    }
    if (t.alwaysApply) {
      parts.push("**Always Apply:** true");
    }
  }
  return parts.join("\n");
}

function renderRuleIndex(rules: RuleBlock[]): string {
  if (rules.length === 0) return "";
  const lines: string[] = [];
  lines.push("## Rules (index)");
  for (const r of rules) {
    const sentences = r.text.split(".");
    const candidate = sentences.find(s => s.trim().length > 0);
    const firstSentence = candidate ? candidate.trim() : r.text.slice(0, 80);
    lines.push(`- [${firstSentence}](rules/${r.id}.md)`);
  }
  return lines.join("\n");
}

function renderStepIndex(steps: StepBlock[]): string {
  if (steps.length === 0) return "";
  const lines: string[] = [];
  lines.push("## Procedure (index)");
  for (const s of steps) {
    const sentences = s.instruction.split(".");
    const candidate = sentences.find(sent => sent.trim().length > 0);
    const firstSentence = candidate ? candidate.trim() : s.instruction.slice(0, 80);
    lines.push(`${s.order + 1}. [${firstSentence}](steps/${s.id}.md)`);
  }
  return lines.join("\n");
}

interface ReferenceIndexResult {
  body: string;
  tokensUsed: number;
  spilled: { id: string; path: string }[];
}

function renderReferenceIndex(references: ReferenceBlock[], remainingTokens: number, spillDir: string): ReferenceIndexResult {
  const lines: string[] = [];
  let tokensUsed = 0;
  const spilled: { id: string; path: string }[] = [];

  for (const ref of references) {
    if (remainingTokens <= 0) break;

    const summarySnippet = ref.summary ? ref.summary.slice(0, 50) : "";
    const refText = `- [${summarySnippet}](${ref.path})`;
    const refTokens = estimateTokens(refText);

    if (tokensUsed + refTokens <= remainingTokens) {
      lines.push(refText);
      tokensUsed += refTokens;
    } else {
      // Structural spill: emit a pointer and spill full content
      const spillPath = `${spillDir}/${ref.id}.md`;
      const spillingLine = `- [${summarySnippet}](${spillPath}) ← load only if validating complex anchors/schemas`;
      lines.push(spillingLine);
      tokensUsed += estimateTokens(spillingLine);
      spilled.push({ id: ref.id, path: spillPath });
    }
  }

  return { body: lines.join("\n"), tokensUsed, spilled };
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function generateFrontmatter(ir: SkillIR): string {
  const meta = ir.meta;
  const fm: Record<string, unknown> = {
    name: meta.name,
    description: meta.description,
  };

  if (meta["version"]) fm["version"] = meta["version"];
  if (meta["author"]) fm["author"] = meta["author"];
  if (meta["tags"] && (meta["tags"] as string[]).length > 0) fm["tags"] = meta["tags"];
  if (meta["capabilities"] && (meta["capabilities"] as string[]).length > 0) fm["capabilities"] = meta["capabilities"];
  if (meta["globs"] && (meta["globs"] as string[]).length > 0) fm["globs"] = meta["globs"];
  if (meta["alwaysApply"] !== undefined) fm["alwaysApply"] = meta["alwaysApply"];

  const yaml = Object.entries(fm)
    .map(([k, v]) => {
      if (Array.isArray(v)) {
        return `${k}:\n${v.map((item) => `  - ${JSON.stringify(item)}`).join("\n")}`;
      }
      return `${k}: ${JSON.stringify(v)}`;
    })
    .join("\n");

  return `---\n${yaml}\n---`;
}

export function generateSkillMarkdown(ir: SkillIR, options: MinifyOptions = {}): string {
  const frontmatter = generateFrontmatter(ir);
  const body = minifyProse(ir, options);
  return `${frontmatter}\n\n${body}\n`;
}