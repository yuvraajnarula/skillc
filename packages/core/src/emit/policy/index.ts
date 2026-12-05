import type { SkillIR, Block, Edge } from "../../parse/types.js";
import { createHash } from "crypto";

export interface TriggerRule {
  phrases: string[];
  globs: string[];
  negativePhrases?: string[];
}

export interface PreconditionRule {
  id: string;
  kind: "file" | "json" | "yaml" | "regex" | "exit" | "content";
  params: Record<string, unknown>;
  onFail: "gate" | "warn" | "stop";
  expectedExitCode?: number;
}

export interface ActionRule {
  id: string;
  command: string;
  args: string[];
  risk: "low" | "medium" | "high";
  requiresApproval: boolean;
  shell?: boolean;
  cwd?: string;
  env?: Record<string, string>;
}

export interface GateManifest {
  version: "0.1";
  irHash: string;
  triggers: TriggerRule[];
  preconditions: PreconditionRule[];
  actions: ActionRule[];
  metadata: {
    skillName: string;
    skillVersion?: string;
    compiledAt: number;
  };
}

export function emitGateManifest(ir: SkillIR): GateManifest {
  const triggers = ir.blocks.filter((b): b is Block & { type: "Trigger" } => b.type === "Trigger");
  const checks = ir.blocks.filter((b): b is Block & { type: "Check" } => b.type === "Check");
  const actions = ir.blocks.filter((b): b is Block & { type: "Action" } => b.type === "Action");

  const triggerRules: TriggerRule[] = triggers.map((t) => ({
    phrases: (t as any).phrases ?? [],
    globs: (t as any).globs ?? [],
    negativePhrases: (t as any).negativePhrases ?? [],
  }));

  const preconditionRules: PreconditionRule[] = checks.map((c) => {
    const check = c as any;
    return {
      id: check.id,
      kind: check.kind,
      params: check.params,
      onFail: check.onFail === "stop" ? "gate" : check.onFail,
      expectedExitCode: check.expectedExitCode,
    };
  });

  const actionRules: ActionRule[] = actions.map((a) => {
    const action = a as any;
    return {
      id: action.id,
      command: action.command,
      args: action.args ?? [],
      risk: classifyRisk(action.command, action.args),
      requiresApproval: shouldRequireApproval(action.command, action.args),
      shell: action.shell,
      cwd: action.cwd,
      env: action.env,
    };
  });

  const manifest: GateManifest = {
    version: "0.1",
    irHash: ir.hash,
    triggers: triggerRules,
    preconditions: preconditionRules,
    actions: actionRules,
    metadata: {
      skillName: ir.meta.name,
      skillVersion: ir.meta.version,
      compiledAt: Date.now(),
    },
  };

  return manifest;
}

function classifyRisk(command: string, args: string[]): "low" | "medium" | "high" {
  const fullCmd = `${command} ${args.join(" ")}`.toLowerCase();

  const highRiskPatterns = [
    /rm\s+-rf/,
    /git\s+push\s+.*--force/,
    /git\s+push\s+.*-f\b/,
    /docker\s+rm/,
    /kubectl\s+delete/,
    /terraform\s+destroy/,
    /npm\s+unpublish/,
    /aws\s+.*\s+delete/,
    /gcloud\s+.*\s+delete/,
    /az\s+.*\s+delete/,
    /drop\s+table/,
    /delete\s+from/,
    /truncate\s+table/,
    /dd\s+if=/,
    /mkfs/,
    /fdisk/,
    /parted/,
    /shutdown/,
    /reboot/,
    /poweroff/,
    /halt/,
  ];

  const mediumRiskPatterns = [
    /git\s+commit/,
    /git\s+merge/,
    /git\s+rebase/,
    /npm\s+publish/,
    /npm\s+install/,
    /pip\s+install/,
    /docker\s+build/,
    /docker\s+run/,
    /kubectl\s+apply/,
    /terraform\s+apply/,
    /ansible\s+playbook/,
    /make\s+install/,
    /cp\s+/,
    /mv\s+/,
    /chmod\s+/,
    /chown\s+/,
    /systemctl\s+(start|stop|restart|enable|disable)/,
    /service\s+/,
    /npm\s+run\s+(build|deploy|release|publish)/,
  ];

  for (const pattern of highRiskPatterns) {
    if (pattern.test(fullCmd)) return "high";
  }
  for (const pattern of mediumRiskPatterns) {
    if (pattern.test(fullCmd)) return "medium";
  }
  return "low";
}

function shouldRequireApproval(command: string, args: string[]): boolean {
  return classifyRisk(command, args) === "high";
}

export function serializeGateManifest(manifest: GateManifest): string {
  return JSON.stringify(manifest, null, 2);
}

export function deserializeGateManifest(json: string): GateManifest {
  return JSON.parse(json);
}

export function computeGateManifestHash(manifest: GateManifest): string {
  const hash = createHash("sha256");
  const canonical = JSON.stringify({
    version: manifest.version,
    irHash: manifest.irHash,
    triggers: manifest.triggers,
    preconditions: manifest.preconditions,
    actions: manifest.actions,
  });
  hash.update(canonical);
  return hash.digest("hex").slice(0, 16);
}