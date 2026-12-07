import type { GateManifest } from "@skillc/core";

export interface EvaluationResult {
  allowed: boolean;
  reason: string;
  gate?: string;
  details?: Record<string, unknown>;
}

export interface EvaluationContext {
  skillName: string;
  triggerPhrase?: string;
  filePath?: string;
  actionCommand?: string;
  actionArgs?: string[];
  userConfirmed?: boolean;
}

export function evaluateGate(manifest: GateManifest, context: EvaluationContext): EvaluationResult {
  // Check negative triggers
        if (context.triggerPhrase) {
        for (const trigger of manifest.triggers) {
          if (trigger.negativePhrases?.some((np: string) => context.triggerPhrase!.toLowerCase().includes(np.toLowerCase()))) {
            return {
              allowed: false,
              reason: `Negative trigger matched: ${context.triggerPhrase}`,
              gate: "negative-trigger",
            };
          }
        }
      }

  // Check preconditions
  for (const pre of manifest.preconditions) {
    const result = evaluatePrecondition(pre, context);
    if (!result.allowed) {
      return {
        ...result,
        gate: pre.kind,
      };
    }
  }

  // Check high-risk actions
  if (context.actionCommand) {
    for (const action of manifest.actions) {
      if (action.command === context.actionCommand) {
        if (action.requiresApproval && !context.userConfirmed) {
          return {
            allowed: false,
            reason: `High-risk action requires explicit approval: ${action.command} ${action.args.join(" ")}`,
            gate: "approval-required",
            details: { risk: action.risk },
          };
        }
      }
    }
  }

  return { allowed: true, reason: "All checks passed" };
}

function evaluatePrecondition(pre: GateManifest["preconditions"][0], context: EvaluationContext): EvaluationResult {
  switch (pre.kind) {
    case "file":
      if (context.filePath && pre.params.path === context.filePath) {
        return { allowed: true, reason: `File exists: ${context.filePath}` };
      }
      return {
        allowed: pre.onFail !== "gate",
        reason: `Required file not found: ${pre.params.path}`,
      };
    case "json":
      // Would need actual file content - gate for now
      return { allowed: pre.onFail !== "gate", reason: "JSON validation requires file content" };
    case "exit":
      // Would need to run command - gate for now
      return { allowed: pre.onFail !== "gate", reason: "Exit code validation requires command execution" };
    default:
      return { allowed: true, reason: "Precondition check skipped" };
  }
}

export function evaluateAllGates(manifest: GateManifest, contexts: EvaluationContext[]): EvaluationResult[] {
  return contexts.map((ctx) => evaluateGate(manifest, ctx));
}