import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { parseSkillSource, extractNodesWithLocation, classifyNodes, extractBlocks, buildGraph, computeIRHash } from "@skillc/core";
import { runEvalHarness, type EvalCase } from "../src/harness.js";

const testSkillSource = `---
name: "test-skill"
description: "Test skill for evaluation"
globs: ["**/*.ts"]
---

# Test Skill

## Triggers
phrase: "run test", "execute test"
globs: "**/*.ts"

## Steps
- First step
- Second step

## Checks
- File: package.json exists

## Actions
\`\`\`bash
echo "hello"
\`\`\`
`;

function createTestIR() {
  const { meta, ast, contentLines } = parseSkillSource(testSkillSource);
  const nodes = extractNodesWithLocation(ast, testSkillSource);
  const classifiedBlocks = classifyNodes(nodes, meta);
  const blocks = extractBlocks(classifiedBlocks);
  const edges = buildGraph(blocks);
  
  return {
    version: "0.1" as const,
    meta: meta as any,
    blocks,
    edges,
    hash: computeIRHash({ version: "0.1", meta: meta as any, blocks, edges }),
  };
}

describe("runEvalHarness", () => {
  let ir: ReturnType<typeof createTestIR>;
  
  beforeEach(() => {
    ir = createTestIR();
  });
  
  afterEach(() => {
    // cleanup handled by harness
  });
  
  it("should evaluate positive trigger cases", async () => {
    const cases: EvalCase[] = [
      { name: "positive-trigger-1", prompt: "run test please", expectedTrigger: true },
      { name: "positive-trigger-2", prompt: "execute test now", expectedTrigger: true },
      { name: "negative-trigger-1", prompt: "what is the weather", expectedTrigger: false },
    ];
    
    const summary = await runEvalHarness({ skillIR: ir, cases, dryRun: true });
    
    expect(summary.totalCases).toBe(3);
    expect(summary.passed).toBeGreaterThanOrEqual(2);
    expect(summary.triggerPrecision).toBeGreaterThan(0);
    expect(summary.triggerRecall).toBeGreaterThan(0);
  });
  
  it("should run skill script in dry-run mode", async () => {
    const cases: EvalCase[] = [
      { name: "dry-run-test", prompt: "run test", expectedTrigger: true, expectedOutcome: "success" },
    ];
    
    const summary = await runEvalHarness({ skillIR: ir, cases, dryRun: true });
    
    expect(summary.totalCases).toBe(1);
    expect(summary.results[0].latencyMs).toBeGreaterThan(0);
  });
});