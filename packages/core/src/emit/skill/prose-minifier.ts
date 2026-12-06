import type { SkillIR, Block, RuleBlock, StepBlock, TriggerBlock, ReferenceBlock } from "../../parse/types.js";
import { createHash } from "crypto";

export interface MinifyOptions {
  maxTokens?: number;
  includeTriggers?: boolean;
  includeRules?: boolean;
  includeSteps?: boolean;
  includeReferences?: boolean;
  onTokenCount?: (count: number) => void;
  priorityThreshold?: number;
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

export function minifyProse(ir: SkillIR, options: MinifyOptions = {}): string {
  const {
    maxTokens = 150,
    includeTriggers = true,
    includeRules = true,
    includeSteps = true,
    includeReferences = true,
    onTokenCount,
    priorityThreshold = 0,
  } = options;

  const parts: string[] = [];
  let tokenCount = 0;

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
          parts.push(triggerSection);
          tokenCount += triggerTokens;
          onTokenCount?.(tokenCount);
        }
        break;
      }
      case "Rule": {
        if (rules.length === 0) break;
        const sortedRules = [...rules].sort((a, b) => a.priority - b.priority);
        for (const rule of sortedRules) {
          if (tokenCount >= maxTokens) break;
          const ruleText = `- ${rule.text}`;
          const ruleTokens = estimateTokens(ruleText);
          if (tokenCount + ruleTokens <= maxTokens) {
            parts.push(ruleText);
            tokenCount += ruleTokens;
            onTokenCount?.(tokenCount);
          } else {
            parts.push(`- ... (${rules.length - sortedRules.indexOf(rule)} more rules)`);
            tokenCount = maxTokens;
            onTokenCount?.(tokenCount);
            break;
          }
        }
        break;
      }
      case "Step": {
        if (steps.length === 0) break;
        const sortedSteps = [...steps].sort((a, b) => a.order - b.order);
        parts.push("");
        parts.push("## Procedure");
        tokenCount += estimateTokens("\n## Procedure\n");
        onTokenCount?.(tokenCount);
        for (const step of sortedSteps) {
          if (tokenCount >= maxTokens) break;
          const stepText = `${step.order + 1}. ${step.instruction}`;
          const stepTokens = estimateTokens(stepText);
          if (tokenCount + stepTokens <= maxTokens) {
            parts.push(stepText);
            tokenCount += stepTokens;
            onTokenCount?.(tokenCount);
          } else {
            parts.push(`... (${steps.length - sortedSteps.indexOf(step)} more steps)`);
            tokenCount = maxTokens;
            onTokenCount?.(tokenCount);
            break;
          }
        }
        break;
      }
      case "Reference": {
        if (references.length === 0) break;
        parts.push("");
        parts.push("## References");
        tokenCount += estimateTokens("\n## References\n");
        onTokenCount?.(tokenCount);
        for (const ref of references) {
          if (tokenCount >= maxTokens) break;
          const refText = `- [${ref.summary.slice(0, 50)}](${ref.path})`;
          const refTokens = estimateTokens(refText);
          if (tokenCount + refTokens <= maxTokens) {
            parts.push(refText);
            tokenCount += refTokens;
            onTokenCount?.(tokenCount);
          }
        }
        break;
      }
    }
  }

  return parts.join("\n");
}

export async function* minifyProseStream(ir: SkillIR, options: MinifyOptions = {}): AsyncGenerator<string, void, unknown> {
  const {
    maxTokens = 150,
    includeTriggers = true,
    includeRules = true,
    includeSteps = true,
    includeReferences = true,
    onTokenCount,
    priorityThreshold = 0,
  } = options;

  let tokenCount = 0;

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
          yield triggerSection;
          tokenCount += triggerTokens;
          onTokenCount?.(tokenCount);
        }
        break;
      }
      case "Rule": {
        if (rules.length === 0) break;
        const sortedRules = [...rules].sort((a, b) => a.priority - b.priority);
        for (const rule of sortedRules) {
          if (tokenCount >= maxTokens) break;
          const ruleText = `- ${rule.text}`;
          const ruleTokens = estimateTokens(ruleText);
          if (tokenCount + ruleTokens <= maxTokens) {
            yield ruleText;
            tokenCount += ruleTokens;
            onTokenCount?.(tokenCount);
          } else {
            yield `- ... (${rules.length - sortedRules.indexOf(rule)} more rules)`;
            tokenCount = maxTokens;
            onTokenCount?.(tokenCount);
            break;
          }
        }
        break;
      }
      case "Step": {
        if (steps.length === 0) break;
        yield "";
        yield "## Procedure";
        tokenCount += estimateTokens("\n## Procedure\n");
        onTokenCount?.(tokenCount);
        const sortedSteps = [...steps].sort((a, b) => a.order - b.order);
        for (const step of sortedSteps) {
          if (tokenCount >= maxTokens) break;
          const stepText = `${step.order + 1}. ${step.instruction}`;
          const stepTokens = estimateTokens(stepText);
          if (tokenCount + stepTokens <= maxTokens) {
            yield stepText;
            tokenCount += stepTokens;
            onTokenCount?.(tokenCount);
          } else {
            yield `... (${steps.length - sortedSteps.indexOf(step)} more steps)`;
            tokenCount = maxTokens;
            onTokenCount?.(tokenCount);
            break;
          }
        }
        break;
      }
      case "Reference": {
        if (references.length === 0) break;
        yield "";
        yield "## References";
        tokenCount += estimateTokens("\n## References\n");
        onTokenCount?.(tokenCount);
        for (const ref of references) {
          if (tokenCount >= maxTokens) break;
          const refText = `- [${ref.summary.slice(0, 50)}](${ref.path})`;
          const refTokens = estimateTokens(refText);
          if (tokenCount + refTokens <= maxTokens) {
            yield refText;
            tokenCount += refTokens;
            onTokenCount?.(tokenCount);
          }
        }
        break;
      }
    }
  }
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