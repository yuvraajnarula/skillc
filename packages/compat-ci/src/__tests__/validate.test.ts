import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { validateArtifacts, generateReport } from "../validate.js";
import { mkdirSync, writeFileSync, rmSync, existsSync } from "fs";
import { join } from "path";

describe("Compat CI", () => {
  const testOutputDir = join(process.cwd(), "test-compat-output");
  
  beforeAll(() => {
    // Create test fixture structure
    if (existsSync(testOutputDir)) {
      rmSync(testOutputDir, { recursive: true });
    }
    
    // Create .cursor/rules directory
    const cursorRulesDir = join(testOutputDir, ".cursor", "rules");
    mkdirSync(cursorRulesDir, { recursive: true });
    
    // Create a valid .mdc rule file
    const cursorRuleContent = `---
globs: ["**/*.ts", "**/*.js"]
alwaysApply: false
---

# Test Rule

This is a test rule for validation.`;
    writeFileSync(join(cursorRulesDir, "test-rule.mdc"), cursorRuleContent);
    
    // Create skills directory
    const skillsDir = join(testOutputDir, "skills", "test-skill");
    const scriptsDir = join(skillsDir, "scripts");
    const refsDir = join(skillsDir, "references");
    mkdirSync(skillsDir, { recursive: true });
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(refsDir, { recursive: true });
    
    // Create a valid skill markdown file
    const skillMarkdown = `---
name: "test-skill"
description: "Test skill for validation"
version: "1.0.0"
globs:
  - "**/*.ts"
alwaysApply: false
---

**Triggers:** test trigger
**Globs:** **/*.ts

- Rule 1: Test rule

## Procedure
1. Step 1: Do something

## References
- [Reference 1](reference-1.md)`;
    writeFileSync(join(skillsDir, "SKILL.md"), skillMarkdown);
    
    // Create a script file
    const scriptContent = `#!/usr/bin/env node
const DRY_RUN = true;

async function main() {
  console.log("Running test skill");
}

main().catch(console.error);`;
    writeFileSync(join(scriptsDir, "run.mjs"), scriptContent);
    
    // Create a reference file
    writeFileSync(join(refsDir, "reference-1.md"), "# Reference 1\n\nThis is a reference file.");
  });
  
  afterAll(() => {
    // Clean up test fixtures
    if (existsSync(testOutputDir)) {
      rmSync(testOutputDir, { recursive: true });
    }
  });

  it("should validate skill output directory", () => {
    const result = validateArtifacts({
      outputDir: testOutputDir,
      targets: ["cursor", "markdown", "script"],
    });
    
    expect(result.overall).toBe(true);
    expect(result.reports.length).toBe(3);
    expect(result.summary.total).toBe(3);
    expect(result.summary.passed).toBe(3);
    expect(result.summary.failed).toBe(0);
    
    const cursorReport = result.reports.find(r => r.target === "cursor");
    expect(cursorReport).toBeDefined();
    expect(cursorReport!.valid).toBe(true);
    expect(cursorReport!.metadata.ruleCount).toBe(1);
    
    const markdownReport = result.reports.find(r => r.target === "markdown");
    expect(markdownReport).toBeDefined();
    expect(markdownReport!.valid).toBe(true);
    expect(markdownReport!.metadata.skillCount).toBe(1);
    
    const scriptReport = result.reports.find(r => r.target === "script");
    expect(scriptReport).toBeDefined();
    expect(scriptReport!.valid).toBe(true);
    expect(scriptReport!.metadata.scriptCount).toBe(1);
  });
  
  it("should generate readable report", () => {
    const result = validateArtifacts({
      outputDir: testOutputDir,
      targets: ["cursor", "markdown", "script"],
    });
    
    const report = generateReport(result);
    expect(report).toContain("Compatibility CI Report");
    expect(report).toContain("PASS");
    expect(report).toContain("CURSOR");
    expect(report).toContain("MARKDOWN");
    expect(report).toContain("SCRIPT");
  });
});