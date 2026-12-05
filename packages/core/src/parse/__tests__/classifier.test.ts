import { describe, expect, it } from "vitest";
import { classifyNodes } from "../classifier.js";
import { extractNodesWithLocation, parseSkillSource } from "../ast.js";

function classify(source: string) {
  const { meta, ast } = parseSkillSource(source);
  return classifyNodes(extractNodesWithLocation(ast, source), meta).map(({ block }) => block);
}

describe("classifyNodes", () => {
  it("uses frontmatter globs for Trigger blocks without a Triggers section", () => {
    const blocks = classify(`---
name: example
description: example skill
globs:
  - "**/*.ts"
  - "**/*.md"
---

## Rules
- Keep changes focused.
`);

    expect(blocks.find(block => block.type === "Trigger")).toMatchObject({
      type: "Trigger",
      globs: ["**/*.ts", "**/*.md"],
    });
  });

  it("classifies code fences in Actions as actions, not checks", () => {
    const blocks = classify(`---
name: example
description: example skill
---

## Actions
\`\`\`bash
npm run typecheck
\`\`\`
`);

    expect(blocks.filter(block => block.type === "Check")).toHaveLength(0);
    expect(blocks.filter(block => block.type === "Action")).toHaveLength(1);
    expect(blocks.find(block => block.type === "Action")).toMatchObject({
      command: "npm",
      args: ["run", "typecheck"],
    });
  });

  it("keeps nested list items inside their parent step", () => {
    const blocks = classify(`---
name: example
description: example skill
---

## Steps
1. Prepare the project
   - Install dependencies
   - Run the test suite
`);
    const steps = blocks.filter(block => block.type === "Step");

    expect(steps).toHaveLength(1);
    const step = steps[0];
    expect(step?.type).toBe("Step");
    if (step?.type === "Step") {
      expect(step.instruction).toContain("- Install dependencies");
      expect(step.instruction).toContain("- Run the test suite");
    }
  });

  it("does not mistake words containing action substrings for Actions sections", () => {
    const blocks = classify(`---
name: example
description: example skill
---

## Reactions
- Record the reaction.
`);

    expect(blocks.filter(block => block.type === "Action")).toHaveLength(0);
  });

  it("assigns stable, unique block IDs across compilations", () => {
    const source = `---
name: example
description: example skill
---

## Rules
- First rule.
- Second rule.
`;
    const first = classify(source);
    const second = classify(source);
    const firstIds = first.map(block => block.id);

    expect(firstIds).toEqual(second.map(block => block.id));
    expect(new Set(firstIds).size).toBe(firstIds.length);
  });
});
