export type BlockType =
  | "Trigger"
  | "Rule"
  | "Step"
  | "Check"
  | "Action"
  | "Branch"
  | "Reference"
  | "Script"
  | "Macro";

export type CompressionTier = 0 | 1 | 2;

export interface CompressionMeta {
  tier: CompressionTier;
  strategy: "verbatim" | "distill" | "index" | "spill";
  originalTokens?: number;
  compressedTokens?: number;
  spillPath?: string;
}

export interface BaseBlock {
  id: string;
  type: BlockType;
  sourceRef: { startLine: number; endLine: number; sourceHash: string };
  confidence: number;
  compression?: CompressionMeta;
}

export interface TriggerBlock extends BaseBlock {
  type: "Trigger";
  phrases: string[];
  globs: string[];
  when?: string;
  alwaysApply?: boolean;
}

export interface RuleBlock extends BaseBlock {
  type: "Rule";
  text: string;
  priority: number;
  category?: "style" | "architecture" | "security" | "performance" | "general";
}

export interface StepBlock extends BaseBlock {
  type: "Step";
  instruction: string;
  order: number;
  dependsOn?: string[];
}

export interface CheckBlock extends BaseBlock {
  type: "Check";
  kind: "file" | "json" | "yaml" | "regex" | "exit" | "content";
  params: Record<string, unknown>;
  onFail: "stop" | "warn" | "continue";
  expectedExitCode?: number;
}

export interface ActionBlock extends BaseBlock {
  type: "Action";
  command: string;
  args: string[];
  shell?: boolean;
  cwd?: string;
  env?: Record<string, string>;
}

export interface BranchBlock extends BaseBlock {
  type: "Branch";
  condition: string;
  thenBlocks: string[];
  elseBlocks?: string[];
}

export interface ReferenceBlock extends BaseBlock {
  type: "Reference";
  path: string;
  summary: string;
  loadTrigger?: "manual" | "on-demand" | "auto";
}

export interface ScriptBlock extends BaseBlock {
  type: "Script";
  language: "javascript" | "python" | "shell";
  entry: string;
  inputs: string[];
  outputs: string[];
  description?: string;
}

export interface MacroBlock extends BaseBlock {
  type: "Macro";
  name: string;
  ports: { inputs: string[]; outputs: string[] };
  body: string[];
}

export type Block =
  | TriggerBlock
  | RuleBlock
  | StepBlock
  | CheckBlock
  | ActionBlock
  | BranchBlock
  | ReferenceBlock
  | ScriptBlock
  | MacroBlock;

export interface Edge {
  from: string;
  to: string;
  type: "seq" | "dep" | "onFail" | "onSuccess";
}

export interface SkillMeta {
  name: string;
  description: string;
  version?: string;
  author?: string;
  tags?: string[];
  capabilities?: string[];
  globs?: string[];
  alwaysApply?: boolean;
  [key: string]: unknown;
}

export interface Contracts {
  inputs?: string[];
  outputs?: string[];
  exitCodes?: number[];
}

export interface SkillIR {
  version: "0.1";
  meta: SkillMeta;
  blocks: Block[];
  edges: Edge[];
  contracts?: Contracts;
  hash: string;
}

export interface Lockfile {
  irHash: string;
  sourceHash: string;
  timestamp: number;
  version: "0.1";
}

export function createBlockId(type: BlockType, index: number): string {
  return `${type.toLowerCase()}-${index}`;
}

export function isBlockOfType<T extends Block>(block: Block, type: BlockType): block is T {
  return block.type === type;
}

import type { ASTNodeInfo } from "./ast.js";

export interface ClassifiedBlock {
  block: Block;
  sourceNode: ASTNodeInfo;
  fallbackReason?: string;
}

export interface ParseOptions {
  strict?: boolean;
}

import type { GateManifest } from "../emit/policy/index.js";
import type { TokenStats } from "../stats/index.js";
import type { TokenBudgetConfig } from "../emit/skill/prose-minifier.js";

export interface CompileResult {
  ir: SkillIR;
  skillMarkdown: string;
  script: string;
  gateManifest: GateManifest;
  tokenStats: TokenStats;
}

export interface CompileOptions {
  scriptLanguage?: "javascript" | "python" | "auto";
  maxOutputTokens?: number;
  tokenBudget?: TokenBudgetConfig;
  target?: "claude" | "cursor" | "markdown";
  compression?: {
    aggressive?: boolean;
    preserveChecks?: boolean;
    preserveReferences?: boolean;
    tier0Only?: boolean;
    spillThreshold?: number;
  };
}

export interface EvalFixture {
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