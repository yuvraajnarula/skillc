import type { SkillIR, Block, TriggerBlock, CheckBlock, ActionBlock, StepBlock } from "@skillc/core";
import type { EvalCache } from "./eval-cache.js";
import { extractScriptBlocks, generateScript } from "@skillc/core/emit/skill";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "fs";
import { join } from "path";
import { spawnSync, spawn } from "child_process";

export interface EvalCase {
  name: string;
  prompt: string;
  expectedTrigger: boolean;
  files?: string[];
  expectedOutcome?: "success" | "failure";
  maxLatencyMs?: number;
  maxTokens?: number;
}

export interface EvalResult {
  caseName: string;
  passed: boolean;
  triggerMatched: boolean;
  expectedTrigger: boolean;
  triggerPrecision: number;
  triggerRecall: number;
  taskSuccess: boolean;
  latencyMs: number;
  tokensUsed: number;
  costUsd: number;
  errors: string[];
  details: Record<string, unknown>;
}

export interface EvalSummary {
  totalCases: number;
  passed: number;
  failed: number;
  triggerPrecision: number;
  triggerRecall: number;
  triggerF1: number;
  taskSuccessRate: number;
  avgLatencyMs: number;
  avgTokens: number;
  totalCostUsd: number;
  results: EvalResult[];
}

export type HostType = "local" | "claude" | "cursor" | "claude-code" | "docker" | "deno";

export interface EvalHarnessOptions {
  skillIR: SkillIR;
  cases: EvalCase[];
  host?: HostType;
  llmJudge?: LLMJudge;
  dryRun?: boolean;
  hostOptions?: HostRunnerOptions;
  cache?: EvalCache;
}

export interface HostRunnerOptions {
  claudeCodePath?: string;
  cursorPath?: string;
  workingDir?: string;
  timeoutMs?: number;
  sandboxOptions?: SandboxOptions;
  denoPermissions?: string[];
}

export interface SandboxOptions {
  image?: string;
  memoryLimit?: string;
  cpuLimit?: number;
  networkEnabled?: boolean;
  readOnlyRootfs?: boolean;
  allowedPaths?: string[];
  denoPermissions?: string[];
}

export interface LLMJudge {
  evaluate(prompt: string, response: string, expected: string): Promise<{ score: number; reasoning: string }>;
}

export interface HostRunner {
  name: HostType;
  isAvailable(): Promise<boolean>;
  runSkill(skillIR: SkillIR, prompt: string, options: HostRunnerOptions): Promise<HostRunResult>;
  cleanup(): void;
}

export interface HostRunResult {
  stdout: string;
  stderr: string;
  status: number;
  latencyMs: number;
  tokensUsed?: number;
  costUsd?: number;
}

const temporaryDirectories: string[] = [];

function cleanup() {
  for (const dir of temporaryDirectories.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

function createTempDir(): string {
  const dir = mkdtempSync(join(process.cwd(), ".skillc-eval-"));
  temporaryDirectories.push(dir);
  return dir;
}

async function runScriptWithSkill(ir: SkillIR, scriptLang: "javascript" | "python", dryRun: boolean): Promise<{
  stdout: string;
  stderr: string;
  status: number;
  latencyMs: number;
}> {
  const tempDir = createTempDir();
  const scriptPath = join(tempDir, scriptLang === "javascript" ? "run.mjs" : "run.py");
  
  const scriptContent = generateScript(ir, scriptLang, 4000, dryRun);
  writeFileSync(scriptPath, scriptContent, "utf-8");
  
  const startTime = Date.now();
  const cmd = scriptLang === "javascript" ? process.execPath : "python3";
  const result = spawnSync(cmd, [scriptPath], {
    cwd: tempDir,
    encoding: "utf-8",
    timeout: 120000,
  });
  const latencyMs = Date.now() - startTime;
  
  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    status: result.status ?? 1,
    latencyMs,
  };
}

function checkTriggerMatch(ir: SkillIR, prompt: string): boolean {
  const triggerBlocks = ir.blocks.filter(b => b.type === "Trigger") as TriggerBlock[];
  const promptLower = prompt.toLowerCase();
  
  for (const trigger of triggerBlocks) {
    for (const phrase of trigger.phrases) {
      if (promptLower.includes(phrase.toLowerCase())) {
        return true;
      }
    }
    for (const glob of trigger.globs) {
      if (matchGlob(glob, prompt)) {
        return true;
      }
    }
    if (trigger.alwaysApply) {
      return true;
    }
  }
  return false;
}

function matchGlob(glob: string, text: string): boolean {
  const regex = glob
    .replace(/\./g, "\\.")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${regex}$`, "i").test(text);
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function estimateCost(tokens: number, model: string = "gpt-4"): number {
  const pricing: Record<string, { input: number; output: number }> = {
    "gpt-4": { input: 0.03, output: 0.06 },
    "gpt-4-turbo": { input: 0.01, output: 0.03 },
    "gpt-3.5-turbo": { input: 0.0005, output: 0.0015 },
    "claude-3-opus": { input: 0.015, output: 0.075 },
    "claude-3-sonnet": { input: 0.003, output: 0.015 },
  };
  const rates = pricing[model] || pricing["gpt-4"];
  return (tokens / 1000) * rates.input;
}

async function runLLMJudge(judge: LLMJudge | undefined, prompt: string, response: string, expected: string): Promise<{ score: number; reasoning: string }> {
  if (!judge) {
    return { score: response.toLowerCase().includes(expected.toLowerCase()) ? 1 : 0, reasoning: "No LLM judge provided" };
  }
  return judge.evaluate(prompt, response, expected);
}

class LocalHostRunner implements HostRunner {
  name: HostType = "local";
  private tempDirs: string[] = [];

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async runSkill(skillIR: SkillIR, prompt: string, options: HostRunnerOptions): Promise<HostRunResult> {
    const tempDir = mkdtempSync(join(process.cwd(), ".skillc-eval-local-"));
    this.tempDirs.push(tempDir);
    
    const scriptPath = join(tempDir, "run.mjs");
    const scriptContent = generateScript(skillIR, "javascript", 4000, true);
    writeFileSync(scriptPath, scriptContent, "utf-8");
    
    const startTime = Date.now();
    const result = spawnSync(process.execPath, [scriptPath], {
      cwd: options.workingDir || tempDir,
      encoding: "utf-8",
      timeout: options.timeoutMs || 120000,
    });
    const latencyMs = Date.now() - startTime;
    
    const tokensUsed = estimateTokens((result.stdout ?? "") + (result.stderr ?? ""));
    
    return {
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      status: result.status ?? 1,
      latencyMs,
      tokensUsed,
      costUsd: estimateCost(tokensUsed),
    };
  }

  cleanup(): void {
    for (const dir of this.tempDirs.splice(0)) {
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
}

class DockerSandboxRunner implements HostRunner {
  name: HostType = "docker";
  private options: SandboxOptions;
  private containerIds: string[] = [];

  constructor(options: SandboxOptions = {}) {
    this.options = {
      image: "node:22-alpine",
      memoryLimit: "512m",
      cpuLimit: 1,
      networkEnabled: false,
      readOnlyRootfs: true,
      allowedPaths: [],
      denoPermissions: [],
      ...options,
    };
  }

  async isAvailable(): Promise<boolean> {
    try {
      const result = spawnSync("docker", ["version"], { encoding: "utf-8" });
      return result.status === 0;
    } catch {
      return false;
    }
  }

  async runSkill(skillIR: SkillIR, prompt: string, options: HostRunnerOptions): Promise<HostRunResult> {
    const tempDir = mkdtempSync(join(process.cwd(), ".skillc-eval-docker-"));
    
    const scriptPath = join(tempDir, "run.mjs");
    const scriptContent = generateScript(skillIR, "javascript", 4000, false);
    writeFileSync(scriptPath, scriptContent, "utf-8");
    
    // Build Docker command
    const dockerArgs = [
      "run",
      "--rm",
      "--memory", this.options.memoryLimit!,
      "--cpus", this.options.cpuLimit!.toString(),
      "--network", this.options.networkEnabled ? "bridge" : "none",
    ];
    
    if (this.options.readOnlyRootfs) {
      dockerArgs.push("--read-only");
    }
    
    // Mount temp directory
    dockerArgs.push("-v", `${tempDir}:/workspace`);
    dockerArgs.push("-w", "/workspace");
    
    // Add allowed paths as volumes
    for (const allowedPath of this.options.allowedPaths || []) {
      dockerArgs.push("-v", `${allowedPath}:${allowedPath}:ro`);
    }
    
    dockerArgs.push(this.options.image!);
    dockerArgs.push("node", "run.mjs");
    
    const startTime = Date.now();
    const result = spawnSync("docker", dockerArgs, {
      encoding: "utf-8",
      timeout: options.timeoutMs || 120000,
    });
    const latencyMs = Date.now() - startTime;
    
    const tokensUsed = estimateTokens((result.stdout ?? "") + (result.stderr ?? ""));
    
    return {
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      status: result.status ?? 1,
      latencyMs,
      tokensUsed,
      costUsd: estimateCost(tokensUsed),
    };
  }

  cleanup(): void {
    for (const containerId of this.containerIds.splice(0)) {
      try { spawnSync("docker", ["rm", "-f", containerId]); } catch {}
    }
  }
}

class DenoSandboxRunner implements HostRunner {
  name: HostType = "deno";
  private permissions: string[];

  constructor(permissions: string[] = ["allow-read", "allow-write", "allow-run", "allow-env", "allow-net"]) {
    this.permissions = permissions;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const result = spawnSync("deno", ["--version"], { encoding: "utf-8" });
      return result.status === 0;
    } catch {
      return false;
    }
  }

  async runSkill(skillIR: SkillIR, prompt: string, options: HostRunnerOptions): Promise<HostRunResult> {
    const tempDir = mkdtempSync(join(process.cwd(), ".skillc-eval-deno-"));
    
    const scriptPath = join(tempDir, "run.ts");
    const scriptContent = this.generateDenoScript(skillIR);
    writeFileSync(scriptPath, scriptContent, "utf-8");
    
    const denoArgs = ["run", ...this.permissions, scriptPath];
    
    const startTime = Date.now();
    const result = spawnSync("deno", denoArgs, {
      cwd: options.workingDir || tempDir,
      encoding: "utf-8",
      timeout: options.timeoutMs || 120000,
    });
    const latencyMs = Date.now() - startTime;
    
    const tokensUsed = estimateTokens((result.stdout ?? "") + (result.stderr ?? ""));
    
    return {
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      status: result.status ?? 1,
      latencyMs,
      tokensUsed,
      costUsd: estimateCost(tokensUsed),
    };
  }

  private generateDenoScript(skillIR: SkillIR): string {
    const { checks, actions, steps } = extractScriptBlocks(skillIR);
    
    const checksJson = JSON.stringify(checks.map(c => ({ name: c.id, kind: c.kind, params: c.params, onFail: c.onFail })), null, 2);
    const actionsJson = JSON.stringify(actions.map(a => ({ name: a.id, command: a.command, args: a.args })), null, 2);
    const stepsJson = JSON.stringify(steps.map(s => ({ name: s.id, instruction: s.instruction, order: s.order })), null, 2);
    
    return `// Auto-generated by skillc for Deno
// Skill: ${skillIR.meta.name}

interface Check { name: string; kind: string; params: Record<string, unknown>; onFail: string }
interface Action { name: string; command: string; args: string[] }

const checks: Check[] = ${checksJson};
const actions: Action[] = ${actionsJson};
const steps = ${stepsJson};

async function runCheck(check: Check): Promise<{ ok: boolean; message: string }> {
  switch (check.kind) {
    case "file": {
      try {
        await Deno.stat(check.params.path as string);
        return { ok: true, message: "File exists: " + check.params.path };
      } catch {
        return { ok: false, message: "File not found: " + check.params.path };
      }
    }
    case "json": {
      try {
        const content = await Deno.readTextFile(check.params.path as string);
        JSON.parse(content);
        return { ok: true, message: "Valid JSON: " + check.params.path };
      } catch (e) {
        return { ok: false, message: "Invalid JSON: " + e.message };
      }
    }
    case "exit": {
      const cmd = new Deno.Command(check.params.command as string, {
        args: (check.params.args as string[]) || [],
        stdout: "piped",
        stderr: "piped",
      });
      const result = await cmd.output();
      return { ok: result.success, message: result.success ? "Command succeeded" : "Command failed" };
    }
    default:
      return { ok: false, message: "Unknown check kind: " + check.kind };
  }
}

async function runAction(action: Action): Promise<{ ok: boolean; message: string }> {
  const cmd = new Deno.Command(action.command, {
    args: action.args,
    stdout: "piped",
    stderr: "piped",
  });
  const result = await cmd.output();
  return { ok: result.success, message: result.success ? "Action succeeded" : "Action failed" };
}

async function main() {
  console.error("[skillc] Running skill: ${skillIR.meta.name}");
  console.error("[skillc] Checks: " + checks.length + ", Actions: " + actions.length + ", Steps: " + steps.length);

  for (const step of steps.sort((a, b) => a.order - b.order)) {
    console.error("[skillc] Step: " + step.name);
    console.log(JSON.stringify({ type: "step", name: step.name, instruction: step.instruction, order: step.order }));
  }

  for (const check of checks) {
    console.error("[skillc] Check: " + check.name);
    const result = await runCheck(check);
    console.log(JSON.stringify({ type: "check", name: check.name, ...result }));
    if (!result.ok && check.onFail === "stop") {
      console.error("[skillc] Check failed, stopping: " + check.name);
      Deno.exit(1);
    }
  }

  for (const action of actions) {
    console.error("[skillc] Action: " + action.name);
    const result = await runAction(action);
    console.log(JSON.stringify({ type: "action", name: action.name, ...result }));
    if (!result.ok) {
      console.error("[skillc] Action failed: " + action.name);
      Deno.exit(1);
    }
  }

  console.error("[skillc] Completed successfully");
}

main().catch(e => {
  console.error("[skillc] Fatal error: " + e.message);
  Deno.exit(1);
});
`;
  }

  cleanup(): void {
    // No persistent state to clean up
  }
}

class ClaudeCodeRunner implements HostRunner {
  name: HostType = "claude-code";
  private claudeCodePath: string;

  constructor(claudeCodePath: string = "claude") {
    this.claudeCodePath = claudeCodePath;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const result = spawnSync(this.claudeCodePath, ["--version"], { encoding: "utf-8" });
      return result.status === 0;
    } catch {
      return false;
    }
  }

  async runSkill(skillIR: SkillIR, prompt: string, options: HostRunnerOptions): Promise<HostRunResult> {
    const tempDir = mkdtempSync(join(process.cwd(), ".skillc-eval-claude-"));
    const skillDir = join(tempDir, "skill");
    
    // Write skill files for Claude Code
    const { generateSkillMarkdown } = await import("@skillc/core/emit/skill");
    const skillMd = generateSkillMarkdown(skillIR, { maxTokens: 5000 });
    
    // Create .claude/skills directory structure
    const claudeSkillDir = join(skillDir, ".claude", "skills", skillIR.meta.name);
    const scriptsDir = join(claudeSkillDir, "scripts");
    
    // This is a simplified implementation - in reality you'd need to emit the full skill structure
    // For now, we'll run via the local script runner as a fallback
    const localRunner = new LocalHostRunner();
    return localRunner.runSkill(skillIR, prompt, options);
  }

  cleanup(): void {
    // No persistent state to clean up
  }
}

class CursorRunner implements HostRunner {
  name: HostType = "cursor";
  private cursorPath: string;

  constructor(cursorPath: string = "cursor") {
    this.cursorPath = cursorPath;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const result = spawnSync(this.cursorPath, ["--version"], { encoding: "utf-8" });
      return result.status === 0;
    } catch {
      return false;
    }
  }

  async runSkill(skillIR: SkillIR, prompt: string, options: HostRunnerOptions): Promise<HostRunResult> {
    // Cursor doesn't have a direct CLI for skill execution
    // Fall back to local runner
    const localRunner = new LocalHostRunner();
    return localRunner.runSkill(skillIR, prompt, options);
  }

  cleanup(): void {
    // No persistent state to clean up
  }
}

function getHostRunner(host: HostType, options: HostRunnerOptions): HostRunner {
  switch (host) {
    case "claude-code":
      return new ClaudeCodeRunner(options.claudeCodePath);
    case "cursor":
      return new CursorRunner(options.cursorPath);
    case "docker":
      return new DockerSandboxRunner(options.sandboxOptions);
    case "deno":
      return new DenoSandboxRunner(options.denoPermissions);
    case "local":
    default:
      return new LocalHostRunner();
  }
}

export async function runEvalHarness(options: EvalHarnessOptions): Promise<EvalSummary> {
  const { skillIR, cases, host = "local", llmJudge, dryRun = true, hostOptions = {}, cache } = options;
  
  const hostRunner = getHostRunner(host, hostOptions);
  
  try {
    // Check if host is available
    const available = await hostRunner.isAvailable();
    if (!available) {
      throw new Error("Host " + host + " is not available");
    }
    
    const results: EvalResult[] = [];
    
    for (const testCase of cases) {
      const startTime = Date.now();
      const errors: string[] = [];
      const details: Record<string, unknown> = {};
      
      // Check cache first
      const irHash = skillIR.hash ?? "";
      if (cache) {
        const cached = cache.get(irHash, testCase.prompt);
        if (cached) {
          results.push({
            caseName: testCase.name,
            passed: cached.passed,
            triggerMatched: cached.triggerMatched,
            expectedTrigger: cached.expectedTrigger,
            triggerPrecision: cached.triggerMatched && cached.expectedTrigger ? 1 : cached.triggerMatched ? 0 : cached.expectedTrigger ? 0 : 1,
            triggerRecall: cached.expectedTrigger ? (cached.triggerMatched ? 1 : 0) : 1,
            taskSuccess: cached.taskSuccess,
            latencyMs: cached.latencyMs,
            tokensUsed: cached.tokensUsed,
            costUsd: cached.costUsd,
            errors: cached.errors,
            details: cached.details,
          });
          continue;
        }
      }
      
      // Check trigger match
      const triggerMatched = checkTriggerMatch(skillIR, testCase.prompt);
      const expectedTrigger = testCase.expectedTrigger;
      
      let taskSuccess = false;
      let tokensUsed = 0;
      let costUsd = 0;
      let scriptResult: HostRunResult | null = null;
      
      if (triggerMatched || testCase.files) {
        // Run the skill using the appropriate host runner
        scriptResult = await hostRunner.runSkill(skillIR, testCase.prompt, hostOptions);
        
        if (scriptResult.status === 0) {
          taskSuccess = true;
        } else {
          errors.push("Script exited with code " + scriptResult.status + ": " + scriptResult.stderr);
        }
        
        tokensUsed = scriptResult.tokensUsed ?? estimateTokens((scriptResult.stdout ?? "") + (scriptResult.stderr ?? ""));
        costUsd = scriptResult.costUsd ?? estimateCost(tokensUsed);
        
        // If LLM judge is provided, evaluate response quality
        if (llmJudge && scriptResult.stdout) {
          const judgeResult = await runLLMJudge(
            llmJudge,
            testCase.prompt,
            scriptResult.stdout,
            testCase.expectedOutcome === "success" ? "completed successfully" : "failed"
          );
          details.llmJudgeScore = judgeResult.score;
          details.llmJudgeReasoning = judgeResult.reasoning;
          
          if (judgeResult.score < 0.7) {
            taskSuccess = false;
            errors.push("LLM judge score below threshold: " + judgeResult.score);
          }
        }
      } else if (!triggerMatched && !expectedTrigger) {
        taskSuccess = true;
      }
      
      const latencyMs = scriptResult?.latencyMs ?? (Date.now() - startTime);
      
      // Calculate trigger metrics
      const triggerPrecision = triggerMatched && expectedTrigger ? 1 : triggerMatched ? 0 : expectedTrigger ? 0 : 1;
      const triggerRecall = expectedTrigger ? (triggerMatched ? 1 : 0) : 1;
      
      const passed = triggerMatched === expectedTrigger && taskSuccess && errors.length === 0;
      
      const verdict: any = {
        passed,
        triggerMatched,
        expectedTrigger,
        taskSuccess,
        latencyMs,
        tokensUsed,
        costUsd,
        errors,
        details,
      };
      
      if (cache) {
        cache.set(irHash, testCase.prompt, verdict);
      }
      
      results.push({
        caseName: testCase.name,
        passed,
        triggerMatched,
        expectedTrigger,
        triggerPrecision,
        triggerRecall,
        taskSuccess,
        latencyMs,
        tokensUsed,
        costUsd,
        errors,
        details,
      });
    }
    
    // Calculate summary metrics
    const totalCases = cases.length;
    const passed = results.filter(r => r.passed).length;
    const failed = totalCases - passed;
    
    const triggerTP = results.filter(r => r.triggerMatched && r.expectedTrigger).length;
    const triggerFP = results.filter(r => r.triggerMatched && !r.expectedTrigger).length;
    const triggerFN = results.filter(r => !r.triggerMatched && r.expectedTrigger).length;
    
    const triggerPrecision = triggerTP / (triggerTP + triggerFP) || 0;
    const triggerRecall = triggerTP / (triggerTP + triggerFN) || 0;
    const triggerF1 = triggerPrecision + triggerRecall > 0 
      ? 2 * (triggerPrecision * triggerRecall) / (triggerPrecision + triggerRecall) 
      : 0;
    
    const taskSuccessRate = results.filter(r => r.taskSuccess).length / totalCases;
    const avgLatencyMs = results.reduce((sum, r) => sum + r.latencyMs, 0) / totalCases;
    const avgTokens = results.reduce((sum, r) => sum + r.tokensUsed, 0) / totalCases;
    const totalCostUsd = results.reduce((sum, r) => sum + r.costUsd, 0);
    
    return {
      totalCases,
      passed,
      failed,
      triggerPrecision,
      triggerRecall,
      triggerF1,
      taskSuccessRate,
      avgLatencyMs,
      avgTokens,
      totalCostUsd,
      results,
    };
  } finally {
    cleanup();
    hostRunner.cleanup();
  }
}

export function generateEvalReport(summary: EvalSummary): string {
  const lines: string[] = [];
  lines.push("# Evaluation Report");
  lines.push("");
  lines.push("## Summary");
  lines.push("- Total Cases: " + summary.totalCases);
  lines.push("- Passed: " + summary.passed);
  lines.push("- Failed: " + summary.failed);
  lines.push("- Trigger Precision: " + (summary.triggerPrecision * 100).toFixed(1) + "%");
  lines.push("- Trigger Recall: " + (summary.triggerRecall * 100).toFixed(1) + "%");
  lines.push("- Trigger F1: " + (summary.triggerF1 * 100).toFixed(1) + "%");
  lines.push("- Task Success Rate: " + (summary.taskSuccessRate * 100).toFixed(1) + "%");
  lines.push("- Avg Latency: " + summary.avgLatencyMs.toFixed(0) + "ms");
  lines.push("- Avg Tokens: " + summary.avgTokens.toFixed(0));
  lines.push("- Total Cost: $" + summary.totalCostUsd.toFixed(4));
  lines.push("");
  lines.push("## Details");
  lines.push("");
  
  for (const result of summary.results) {
    lines.push("### " + result.caseName);
    lines.push("- Status: " + (result.passed ? "✅ PASS" : "❌ FAIL"));
    lines.push("- Trigger Matched: " + (result.triggerMatched ? "Yes" : "No") + " (Expected: " + (result.expectedTrigger ? "Yes" : "No") + ")");
    lines.push("- Task Success: " + (result.taskSuccess ? "Yes" : "No"));
    lines.push("- Latency: " + result.latencyMs + "ms");
    lines.push("- Tokens: " + result.tokensUsed);
    lines.push("- Cost: $" + result.costUsd.toFixed(4));
    if (result.errors.length > 0) {
      lines.push("- Errors: " + result.errors.join("; "));
    }
    if (result.details.llmJudgeScore !== undefined) {
      lines.push("- LLM Judge Score: " + result.details.llmJudgeScore);
    }
    lines.push("");
  }
  
  return lines.join("\n");
}

export function createEvalFixture(skillIR: SkillIR, cases: EvalCase[]): object {
  return {
    skillIR,
    evalCases: cases,
    timestamp: new Date().toISOString(),
    version: "0.1",
  };
}

// LLM-as-judge for semantic trigger matching
export interface SemanticJudgeOptions {
  provider: "openai" | "anthropic" | "custom";
  apiKey?: string;
  model?: string;
  customEvaluate?: (prompt: string, expectedTriggers: string[]) => Promise<{ matches: boolean; confidence: number; reasoning: string }>;
}

export async function createSemanticTriggerJudge(options: SemanticJudgeOptions): Promise<LLMJudge> {
  const { provider, apiKey, model, customEvaluate } = options;
  
  if (customEvaluate) {
    return {
      async evaluate(prompt: string, response: string, expected: string) {
        const expectedTriggers = expected.split(",").map(s => s.trim());
        const result = await customEvaluate(prompt, expectedTriggers);
        return { score: result.matches ? result.confidence : 1 - result.confidence, reasoning: result.reasoning };
      }
    };
  }
  
  if (provider === "openai") {
    let OpenAI: any;
    try {
      const openai = await import("openai");
      OpenAI = openai.OpenAI;
    } catch {
      throw new Error("OpenAI package not installed. Run: npm install openai");
    }
    const client = new OpenAI({ apiKey: apiKey || process.env.OPENAI_API_KEY });
    const judgeModel = model || "gpt-4-turbo";
    
    return {
      async evaluate(prompt: string, response: string, expected: string) {
        const systemPrompt = "You are evaluating whether an agent's response correctly addresses the user's prompt. " +
          "The expected outcome is: " + expected +
          " Return a JSON object with: { \"score\": number (0-1), \"reasoning\": string }";
        
        const completion = await client.chat.completions.create({
          model: judgeModel,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: "Prompt: " + prompt + "\n\nResponse: " + response },
          ],
          response_format: { type: "json_object" },
          temperature: 0,
        });
        
        const result = JSON.parse(completion.choices[0].message.content || '{"score": 0, "reasoning": "Parse error"}');
        return { score: result.score, reasoning: result.reasoning };
      }
    };
  }
  
  if (provider === "anthropic") {
    let Anthropic: any;
    try {
      const anthropic = await import("@anthropic-ai/sdk");
      Anthropic = anthropic.Anthropic;
    } catch {
      throw new Error("Anthropic SDK not installed. Run: npm install @anthropic-ai/sdk");
    }
    const client = new Anthropic({ apiKey: apiKey || process.env.ANTHROPIC_API_KEY });
    const judgeModel = model || "claude-3-sonnet-20240229";
    
    return {
      async evaluate(prompt: string, response: string, expected: string) {
        const systemPrompt = "You are evaluating whether an agent's response correctly addresses the user's prompt. " +
          "The expected outcome is: " + expected +
          " Return a JSON object with: { \"score\": number (0-1), \"reasoning\": string }";
        
        const completion = await client.messages.create({
          model: judgeModel,
          max_tokens: 500,
          system: systemPrompt,
          messages: [
            { role: "user", content: "Prompt: " + prompt + "\n\nResponse: " + response },
          ],
          temperature: 0,
        });
        
        const text = completion.content[0].type === "text" ? completion.content[0].text : "{}";
        const result = JSON.parse(text);
        return { score: result.score, reasoning: result.reasoning };
      }
    };
  }
  
  throw new Error("Unsupported provider: " + provider);
}

// Semantic trigger matching judge
export async function createSemanticTriggerMatcher(expectedTriggers: string[], options: SemanticJudgeOptions): Promise<(prompt: string) => Promise<{ matches: boolean; confidence: number; reasoning: string }>> {
  const judge = await createSemanticTriggerJudge(options);
  
  return async (prompt: string) => {
    const expected = expectedTriggers.join(", ");
    const result = await judge.evaluate(prompt, "", expected);
    return {
      matches: result.score > 0.5,
      confidence: result.score,
      reasoning: result.reasoning,
    };
  };
}

export { cleanup };
