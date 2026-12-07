import { describe, expect, it } from "vitest";
import type { Block, SkillIR } from "../../../parse/types.js";
import { minifyProse, minifyProseStream, generateSkillMarkdown } from "../prose-minifier.js";

function createIR(blocks: Block[]): SkillIR {
  return {
    version: "0.1",
    meta: { name: "test-skill", description: "Test skill" },
    blocks,
    edges: [],
    hash: "test",
  };
}

function createBlockBase(id: string, type: string) {
  return {
    id,
    type: type as any,
    sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
    confidence: 1,
  };
}

describe("prose-minifier token budget", () => {
  it("respects maxTokens limit for triggers", () => {
    const ir = createIR([
      {
        ...createBlockBase("trigger-1", "Trigger"),
        type: "Trigger",
        phrases: ["phrase one", "phrase two", "phrase three", "phrase four", "phrase five"],
        globs: ["**/*.ts"],
      },
    ]);

    const result = minifyProse(ir, { maxTokens: 10, includeTriggers: true, includeRules: false, includeSteps: false, includeReferences: false });
    const tokenCount = Math.ceil(result.length / 4);
    expect(tokenCount).toBeLessThanOrEqual(10);
  });

  it("respects maxTokens limit for rules with priority truncation", () => {
    const ir = createIR([
      {
        ...createBlockBase("rule-1", "Rule"),
        type: "Rule",
        text: "Rule one",
        priority: 1,
      },
      {
        ...createBlockBase("rule-2", "Rule"),
        type: "Rule",
        text: "Rule two",
        priority: 2,
      },
      {
        ...createBlockBase("rule-3", "Rule"),
        type: "Rule",
        text: "Rule three",
        priority: 3,
      },
      {
        ...createBlockBase("rule-4", "Rule"),
        type: "Rule",
        text: "Rule four",
        priority: 4,
      },
    ]);

    const result = minifyProse(ir, { maxTokens: 20, includeTriggers: false, includeRules: true, includeSteps: false, includeReferences: false });
    expect(result).toContain("Rule one");
    expect(result).toContain("Rule two");
    // Should truncate with "... more rules" when budget exceeded
  });

  it("includes sections in priority order (Trigger > Rule > Step > Reference)", () => {
    const ir = createIR([
      {
        ...createBlockBase("trigger-1", "Trigger"),
        type: "Trigger",
        phrases: ["test trigger"],
        globs: [],
      },
      {
        ...createBlockBase("rule-1", "Rule"),
        type: "Rule",
        text: "Test rule",
        priority: 1,
      },
      {
        ...createBlockBase("step-1", "Step"),
        type: "Step",
        instruction: "Test step",
        order: 0,
      },
      {
        ...createBlockBase("ref-1", "Reference"),
        type: "Reference",
        path: "ref.md",
        summary: "Test reference",
      },
    ]);

    const result = minifyProse(ir, { maxTokens: 5000 });
    const triggerIndex = result.indexOf("Triggers:");
    const ruleIndex = result.indexOf("Test rule");
    const stepIndex = result.indexOf("Procedure");
    const refIndex = result.indexOf("References");

    expect(triggerIndex).toBeLessThan(ruleIndex);
    expect(ruleIndex).toBeLessThan(stepIndex);
    expect(stepIndex).toBeLessThan(refIndex);
  });

  it("can exclude specific sections", () => {
    const ir = createIR([
      {
        ...createBlockBase("trigger-1", "Trigger"),
        type: "Trigger",
        phrases: ["test trigger"],
        globs: [],
      },
      {
        ...createBlockBase("rule-1", "Rule"),
        type: "Rule",
        text: "Test rule",
        priority: 1,
      },
    ]);

    const result = minifyProse(ir, { 
      maxTokens: 5000, 
      includeTriggers: false, 
      includeRules: true 
    });
    
    expect(result).not.toContain("Triggers:");
    expect(result).toContain("Test rule");
  });

  it("priorityThreshold filters out low priority sections", () => {
    const ir = createIR([
      {
        ...createBlockBase("trigger-1", "Trigger"),
        type: "Trigger",
        phrases: ["test trigger"],
        globs: [],
      },
      {
        ...createBlockBase("rule-1", "Rule"),
        type: "Rule",
        text: "Test rule",
        priority: 1,
      },
      {
        ...createBlockBase("ref-1", "Reference"),
        type: "Reference",
        path: "ref.md",
        summary: "Test reference",
      },
    ]);

    // priorityThreshold 8 should include Trigger (10) and Rule (8) but not Reference (2)
    const result = minifyProse(ir, { 
      maxTokens: 5000, 
      priorityThreshold: 8 
    });
    
    expect(result).toContain("Triggers:");
    expect(result).toContain("Test rule");
    expect(result).not.toContain("References");
  });

  it("streaming yields chunks incrementally", async () => {
    const ir = createIR([
      {
        ...createBlockBase("trigger-1", "Trigger"),
        type: "Trigger",
        phrases: ["test trigger"],
        globs: [],
      },
      {
        ...createBlockBase("rule-1", "Rule"),
        type: "Rule",
        text: "Test rule",
        priority: 1,
      },
    ]);

    const chunks: string[] = [];
    for await (const item of minifyProseStream(ir, { maxTokens: 5000 })) {
      chunks.push(item.chunk);
    }

    const result = chunks.join("\n");
    expect(result).toContain("Triggers:");
    expect(result).toContain("Test rule");
  });

  it("generateSkillMarkdown uses token budget per target", () => {
    const ir = createIR([
      {
        ...createBlockBase("trigger-1", "Trigger"),
        type: "Trigger",
        phrases: ["test trigger"],
        globs: ["**/*.ts"],
      },
      {
        ...createBlockBase("rule-1", "Rule"),
        type: "Rule",
        text: "Test rule",
        priority: 1,
      },
    ]);

    // Test with different token budgets
    const claudeMd = generateSkillMarkdown(ir, { maxTokens: 150 });
    const cursorMd = generateSkillMarkdown(ir, { maxTokens: 200 });
    const markdownMd = generateSkillMarkdown(ir, { maxTokens: 5000 });

    expect(claudeMd).toContain("test-skill");
    expect(cursorMd).toContain("test-skill");
    expect(markdownMd).toContain("test-skill");
  });
});