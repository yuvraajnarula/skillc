import type { SkillIR, ActionBlock } from "@skillc/core";
import * as fs from "fs";

export interface CommandPolicy {
  version: "1.0";
  defaultAction: "allow" | "deny";
  allowlist: CommandRule[];
  denylist: CommandRule[];
  environmentOverrides?: Record<string, { allowlist?: CommandRule[]; denylist?: CommandRule[] }>;
}

export interface CommandRule {
  command: string; // Exact match or glob pattern
  args?: string[]; // Optional args pattern
  description?: string;
  severity?: "info" | "warning" | "critical";
  requiresApproval?: boolean;
  allowedEnvironments?: string[];
  deniedEnvironments?: string[];
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  matchedRule?: CommandRule;
  reason: string;
  severity: "info" | "warning" | "critical";
  requiresApproval: boolean;
}

export function loadPolicyFromFile(policyPath: string): CommandPolicy {
  const content = fs.readFileSync(policyPath, "utf-8");
  return JSON.parse(content);
}

export function evaluateCommand(
  policy: CommandPolicy,
  command: string,
  args: string[],
  environment: string = "default"
): PolicyEvaluationResult {
  // Check environment-specific overrides first
  const envOverrides = policy.environmentOverrides?.[environment];
  const effectiveAllowlist = envOverrides?.allowlist ?? policy.allowlist;
  const effectiveDenylist = envOverrides?.denylist ?? policy.denylist;
  
  // Check denylist first (deny takes precedence)
  for (const rule of effectiveDenylist) {
    if (matchCommandRule(command, args, rule)) {
      return {
        allowed: false,
        matchedRule: rule,
        reason: `Command denied by policy: ${rule.description || rule.command}`,
        severity: rule.severity || "critical",
        requiresApproval: false,
      };
    }
  }
  
  // Check allowlist
  for (const rule of effectiveAllowlist) {
    if (matchCommandRule(command, args, rule)) {
      return {
        allowed: true,
        matchedRule: rule,
        reason: `Command allowed by policy: ${rule.description || rule.command}`,
        severity: rule.severity || "info",
        requiresApproval: rule.requiresApproval || false,
      };
    }
  }
  
  // Default action
  return {
    allowed: policy.defaultAction === "allow",
    reason: policy.defaultAction === "allow" 
      ? "Command allowed by default policy" 
      : "Command denied by default policy",
    severity: policy.defaultAction === "allow" ? "info" : "warning",
    requiresApproval: false,
  };
}

function matchCommandRule(command: string, args: string[], rule: CommandRule): boolean {
  // Match command (support glob patterns)
  const commandPattern = rule.command
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  
  if (!new RegExp(`^${commandPattern}$`, "i").test(command)) {
    return false;
  }
  
  // If args pattern specified, match args
  if (rule.args && rule.args.length > 0) {
    const argsString = args.join(" ");
    const argsPattern = rule.args
      .map(a => a.replace(/\*/g, ".*").replace(/\?/g, "."))
      .join(" ");
    
    if (!new RegExp(`^${argsPattern}$`).test(argsString)) {
      return false;
    }
  }
  
  return true;
}

export function createDefaultPolicy(): CommandPolicy {
  return {
    version: "1.0",
    defaultAction: "deny",
    allowlist: [
      { command: "npm", args: ["run", "lint"], description: "Run linter" },
      { command: "npm", args: ["run", "typecheck"], description: "Run type checker" },
      { command: "npm", args: ["test"], description: "Run tests" },
      { command: "git", args: ["status"], description: "Check git status" },
      { command: "git", args: ["diff"], description: "Show git diff" },
      { command: "node", description: "Run Node.js scripts" },
      { command: "python", description: "Run Python scripts" },
    ],
    denylist: [
      { command: "rm", args: ["-rf", "*"], description: "Recursive force delete", severity: "critical" },
      { command: "rm", description: "Recursive force delete", severity: "critical" },
      { command: "git", args: ["push", "--force"], description: "Force push", severity: "critical" },
      { command: "docker", args: ["rm", "-f"], description: "Force remove container", severity: "critical" },
      { command: "kubectl", args: ["delete"], description: "Delete Kubernetes resources", severity: "critical" },
      { command: "terraform", args: ["destroy"], description: "Destroy infrastructure", severity: "critical" },
      { command: "dd", description: "Disk copy utility", severity: "critical" },
      { command: "mkfs", description: "Create filesystem", severity: "critical" },
      { command: "fdisk", description: "Partition disk", severity: "critical" },
      { command: "shutdown", description: "System shutdown", severity: "critical" },
      { command: "reboot", description: "System reboot", severity: "critical" },
    ],
  };
}

export function mergePolicyWithSkillIR(policy: CommandPolicy, skillIR: SkillIR): CommandPolicy {
  const skillActions = skillIR.blocks.filter(b => b.type === "Action") as ActionBlock[];
  
  // Add skill actions to allowlist if not already present
  for (const action of skillActions) {
    const exists = policy.allowlist.some(r => 
      r.command === action.command && 
      JSON.stringify(r.args) === JSON.stringify(action.args)
    );
    
    if (!exists) {
      policy.allowlist.push({
        command: action.command,
        args: action.args,
        description: `Skill action: ${action.id}`,
        severity: "info",
      });
    }
  }
  
  return policy;
}

export function generatePolicyFile(policy: CommandPolicy, outputPath: string): void {
  fs.writeFileSync(outputPath, JSON.stringify(policy, null, 2), "utf-8");
}