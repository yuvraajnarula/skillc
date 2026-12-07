import type { Block, BlockType, SkillMeta, TriggerBlock, RuleBlock, StepBlock, CheckBlock, ActionBlock, BranchBlock, ReferenceBlock, ClassifiedBlock, ParseOptions } from "./types.js";

import type { ASTNodeInfo } from "./ast.js";

import { createBlockId } from "./types.js";



// Helper to extract all text content from an AST node
export function extractAllText(node: any): string {
  const parts: string[] = [];
  
  function walk(n: any) {
    if (!n) return;
    if (n.type === "text") {
      parts.push(n.value || "");
    } else if (n.children) {
      for (const child of n.children) {
        walk(child);
      }
    }
  }
  
  walk(node);
  return parts.join(" ");
}

// Helper to extract code blocks from AST nodes - returns as ClassifiedBlock for compatibility
export function extractCodeBlocks(nodes: ASTNodeInfo[]): ClassifiedBlock[] {
  const blocks: ClassifiedBlock[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const info = nodes[i];
    if (!info) continue;
    if (info.node?.type === "codeBlock") {
      const node = info.node as any;
      const lang = node.lang?.toLowerCase() || "";
      const content = node.value;
      const sourceHash = computeSourceHash(info.content);
      
      if (!["bash", "sh", "shell", "zsh", "fish", "json", "yaml", "yml"].includes(lang)) {
        continue;
      }
      
      const lower = content.toLowerCase();
      const baseBlock = {
        id: createBlockId("Action", blocks.length),
        type: "Action" as const,
        command: extractCommand(content),
        args: extractArgs(content),
        sourceRef: {
          startLine: info.startLine,
          endLine: info.endLine,
          sourceHash,
        },
        confidence: 0.8,
      };
      
      let block: Block;
      let fallbackReason: string | undefined;
      
      if (lower.startsWith("# check:") || lower.startsWith("# verify:") || lower.startsWith("# assert:")) {
        block = {
          ...baseBlock,
          id: createBlockId("Check", blocks.length),
          type: "Check",
          kind: "exit",
          params: extractCheckParams(content),
          onFail: "stop",
        } as CheckBlock;
        fallbackReason = "explicit check marker in code fence";
      } else if (lower.startsWith("# action:") || lower.startsWith("# run:") || lower.startsWith("# cmd:")) {
        block = {
          ...baseBlock,
          id: createBlockId("Action", blocks.length),
          type: "Action",
          command: extractCommand(content),
          args: extractArgs(content),
        } as ActionBlock;
        fallbackReason = "explicit action marker in code fence";
      } else if (CHECK_KEYWORDS.some(k => lower.includes(k))) {
        block = {
          ...baseBlock,
          id: createBlockId("Check", blocks.length),
          type: "Check",
          kind: lang === "json" ? "json" : lang === "yaml" || lang === "yml" ? "yaml" : "exit",
          params: extractCheckParams(content),
          onFail: "stop",
        } as CheckBlock;
        fallbackReason = "check keyword heuristic in code fence";
      } else {
        block = {
          ...baseBlock,
          id: createBlockId("Action", blocks.length),
          type: "Action",
          command: extractCommand(content),
          args: extractArgs(content),
        } as ActionBlock;
        fallbackReason = "defaulted to Action";
      }
      
      blocks.push({ block, sourceNode: info, fallbackReason });
    }
  }
  return blocks;
}

const TRIGGER_KEYWORDS = ["trigger", "activate", "when", "phrase", "globs", "alwaysapply"];
const STEP_KEYWORDS = ["step", "first", "then", "next", "finally", "procedure", "process"];
const CHECK_KEYWORDS = ["check", "verify", "assert", "validate", "ensure", "confirm", "must", "should"];
const ACTION_KEYWORDS = ["run", "execute", "command", "script", "bash", "shell"];
const BRANCH_KEYWORDS = ["if", "when", "unless", "on failure", "on success", "on error"];
const REFERENCE_KEYWORDS = ["see", "reference", "refer to", "documentation", "docs/"];

const EXPLICIT_SECTION_MARKER = /<!--\s*skillc:section\s*=\s*(Triggers?|Rules?|Steps?|Checks?|Actions?|References?)\s*-->/i;

function computeSourceHash(content: string): string {
  let hash = 0;
  for (let i = 0; i < content.length; i++) {
    const char = content.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16);
}

function getHeadingText(heading: any): string {
  return heading.children
    .filter((c: any) => c.type === "text")
    .map((c: any) => c.value)
    .join("");
}

function isFencedCodeBlock(node: any): boolean {
  return node.type === "code" && !!node.lang;
}

function extractParagraphText(node: any): string {
  if (node.type === "paragraph") {
    return node.children
      .filter((c: any) => c.type === "text")
      .map((c: any) => c.value)
      .join("");
  }
  return "";
}

function extractListItemText(item: any): string {
  if (item.type === "listItem") {
    // Get text from all paragraphs in the list item
    const paragraphs = item.children?.filter((c: any) => c.type === "paragraph") || [];
    return paragraphs.map(extractParagraphText).join(" ");
  }
  return "";
}

function extractTriggerBlocks(nodes: ASTNodeInfo[], meta: SkillMeta): ClassifiedBlock[] {
  const blocks: ClassifiedBlock[] = [];
  const metadataGlobs = Array.isArray(meta.globs)
    ? meta.globs.filter((glob): glob is string => typeof glob === "string")
    : [];
  const frontmatterNode = nodes.find(nodeInfo => (nodeInfo.node as any).type === "yaml");
  
  for (let i = 0; i < nodes.length; i++) {
    const nodeInfo = nodes[i];
    if (!nodeInfo) continue;
    const node = nodeInfo.node as any;
    if (node.type !== "heading") continue;
    
    const text = getHeadingText(node).toLowerCase();
    if (!text.includes("trigger")) continue;
    
    // Look at following paragraphs for trigger info
    const phrasesSet = new Set<string>();
    const globsSet = new Set(blocks.length === 0 ? metadataGlobs : []);
    let when: string | undefined;
    
    for (let j = i + 1; j < nodes.length; j++) {
      const nextNodeInfo = nodes[j];
      if (!nextNodeInfo) continue;
      const nextNode = nextNodeInfo.node as any;
      if (nextNode.type === "heading") break;
      
      const content = extractAllText(nextNode);
      const lower = content.toLowerCase();
      
      if (lower.startsWith("phrase:") || lower.startsWith("trigger:")) {
        const extracted = extractPhrases(content);
        for (const p of extracted) phrasesSet.add(p);
      } else if (lower.startsWith("glob:") || lower.startsWith("globs:")) {
        const extracted = extractGlobs(content);
        for (const g of extracted) globsSet.add(g);
      } else if (lower.startsWith("when:")) {
        when = extractWhen(content);
      }
    }
    
    const sourceHash = computeSourceHash(nodeInfo.content);
    blocks.push({
      block: {
        id: createBlockId("Trigger", blocks.length),
        type: "Trigger",
        phrases: Array.from(phrasesSet),
        globs: Array.from(globsSet),
        when,
        alwaysApply: meta.alwaysApply || false,
        sourceRef: {
          startLine: nodeInfo.startLine,
          endLine: nodeInfo.endLine,
          sourceHash,
        },
        confidence: 0.9,
      } as TriggerBlock,
      sourceNode: nodeInfo,
    });
  }

  if (blocks.length === 0 && (metadataGlobs.length > 0 || meta.alwaysApply)) {
    const sourceNode = frontmatterNode ?? nodes[0];
    if (sourceNode) {
      blocks.push({
        block: {
          id: createBlockId("Trigger", 0),
          type: "Trigger",
          phrases: [],
          globs: metadataGlobs,
          alwaysApply: meta.alwaysApply || false,
          sourceRef: {
            startLine: sourceNode.startLine,
            endLine: sourceNode.endLine,
            sourceHash: computeSourceHash(sourceNode.content),
          },
          confidence: 0.9,
        } as TriggerBlock,
        sourceNode,
      });
    }
  }
  
  return blocks;
}

export type SectionType = "rules" | "steps" | "checks" | "actions" | "references" | "unknown";

interface HeadingAlias {
  aliases: string[];
  type: Exclude<SectionType, "unknown">;
}

const SECTION_ALIASES: HeadingAlias[] = [
  { aliases: ["rule", "rules", "guideline", "guidelines", "guardrail", "guardrails", "constraint", "constraints", "policy", "policies", "standard", "standards", "convention", "conventions"], type: "rules" },
  { aliases: ["step", "steps", "procedure", "procedures", "process", "workflow", "phase", "phases", "stage", "stages", "task", "tasks"], type: "steps" },
  { aliases: ["check", "checks", "checklist", "checklists", "verify", "verification", "validation", "validate", "assert", "assertion", "assertions", "test", "tests", "ensure", "confirm", "confirmation"], type: "checks" },
  { aliases: ["action", "actions", "command", "commands", "script", "scripts", "run", "execute", "execution", "cmd", "cli"], type: "actions" },
  { aliases: ["reference", "references", "see", "refer", "doc", "docs", "documentation", "link", "links", "resource", "resources", "related", "further reading"], type: "references" },
];

function classifySectionHeading(headingText: string): SectionType {
  const words = headingText.match(/[a-z0-9]+/g) ?? [];
  for (const { aliases, type } of SECTION_ALIASES) {
    if (words.some(word => aliases.includes(word))) return type;
  }
  return "unknown";
}

function extractSectionBlocks(nodes: ASTNodeInfo[], meta: SkillMeta, strict: boolean = false): ClassifiedBlock[] {
  const blocks: ClassifiedBlock[] = [];
  let stepCounter = 0;
  let ruleCounter = 0;
  let checkCounter = 0;
  let actionCounter = 0;
  let refCounter = 0;

  for (let i = 0; i < nodes.length; i++) {
    const nodeInfo = nodes[i];
    if (!nodeInfo) continue;
    const node = nodeInfo.node as any;
    if (node.type !== "heading") continue;
    
    const headingText = getHeadingText(node).toLowerCase();
    const level = node.depth;
    if (level > 2) continue;
    
    // Check for explicit section marker in previous nodes (HTML comments)
    let sectionType = classifySectionHeading(headingText);
    const explicitMarker = findExplicitSectionMarker(nodes, i);
    if (explicitMarker) {
      sectionType = explicitMarker;
    } else if (strict) {
      // In strict mode, require explicit marker
      continue;
    }
    
    // Collect list items until next heading
    const listItems: ASTNodeInfo[] = [];
    for (let j = i + 1; j < nodes.length; j++) {
      const nextNodeInfo = nodes[j];
      if (!nextNodeInfo) continue;
      const nextNode = nextNodeInfo.node as any;
      if (nextNode.type === "heading") break;
      if (nextNode.type === "listItem") {
        listItems.push(nextNodeInfo);
      }
    }
    
    if (listItems.length === 0) continue;
    
    // Parse based on section type
    if (sectionType === "rules") {
      const ruleBlocks = parseRulesFromItems(listItems, ruleCounter);
      blocks.push(...ruleBlocks);
      ruleCounter += ruleBlocks.length;
    } else if (sectionType === "steps") {
      const stepBlocks = parseStepsFromItems(getTopLevelListItems(listItems), stepCounter);
      blocks.push(...stepBlocks);
      stepCounter += stepBlocks.length;
    } else if (sectionType === "checks") {
      const checkBlocks = parseChecksFromItems(listItems, checkCounter);
      blocks.push(...checkBlocks);
      checkCounter += checkBlocks.length;
    } else if (sectionType === "actions") {
      const actionBlocks = parseActionsFromItems(listItems, actionCounter);
      blocks.push(...actionBlocks);
      actionCounter += actionBlocks.length;
    } else if (sectionType === "references") {
      const refBlocks = parseReferencesFromItems(listItems, refCounter);
      blocks.push(...refBlocks);
      refCounter += refBlocks.length;
    } else if (sectionType === "unknown") {
      // Two-stage fallback classifier for unmapped sections
      const sig = computeSectionSignature(listItems);
      const scored = scoreSectionType(sig);
      if (scored.confidence >= 0.55) {
                const itemText = extractListItemText(listItems[0]?.node as any)?.trim() ?? "";

        const sourceHash = computeSourceHash(itemText || sig.text);
        let block: Block;
        if (scored.type === "Rule") {
          block = {
            id: createBlockId("Rule", blocks.length),
            type: "Rule",
            text: itemText || sig.text.slice(0, 500),
            priority: 0,
            sourceRef: { startLine: listItems[0].startLine, endLine: listItems[listItems.length - 1].endLine, sourceHash },
            confidence: scored.confidence,
                    } as RuleBlock;

        } else if (scored.type === "Step") {
          block = {
            id: createBlockId("Step", blocks.length),
            type: "Step",
            instruction: itemText || sig.text.slice(0, 500),
            order: 0,
            sourceRef: { startLine: listItems[0]?.startLine ?? 0, endLine: listItems[listItems.length - 1]?.endLine ?? 0, sourceHash },
            confidence: scored.confidence,
                    } as StepBlock;

        } else if (scored.type === "Check") {
          block = {
            id: createBlockId("Check", blocks.length),
            type: "Check",
            kind: "content",
            params: { note: sig.text.slice(0, 200) },
            onFail: "stop",
            sourceRef: { startLine: listItems[0]?.startLine ?? 0, endLine: listItems[listItems.length - 1]?.endLine ?? 0, sourceHash },
            confidence: scored.confidence,
          } as CheckBlock;
        } else {
                    const firstCmd = (itemText || sig.text).trim().split(/\s+/)[0] ?? "";
          block = {
            id: createBlockId("Action", blocks.length),
            type: "Action",
            command: firstCmd,
            args: (itemText || sig.text).trim().split(/\s+/).slice(1) ?? [],
            sourceRef: { startLine: listItems[0]?.startLine ?? 0, endLine: listItems[listItems.length - 1]?.endLine ?? 0, sourceHash },
            confidence: scored.confidence,
          } as ActionBlock;
        }

        blocks.push({ block, sourceNode: listItems[0] ?? undefined, fallbackReason: scored.reason });
      }
    }
  }
  
  return blocks;
}

function findExplicitSectionMarker(nodes: ASTNodeInfo[], headingIndex: number): SectionType | null {
  // Look backwards from the heading for HTML comments with skillc:section marker
  for (let i = headingIndex - 1; i >= 0; i--) {
    const nodeInfo = nodes[i];
    if (!nodeInfo) continue;
    const node = nodeInfo.node as any;
    if (node.type === "heading") break; // Stop at previous heading
    if (node.type === "html") {
      const htmlContent = node.value || "";
      const match = htmlContent.match(EXPLICIT_SECTION_MARKER);
      if (match) {
        const marker = match[1].toLowerCase();
        if (marker.includes("trigger")) return "checks"; // Triggers handled separately
        if (marker.includes("rule")) return "rules";
        if (marker.includes("step")) return "steps";
        if (marker.includes("check")) return "checks";
        if (marker.includes("action")) return "actions";
        if (marker.includes("reference")) return "references";
      }
    }
  }
  return null;
}

function getTopLevelListItems(items: ASTNodeInfo[]): ASTNodeInfo[] {
  return items.filter(item => !items.some(parent =>
    parent !== item &&
    parent.startLine <= item.startLine &&
    parent.endLine >= item.endLine &&
    (parent.startLine < item.startLine || parent.endLine > item.endLine)
  ));
}

function extractStepItemText(item: any, depth = 0): string {
  const lines: string[] = [];
  for (const child of item.children ?? []) {
    if (child.type === "paragraph") {
      const text = extractParagraphText(child).trim();
      if (text) lines.push(depth === 0 ? text : `${"  ".repeat(depth)}- ${text}`);
    } else if (child.type === "list") {
      for (const nestedItem of child.children ?? []) {
        const text = extractStepItemText(nestedItem, depth + 1);
        if (text) lines.push(text);
      }
    }
  }
  return lines.join("\n");
}

function parseRulesFromItems(items: ASTNodeInfo[], startPriority: number): ClassifiedBlock[] {
  const blocks: ClassifiedBlock[] = [];
  let priority = startPriority;
  
  for (const itemInfo of items) {
    const text = extractListItemText(itemInfo.node as any).trim();
    if (!text) continue;
    
    const sourceHash = computeSourceHash(text);
    blocks.push({
      block: {
        id: createBlockId("Rule", blocks.length),
        type: "Rule",
        text,
        priority: priority++,
        sourceRef: {
          startLine: itemInfo.startLine,
          endLine: itemInfo.endLine,
          sourceHash,
        },
        confidence: 0.8,
      } as RuleBlock,
      sourceNode: itemInfo,
    });
  }
  
  return blocks;
}

function parseStepsFromItems(items: ASTNodeInfo[], startOrder: number): ClassifiedBlock[] {
  const blocks: ClassifiedBlock[] = [];
  let order = startOrder;
  
  for (const itemInfo of items) {
    const text = extractStepItemText(itemInfo.node as any).trim();
    if (!text) continue;
    
    const sourceHash = computeSourceHash(text);
    blocks.push({
      block: {
        id: createBlockId("Step", blocks.length),
        type: "Step",
        instruction: text,
        order: order++,
        sourceRef: {
          startLine: itemInfo.startLine,
          endLine: itemInfo.endLine,
          sourceHash,
        },
        confidence: 0.85,
      } as StepBlock,
      sourceNode: itemInfo,
    });
  }
  
  return blocks;
}

function parseChecksFromItems(items: ASTNodeInfo[], startCounter: number): ClassifiedBlock[] {
  const blocks: ClassifiedBlock[] = [];
  
  for (const itemInfo of items) {
    const text = extractListItemText(itemInfo.node as any).trim();
    if (!text) continue;
    
    const lower = text.toLowerCase();
    let kind: "file" | "json" | "yaml" | "regex" | "exit" | "content" = "content";
    const params: Record<string, unknown> = {};
    
    if (lower.startsWith("file:")) {
      kind = "file";
      const pathMatch = text.match(/file:\s*(.+)/i);
      if (pathMatch && pathMatch[1]) params["path"] = pathMatch[1].trim();
    } else if (lower.startsWith("json:")) {
      kind = "json";
      const pathMatch = text.match(/json:\s*(.+)/i);
      if (pathMatch && pathMatch[1]) params["path"] = pathMatch[1].trim();
    } else if (lower.startsWith("yaml:") || lower.startsWith("yml:")) {
      kind = "yaml";
      const pathMatch = text.match(/ya?ml:\s*(.+)/i);
      if (pathMatch && pathMatch[1]) params["path"] = pathMatch[1].trim();
    } else if (lower.startsWith("exit:") || lower.startsWith("command:")) {
      kind = "exit";
      const cmdMatch = text.match(/(?:exit|command):\s*(.+)/i);
      if (cmdMatch && cmdMatch[1]) {
        const parts = cmdMatch[1].trim().split(/\s+/);
        params["command"] = parts[0];
        params["args"] = parts.slice(1);
      }
    } else if (lower.startsWith("regex:") || lower.startsWith("pattern:")) {
      kind = "regex";
      const patternMatch = text.match(/(?:regex|pattern):\s*(.+)/i);
      if (patternMatch && patternMatch[1]) params["pattern"] = patternMatch[1].trim();
    } else if (lower.startsWith("content:") || lower.startsWith("contains:")) {
      kind = "content";
      const containsMatch = text.match(/(?:content|contains):\s*(.+)/i);
      if (containsMatch && containsMatch[1]) {
        const contentParts = containsMatch[1].split(" ");
        params["path"] = contentParts[0];
        params["contains"] = contentParts.slice(1).join(" ").trim();
      }
    }
    
    const sourceHash = computeSourceHash(text);
    blocks.push({
      block: {
        id: createBlockId("Check", blocks.length),
        type: "Check",
        kind,
        params,
        onFail: "stop",
        sourceRef: {
          startLine: itemInfo.startLine,
          endLine: itemInfo.endLine,
          sourceHash,
        },
        confidence: 0.85,
      } as CheckBlock,
      sourceNode: itemInfo,
    });
  }
  
  return blocks;
}

function parseActionsFromItems(items: ASTNodeInfo[], startCounter: number): ClassifiedBlock[] {
  const blocks: ClassifiedBlock[] = [];
  
  for (const itemInfo of items) {
    const text = extractListItemText(itemInfo.node as any).trim();
    if (!text) continue;
    if (text.startsWith("```")) continue;
    
    const parts = text.split(/\s+/);
    const command = parts[0];
    const args = parts.slice(1);
    
    const sourceHash = computeSourceHash(text);
    blocks.push({
      block: {
        id: createBlockId("Action", blocks.length),
        type: "Action",
        command,
        args,
        sourceRef: {
          startLine: itemInfo.startLine,
          endLine: itemInfo.endLine,
          sourceHash,
        },
        confidence: 0.8,
      } as ActionBlock,
      sourceNode: itemInfo,
    });
  }
  
  return blocks;
}

function parseReferencesFromItems(items: ASTNodeInfo[], startCounter: number): ClassifiedBlock[] {
  const blocks: ClassifiedBlock[] = [];
  
  for (const itemInfo of items) {
    const text = extractListItemText(itemInfo.node as any).trim();
    if (!text) continue;
    
    const path = extractReferencePath(text);
    const summary = extractReferenceSummary(text);
    
    const sourceHash = computeSourceHash(text);
    blocks.push({
      block: {
        id: createBlockId("Reference", blocks.length),
        type: "Reference",
        path,
        summary,
        sourceRef: {
          startLine: itemInfo.startLine,
          endLine: itemInfo.endLine,
          sourceHash,
        },
        confidence: 0.8,
      } as ReferenceBlock,
      sourceNode: itemInfo,
    });
  }
  
  return blocks;
}

// Two-stage fallback classifier for sections that did not map to a known type.
// Stage 1: deterministic content scoring from AST node signatures.
// Stage 2: lightweight zero-dependency n-gram overlap against canonical centroids
// (no embedding model; purely lexical, runs in milliseconds).

interface SectionContentSignature {
  codeBlockRatio: number;
  codeBlockCount: number;
  imperativeVerbCount: number;
  numberedListCount: number;
  yamlOrAssertCount: number;
  totalLines: number;
  text: string;
}

const IMPERATIVE_VERBS = new Set([
  "validate", "verify", "check", "ensure", "confirm", "run", "execute",
  "install", "build", "test", "deploy", "commit", "push", "pull", "merge",
  "open", "close", "read", "write", "parse", "transform", "normalize",
  "strip", "replace", "remove", "add", "update", "delete", "rename",
  "move", "copy", "create", "generate", "emit", "log", "report",
]);

function computeSectionSignature(items: ASTNodeInfo[]): SectionContentSignature {
  let codeBlockCount = 0;
  let listItemCount = 0;
  let numberedListCount = 0;
  let yamlOrAssertCount = 0;
  const lines: string[] = [];

  for (const itemInfo of items) {
    const node = itemInfo.node as any;
    if (node.type === "code" && node.lang) {
      codeBlockCount++;
      if (node.lang.toLowerCase() === "yaml" || node.lang.toLowerCase() === "yml") {
        yamlOrAssertCount++;
      }
      lines.push(node.value || "");
    } else {
      const text = extractListItemText(node).trim();
      if (text) {
        listItemCount++;
        if (/^\d+[.)\s]/.test(text)) numberedListCount++;
        if (/assert|expect|should|must|verify|check|ensure|confirm/.test(text)) yamlOrAssertCount++;
        lines.push(text);
      }
    }
  }

  const total = lines.join("\n");
  const totalLines = lines.length || 1;
    return {
    codeBlockRatio: codeBlockCount / totalLines,
    codeBlockCount,
    imperativeVerbCount: countImperativeVerbs(total),
    numberedListCount,
    yamlOrAssertCount,
    totalLines,
    text: total,
  };
}

function countImperativeVerbs(text: string): number {
  const lower = text.toLowerCase();
  let count = 0;
  for (const line of lower.split(/\n+/)) {
    const firstWord = line.trim().split(/\s+/)[0];
    if (firstWord && IMPERATIVE_VERBS.has(firstWord)) count++;
  }
  return count;
}

function scoreSectionType(sig: SectionContentSignature): { type: BlockType; reason: string; confidence: number } {
  // Stage 1: deterministic content scoring
  const codeHeavy = (sig.codeBlockRatio ?? 0) >= 0.5 && (sig.codeBlockCount ?? 0) >= 2;
  const imperativeStrong = (sig.imperativeVerbCount ?? 0) >= 2 && (sig.numberedListCount ?? 0) === 0;
  const numberedStrong = (sig.numberedListCount ?? 0) >= 2;
  const yamlOrAssertStrong = (sig.yamlOrAssertCount ?? 0) >= 2;

  if (codeHeavy && sig.text.toLowerCase().includes("yaml")) {
    return { type: "Check", reason: "content-scoring: yaml-heavy code block → Check", confidence: 0.78 };
  }
  if (codeHeavy) {
    return { type: "Action", reason: "content-scoring: high code-block ratio → Action", confidence: 0.74 };
  }
  if (numberedStrong) {
    return { type: "Step", reason: "content-scoring: numbered list → Step", confidence: 0.82 };
  }
  if (imperativeStrong && sig.text.includes("-\s")) {
    return { type: "Rule", reason: "content-scoring: imperative verbs + bullets → Rule", confidence: 0.72 };
  }
  if (yamlOrAssertStrong) {
    return { type: "Check", reason: "content-scoring: assert/expect/YAML blocks → Check", confidence: 0.76 };
  }

  // Stage 2: lightweight lexical overlap against canonical centroids (zero-dep)
  const centroidScores = [
    { type: "Rule" as BlockType, text: canonicalRuleCentroid() },
    { type: "Step" as BlockType, text: canonicalStepCentroid() },
    { type: "Check" as BlockType, text: canonicalCheckCentroid() },
    { type: "Action" as BlockType, text: canonicalActionCentroid() },
  ];

  let best: { type: BlockType; reason: string; confidence: number } = {
    type: "Action",
    reason: "defaulted to Action (no clear content signal)",
    confidence: 0.5,
  };

  for (const c of centroidScores) {
    const overlap = ngramOverlap(sig.text, c.text);
    if (overlap > best.confidence) {
      best = { type: c.type, reason: `semantic-similarity: n-gram overlap ${overlap.toFixed(2)} with ${c.type} centroid`, confidence: overlap };
    }
  }

  if (best.confidence < 0.55) {
    best.reason = best.reason.replace(/^semantic-similarity: /, "low-confidence semantic-similarity: ");
  }

  return best;
}

function canonicalRuleCentroid(): string {
  return "always validate ensure check verify confirm never ignore skip fail error warn must should";
}

function canonicalStepCentroid(): string {
  return "first then next finally step 1 2 3 4 5 after before start finish complete run execute install build test deploy";
}

function canonicalCheckCentroid(): string {
  return "assert expect verify check ensure validate confirm json yaml file exists regex pattern exit code return";
}

function canonicalActionCentroid(): string {
  return "run execute command script bash shell npm git node python docker kubectl terraform curl wget echo printf";
}

function ngramOverlap(text: string, centroid: string): number {
  const unigrams = new Set(tokenize(text));
  const bigrams = new Set(getBigrams(text));
  const cUni = new Set(tokenize(centroid));
  const cBi = new Set(getBigrams(centroid));

  let hit = 0;
  let total = 0;
  for (const u of unigrams) { total++; if (cUni.has(u)) hit++; }
  for (const b of bigrams) { total++; if (cBi.has(b)) hit++; }

  if (total === 0) return 0;
  return hit / total;
}

function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];
  let current = "";
  for (const ch of lower) {
    if (ch >= "a" && ch <= "z" || ch >= "0" && ch <= "9") {
      current += ch;
    } else {
      if (current.length >= 2) tokens.push(current);
      current = "";
    }
  }
  if (current.length >= 2) tokens.push(current);
  return tokens;
}

function getBigrams(text: string): string[] {
  const tokens = tokenize(text);
  const bigrams: string[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.push(tokens[i] + "-" + tokens[i + 1]);
  }
  return bigrams;
}

function extractPhrases(content: string): string[] {
  const phrases: string[] = [];
  const phraseMatches = content.match(/(?:phrase|trigger)[:\s]+([^\n]+)/gi);
  if (phraseMatches) {
    for (const m of phraseMatches) {
      const cleaned = m.replace(/^(?:phrase|trigger)[:\s]+/i, "").trim();
      // Remove quotes and split by comma
      const unquoted = cleaned.replace(/["']/g, "");
      const split = unquoted.split(",").map(p => p.trim()).filter(p => p);
      phrases.push(...split);
    }
  }
  return phrases;
}

function extractGlobs(content: string): string[] {
  const globs: string[] = [];
  const globMatches = content.match(/(?:glob|globs)[:\s]+([^\n]+)/gi);
  if (globMatches) {
    for (const m of globMatches) {
      const cleaned = m.replace(/^(?:glob|globs)[:\s]+/i, "").trim();
      if (cleaned) globs.push(...cleaned.split(/\s*,\s*/));
    }
  }
  return globs;
}

function extractWhen(content: string): string | undefined {
  const match = content.match(/when[:\s]+([^\n]+)/i);
  return match && match[1] ? match[1].trim() : undefined;
}

function cleanInstruction(content: string): string {
  return content
    .replace(/^[\s\-\*\d\.]+\s*/, "")
    .replace(/^#{1,6}\s*/, "")
    .trim();
}

function inferCheckKind(content: string, nodeInfo: ASTNodeInfo): "file" | "json" | "yaml" | "regex" | "exit" | "content" {
  const lower = content.toLowerCase();
  if (isFencedCodeBlock(nodeInfo.node)) {
    const lang = (nodeInfo.node as any).lang?.toLowerCase();
    if (lang === "json") return "json";
    if (["yaml", "yml"].includes(lang || "")) return "yaml";
    if (["bash", "sh", "shell"].includes(lang || "")) return "exit";
  }
  if (lower.includes("file") || lower.includes("exist")) return "file";
  if (lower.includes("json")) return "json";
  if (lower.includes("yaml") || lower.includes("yml")) return "yaml";
  if (lower.includes("regex") || lower.includes("pattern")) return "regex";
  if (lower.includes("exit") || lower.includes("return code")) return "exit";
  return "content";
}

function extractCheckParams(content: string): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  const pathMatch = content.match(/(?:path|file)[:\s]+([^\n]+)/i);
  if (pathMatch && pathMatch[1]) params["path"] = pathMatch[1].trim();
  const patternMatch = content.match(/(?:pattern|regex)[:\s]+([^\n]+)/i);
  if (patternMatch && patternMatch[1]) params["pattern"] = patternMatch[1].trim();
  return params;
}

function extractCommand(content: string): string {
  const lines = content.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#") && !trimmed.startsWith("//") && !trimmed.startsWith("```")) {
            const parts = trimmed.split(/\s+/);
      return parts[0] ?? "";
    }
  }
  return "";
}

function extractArgs(content: string): string[] {
  const lines = content.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#") && !trimmed.startsWith("//") && !trimmed.startsWith("```")) {
      const parts = trimmed.split(/\s+/);
      return parts.slice(1);
    }
  }
  return [];
}

function extractCondition(content: string): string {
  const match = content.match(/(?:if|when|unless)\s+([^\n]+)/i);
  return match?.[1]?.trim() || content.trim();
}

function extractReferencePath(content: string): string {
  const urlMatch = content.match(/(https?:\/\/[^\s\)]+)/);
  if (urlMatch && urlMatch[1]) return urlMatch[1];
  const pathMatch = content.match(/([\w\-\/\.]+\.(?:md|txt|json|yaml|yml))/);
  return pathMatch?.[1] || "";
}

function extractReferenceSummary(content: string): string {
  const lines = content.split("\n");
  return (lines[0] || "").trim().slice(0, 200);
}

function cleanRuleText(content: string): string {
  return content
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[\s\-\*]\s*/, "")
    .trim();
}

export function classifyNodes(nodes: ASTNodeInfo[], meta: SkillMeta, options: ParseOptions = {}): ClassifiedBlock[] {
  // Filter out the frontmatter YAML node
  const contentNodes = nodes.filter(n => {
    const node = n.node as any;
    return node.type !== "yaml";
  });

    const triggerBlocks = extractTriggerBlocks(nodes, meta);
  const sectionBlocks = extractSectionBlocks(contentNodes, meta, options.strict);
  const codeBlocks = extractCodeBlocks(nodes);

  // Combine and deduplicate by sourceRef
  const allBlocks = [...triggerBlocks, ...sectionBlocks, ...codeBlocks];
  const seen = new Set<string>();
  const uniqueBlocks: ClassifiedBlock[] = [];
  
  for (const b of allBlocks) {
    const key = `${b.block.sourceRef.startLine}-${b.block.sourceRef.endLine}-${b.block.type}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueBlocks.push(b);
    }
  }

  // Sort by source position
  uniqueBlocks.sort((a, b) => a.block.sourceRef.startLine - b.block.sourceRef.startLine);
  const indexes = new Map<BlockType, number>();
  for (const classified of uniqueBlocks) {
    const type = classified.block.type;
    const index = indexes.get(type) ?? 0;
    classified.block.id = createBlockId(type, index);
    indexes.set(type, index + 1);
  }
  
  return uniqueBlocks;
}

export function extractBlocks(classified: ClassifiedBlock[]): Block[] {
  return classified.map((c) => c.block);
}
