import { describe, it, expect } from "vitest";
import {
  scaffoldSkill,
  validateSkillSource,
  compileSkillSource,
  importFromRunbook,
  type ScaffoldOptions,
} from "./author.js";

describe("skill-workflow: author", () => {
  describe("scaffoldSkill", () => {
    it("should create a basic skill with minimal options", () => {
      const options: ScaffoldOptions = {
        name: "test-skill",
        description: "A test skill",
      };

      const result = scaffoldSkill(options);

      expect(result).toContain("name: \"test-skill\"");
      expect(result).toContain("description: \"A test skill\"");
      expect(result).toContain("version: \"1.0.0\"");
      expect(result).toContain("# test-skill");
    });

    it("should include triggers section when provided", () => {
      const options: ScaffoldOptions = {
        name: "test-skill",
        description: "A test skill",
        triggers: ["code review", "pull request"],
        globs: ["**/*.ts", "**/*.js"],
      };

      const result = scaffoldSkill(options);

      expect(result).toContain("## Triggers");
      expect(result).toContain("phrase: \"code review\", \"pull request\"");
      expect(result).toContain("globs: **/*.ts, **/*.js");
    });

    it("should include rules section when provided", () => {
      const options: ScaffoldOptions = {
        name: "test-skill",
        description: "A test skill",
        rules: ["Follow style guide", "Check for security issues"],
      };

      const result = scaffoldSkill(options);

      expect(result).toContain("## Rules");
      expect(result).toContain("- Follow style guide");
      expect(result).toContain("- Check for security issues");
    });

    it("should include steps section when provided", () => {
      const options: ScaffoldOptions = {
        name: "test-skill",
        description: "A test skill",
        steps: ["Analyze code", "Run tests", "Generate report"],
      };

      const result = scaffoldSkill(options);

      expect(result).toContain("## Steps");
      expect(result).toContain("- Analyze code");
      expect(result).toContain("- Run tests");
      expect(result).toContain("- Generate report");
    });

    it("should include checks section when provided", () => {
      const options: ScaffoldOptions = {
        name: "test-skill",
        description: "A test skill",
        checks: ["All tests pass", "No lint errors"],
      };

      const result = scaffoldSkill(options);

      expect(result).toContain("## Checks");
      expect(result).toContain("- All tests pass");
      expect(result).toContain("- No lint errors");
    });

    it("should include actions section when provided", () => {
      const options: ScaffoldOptions = {
        name: "test-skill",
        description: "A test skill",
        actions: ["npm run lint", "npm test"],
      };

      const result = scaffoldSkill(options);

      expect(result).toContain("## Actions");
      expect(result).toContain("```bash\nnpm run lint\n```");
      expect(result).toContain("```bash\nnpm test\n```");
    });

    it("should include references section when provided", () => {
      const options: ScaffoldOptions = {
        name: "test-skill",
        description: "A test skill",
        references: ["https://example.com/doc1", "https://example.com/doc2"],
      };

      const result = scaffoldSkill(options);

      expect(result).toContain("## References");
      expect(result).toContain("- https://example.com/doc1");
      expect(result).toContain("- https://example.com/doc2");
    });

    it("should handle all sections together", () => {
      const options: ScaffoldOptions = {
        name: "complete-skill",
        description: "A complete skill",
        triggers: ["trigger1"],
        globs: ["*.ts"],
        rules: ["rule1"],
        steps: ["step1"],
        checks: ["check1"],
        actions: ["action1"],
        references: ["ref1"],
      };

      const result = scaffoldSkill(options);

      expect(result).toContain("## Triggers");
      expect(result).toContain("## Rules");
      expect(result).toContain("## Steps");
      expect(result).toContain("## Checks");
      expect(result).toContain("## Actions");
      expect(result).toContain("## References");
    });

    it("should escape special characters in YAML frontmatter", () => {
      const options: ScaffoldOptions = {
        name: "skill-with-quotes",
        description: 'Skill with "quotes" and \'apostrophes\'',
        globs: ['**/*.ts', "**/*.js"],
      };

      const result = scaffoldSkill(options);

      expect(result).toContain('name: "skill-with-quotes"');
      expect(result).toContain('description: "Skill with');
      expect(result).toContain('quotes');
      expect(result).toContain('apostrophes');
    });
  });

  describe("validateSkillSource", () => {
    it("should validate a valid skill source", async () => {
      const source = `---
name: "valid-skill"
description: "A valid skill"
version: "1.0.0"
globs: []
alwaysApply: false
---

# valid-skill

## Triggers
phrase: "code review"

## Rules
- Follow style guide

## Steps
- Analyze code

## Checks
- All tests pass

## Actions
\`\`\`bash
npm run lint
\`\`\`

## References
- https://example.com
`;

      const result = await validateSkillSource(source);

      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
    });

    it("should return warnings for skill missing triggers (but still valid)", async () => {
      const source = `---
name: "invalid-skill"
description: "Missing triggers"
version: "1.0.0"
globs: []
alwaysApply: false
---

# invalid-skill

## Rules
- Some rule
`;

      const result = await validateSkillSource(source);

      expect(result.valid).toBe(true); // warnings don't make it invalid
      expect(result.warnings.length).toBeGreaterThan(0);
      expect(result.warnings.some(w => w.includes("No Trigger blocks found"))).toBe(true);
    });

    it("should return warnings for skill with lint issues", async () => {
      const source = `---
name: "warning-skill"
description: "Skill with warnings"
version: "1.0.0"
globs: []
alwaysApply: false
---

# warning-skill

## Triggers
phrase: "review"  // generic trigger phrase

## Rules
- Some rule

## Steps
- Step 1

## Checks
- Check 1

## Actions
\`\`\`bash
echo hello
\`\`\`
`;

      const result = await validateSkillSource(source);

      expect(result.valid).toBe(true); // warnings don't make it invalid
      expect(result.warnings.length).toBeGreaterThan(0);
    });

    it("should handle empty sections gracefully", async () => {
      const source = `---
name: "minimal-skill"
description: "Minimal skill"
version: "1.0.0"
globs: []
alwaysApply: false
---

# minimal-skill

## Triggers
phrase: "test"
`;

      const result = await validateSkillSource(source);

      expect(result.valid).toBe(true);
    });
  });

  describe("compileSkillSource", () => {
    it("should compile a valid skill to claude target", async () => {
      const source = `---
name: "compile-test"
description: "Test compilation"
version: "1.0.0"
globs: []
alwaysApply: false
---

# compile-test

## Triggers
phrase: "code review"

## Rules
- Check for issues

## Actions
\`\`\`bash
npm run lint
\`\`\`
`;

      const result = await compileSkillSource(source, { target: "claude" });

      expect(result).toBeDefined();
      expect(result.ir).toBeDefined();
      expect(result.skillMarkdown).toBeDefined();
      expect(typeof result.skillMarkdown).toBe("string");
      expect(result.skillMarkdown.length).toBeGreaterThan(0);
      expect(result.script).toBeDefined();
      expect(result.gateManifest).toBeDefined();
      expect(result.tokenStats).toBeDefined();
    });

    it("should compile a valid skill to cursor target", async () => {
      const source = `---
name: "compile-test"
description: "Test compilation"
version: "1.0.0"
globs: []
alwaysApply: false
---

# compile-test

## Triggers
phrase: "code review"

## Rules
- Check for issues

## Actions
\`\`\`bash
npm run lint
\`\`\`
`;

      const result = await compileSkillSource(source, { target: "cursor" });

      expect(result).toBeDefined();
      expect(result.ir).toBeDefined();
      expect(result.skillMarkdown).toBeDefined();
      expect(typeof result.skillMarkdown).toBe("string");
    });

    it("should compile a valid skill to markdown target", async () => {
      const source = `---
name: "compile-test"
description: "Test compilation"
version: "1.0.0"
globs: []
alwaysApply: false
---

# compile-test

## Triggers
phrase: "code review"

## Rules
- Check for issues

## Actions
\`\`\`bash
npm run lint
\`\`\`
`;

      const result = await compileSkillSource(source, { target: "markdown" });

      expect(result).toBeDefined();
      expect(result.ir).toBeDefined();
      expect(result.skillMarkdown).toBeDefined();
      expect(typeof result.skillMarkdown).toBe("string");
    });

    it("should include IR in result", async () => {
      const source = `---
name: "compile-test"
description: "Test compilation"
version: "1.0.0"
globs: []
alwaysApply: false
---

# compile-test

## Triggers
phrase: "code review"

## Rules
- Check for issues

## Actions
\`\`\`bash
npm run lint
\`\`\`
`;

      const result = await compileSkillSource(source);

      expect(result.ir).toBeDefined();
      expect(result.ir.blocks).toBeDefined();
      expect(Array.isArray(result.ir.blocks)).toBe(true);
      expect(result.ir.hash).toBeDefined();
    });

    it("should handle token budget options", async () => {
      const source = `---
name: "budget-test"
description: "Test token budget"
version: "1.0.0"
globs: []
alwaysApply: false
---

# budget-test

## Triggers
phrase: "code review"

## Rules
- Check for issues

## Actions
\`\`\`bash
npm run lint
\`\`\`
`;

      const result = await compileSkillSource(source, {
        tokenBudget: {
          claude: 2000,
          cursor: 1500,
          markdown: 3000,
          default: 2000,
        },
      });

      expect(result).toBeDefined();
      expect(result.ir).toBeDefined();
    });
  });

  describe("importFromRunbook", () => {
    it("should import basic runbook with sections", () => {
      const runbookContent = `# My Runbook

## Triggers
- code review
- pull request

## Rules
- Follow conventions
- Check tests

## Steps
- Analyze changes
- Run tests

## Checks
- All tests pass

## Actions
\`\`\`bash
npm test
\`\`\`

## References
- https://docs.example.com
`;

      const result = importFromRunbook("/path/to/runbook.md", runbookContent);

      expect(result.name).toBe("runbook");
      expect(result.description).toBe("My Runbook");
      expect(result.triggers).toEqual(["code review", "pull request"]);
      expect(result.rules).toEqual(["Follow conventions", "Check tests"]);
      expect(result.steps).toEqual(["Analyze changes", "Run tests"]);
      expect(result.checks).toEqual(["All tests pass"]);
      expect(result.actions).toEqual(["npm test"]);
      expect(result.references).toEqual(["https://docs.example.com"]);
    });

    it("should handle runbook with no description", () => {
      const runbookContent = `# Another Runbook

## Triggers
- deploy
`;

      const result = importFromRunbook("/path/to/another.md", runbookContent);

      expect(result.name).toBe("another");
      expect(result.description).toBe("Another Runbook");
      expect(result.triggers).toEqual(["deploy"]);
    });

    it("should handle runbook with no sections", () => {
      const runbookContent = `# Empty Runbook
`;

      const result = importFromRunbook("/path/to/empty.md", runbookContent);

      expect(result.name).toBe("empty");
      expect(result.description).toBe("Empty Runbook");
      expect(result.triggers).toEqual([]);
      expect(result.rules).toEqual([]);
      expect(result.steps).toEqual([]);
      expect(result.checks).toEqual([]);
      expect(result.actions).toEqual([]);
      expect(result.references).toEqual([]);
    });

    it("should handle runbook with only actions in code blocks", () => {
      const runbookContent = `# Action Runbook

## Actions
\`\`\`bash
npm run build
\`\`\`
\`\`\`bash
npm run deploy
\`\`\`
`;

      const result = importFromRunbook("/path/to/action.md", runbookContent);

      expect(result.actions).toEqual(["npm run build", "npm run deploy"]);
    });

    it("should handle runbook with mixed list markers (- and *)", () => {
      const runbookContent = `# Mixed Runbook

## Rules
- Rule with dash
* Rule with asterisk

## Steps
- Step 1
* Step 2
`;

      const result = importFromRunbook("/path/to/mixed.md", runbookContent);

      expect(result.rules).toEqual(["Rule with dash", "Rule with asterisk"]);
      expect(result.steps).toEqual(["Step 1", "Step 2"]);
    });

    it("should ignore content outside recognized sections", () => {
      const runbookContent = `# Ignore Test

Some random text here.

## Triggers
- valid trigger

More random text.

## Rules
- valid rule
`;

      const result = importFromRunbook("/path/to/ignore.md", runbookContent);

      expect(result.triggers).toEqual(["valid trigger"]);
      expect(result.rules).toEqual(["valid rule"]);
    });

    it("should extract name from file path when no heading", () => {
      const runbookContent = `## Triggers
- test trigger
`;

      const result = importFromRunbook("/path/to/skill-name.md", runbookContent);

      expect(result.name).toBe("skill-name");
      expect(result.description).toBe("Imported from runbook");
    });
  });
});