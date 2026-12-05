import type { EvaluationResult, EvaluationContext } from "./evaluate.js";

export interface AuditEntry {
  timestamp: number;
  skillName: string;
  context: EvaluationContext;
  result: EvaluationResult;
  decision: "allow" | "gate" | "block";
}

export class AuditLog {
  private entries: AuditEntry[] = [];

  log(entry: AuditEntry): void {
    this.entries.push(entry);
  }

  getEntries(): AuditEntry[] {
    return [...this.entries];
  }

  getEntriesBySkill(skillName: string): AuditEntry[] {
    return this.entries.filter((e) => e.skillName === skillName);
  }

  getBlockedEntries(): AuditEntry[] {
    return this.entries.filter((e) => e.decision === "block" || e.decision === "gate");
  }

  clear(): void {
    this.entries = [];
  }
}

export const auditLog = new AuditLog();

export function createAuditEntry(
  skillName: string,
  context: EvaluationContext,
  result: EvaluationResult
): AuditEntry {
  let decision: "allow" | "gate" | "block";
  if (result.allowed) {
    decision = "allow";
  } else if (result.gate === "approval-required") {
    decision = "gate";
  } else {
    decision = "block";
  }

  return {
    timestamp: Date.now(),
    skillName,
    context,
    result,
    decision,
  };
}

export function formatAuditEntry(entry: AuditEntry): string {
  const time = new Date(entry.timestamp).toISOString();
  const status = entry.decision === "allow" ? "✓ ALLOW" : entry.decision === "gate" ? "⚠ GATE" : "✗ BLOCK";
  return `[${time}] ${status} ${entry.skillName} - ${entry.result.reason}`;
}

export function formatAuditSummary(entries: AuditEntry[]): string {
  const total = entries.length;
  const allowed = entries.filter((e) => e.decision === "allow").length;
  const gated = entries.filter((e) => e.decision === "gate").length;
  const blocked = entries.filter((e) => e.decision === "block").length;

  return `Audit Summary:
  Total: ${total}
  Allowed: ${allowed}
  Gated: ${gated}
  Blocked: ${blocked}`;
}