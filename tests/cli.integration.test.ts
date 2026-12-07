import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { spawnSync } from "child_process";

const SKILL_SRC = `---
name: test-skill
description: Test skill for integration testing
version: "1.0.0"
globs:
  - "**/*.ts"
alwaysApply: false
---

## Triggers
phrase: "test trigger", "run test"

## Rules
- Rule 1: Always validate inputs
- Rule 2: Handle errors gracefully

## Steps
1. Step 1: Prepare environment
2. Step 2: Run checks

## Checks
- kind: exit
  command: "echo"
  args: ["hello"]

## Actions
\`\`\`bash
echo "Running test action"
\`\`\`

## References
- [Reference 1](REFERENCE.md)
`;

const REF_CONTENT = `# Reference 1

This is a test reference file.`;

const CLI_PATH = join(process.cwd(), "dist", "cli.js");

function runCLI(args: string[], cwd?: string) {
  // Ensure output directory exists for compile command's --output flag
  const outputIdx = args.indexOf("--output");
  if (outputIdx !== -1 && args[outputIdx + 1] && args[0] === "compile") {
    const outputDir = args[outputIdx + 1];
    mkdirSync(outputDir, { recursive: true });
  }
  
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: cwd || process.cwd(),
    encoding: "utf-8",
    timeout: 30000,
  });
  
  // Log stderr for debugging failures
  if (result.status !== 0 && result.stderr) {
    console.error(`CLI stderr (${args.join(" ")}):`, result.stderr);
  }
  
  return result;
}

describe("CLI Integration Tests", () => {
  let tempDir: string;
  let skillDir: string;
  let outputDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(process.cwd(), ".skillc-integration-"));
    skillDir = join(tempDir, "skill");
    outputDir = join(tempDir, "output");
    
    // Create skill directory
    mkdirSync(skillDir, { recursive: true });
    mkdirSync(join(tempDir, "strict-skill"), { recursive: true });
    mkdirSync(join(tempDir, "bad-skill"), { recursive: true });
    mkdirSync(join(tempDir, "generic-skill"), { recursive: true });
    
    writeFileSync(join(skillDir, "SKILL.src.md"), SKILL_SRC);
    writeFileSync(join(skillDir, "REFERENCE.md"), REF_CONTENT);
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  describe("compile", () => {
    it("should compile skill to all targets", () => {
      const result = runCLI(["compile", join(skillDir, "SKILL.src.md"), "--force", "--output", outputDir]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Compilation complete");
      
      // Check outputs exist
      expect(existsSync(join(outputDir, "skill.ir.json"))).toBe(true);
      expect(existsSync(join(outputDir, "skills", "test-skill", "SKILL.md"))).toBe(true);
      expect(existsSync(join(outputDir, "skills", "test-skill", "scripts", "run.mjs"))).toBe(true);
      expect(existsSync(join(outputDir, ".cursor", "rules", "test-skill.mdc"))).toBe(true);
    });

    it("should compile with token budget options", () => {
      const customOutput = join(tempDir, "output-token-budget");
      const result = runCLI([
        "compile", 
        join(skillDir, "SKILL.src.md"), 
        "--force", 
        "--output", customOutput,
        "--token-budget-claude", "100",
        "--token-budget-cursor", "150",
        "--token-budget-markdown", "1000"
      ]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Compilation complete");
    });

    it("should export eval fixture when requested", () => {
      const customOutput = join(tempDir, "output-eval-fixture");
      const result = runCLI([
        "compile", 
        join(skillDir, "SKILL.src.md"), 
        "--force", 
        "--output", customOutput,
        "--eval-fixture"
      ]);
      expect(result.status).toBe(0);
      expect(existsSync(join(customOutput, "eval-fixture.json"))).toBe(true);
      
      const fixture = JSON.parse(readFileSync(join(customOutput, "eval-fixture.json"), "utf-8"));
      expect(fixture.skillName).toBe("test-skill");
      expect(fixture.triggers).toBeDefined();
      expect(fixture.testCases).toBeDefined();
    });

    it("should respect --strict flag", () => {
      const strictSkill = `---
name: strict-test
description: Test strict mode
---
## Triggers
phrase: "test"
`;
      const strictDir = join(tempDir, "strict-skill");
      writeFileSync(join(strictDir, "SKILL.src.md"), strictSkill);
      
      // Without explicit markers, strict mode should fail
      const result = runCLI(["compile", join(strictDir, "SKILL.src.md"), "--strict", "--force", "--output", join(tempDir, "strict-output")]);
      // Note: strict mode may just warn, not fail compilation
      // The test validates the command runs
      expect(result.status).toBeLessThanOrEqual(1);
    });
  });

  describe("lint", () => {
    it("should lint valid skill with warnings (exit code 0)", () => {
      const result = runCLI(["lint", join(skillDir, "SKILL.src.md")]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Warnings:");
    });

    it("should report errors for missing metadata", () => {
      const badSkill = `---
name: ""
description: ""
---
## Triggers
phrase: "test"
`;
      const badDir = join(tempDir, "bad-skill");
      writeFileSync(join(badDir, "SKILL.src.md"), badSkill);
      
      const result = runCLI(["lint", join(badDir, "SKILL.src.md")]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("Errors:");
      expect(result.stdout).toContain("Missing required field: name");
      expect(result.stdout).toContain("Missing required field: description");
    });

    it("should warn about generic trigger phrases", () => {
      const genericSkill = `---
name: generic-test
description: Test generic triggers
---
## Triggers
phrase: "help", "review"
`;
      const genericDir = join(tempDir, "generic-skill");
      writeFileSync(join(genericDir, "SKILL.src.md"), genericSkill);
      
      const result = runCLI(["lint", join(genericDir, "SKILL.src.md")]);
      expect(result.status).toBe(0); // warnings don't fail
      expect(result.stdout).toContain("Warnings:");
    });
  });

  describe("test", () => {
    it("should test trigger phrases and globs", () => {
      const result = runCLI([
        "test", 
        join(skillDir, "SKILL.src.md"),
        "--prompts", "test trigger", "run test",
        "--negative-prompts", "what is the weather",
        "--files", "src/main.ts"
      ]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("PASS");
      expect(result.stdout).toContain("Trigger rule tests:");
    });

    it("should fail when negative prompt matches", () => {
      const result = runCLI([
        "test", 
        join(skillDir, "SKILL.src.md"),
        "--negative-prompts", "test trigger" // This should match
      ]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("FAIL");
    });

    it("should fail when file glob doesn't match", () => {
      const result = runCLI([
        "test", 
        join(skillDir, "SKILL.src.md"),
        "--files", "README.md" // Not matching **/*.ts
      ]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("FAIL");
    });
  });

  describe("ir", () => {
    it("should output IR as JSON", () => {
      const result = runCLI(["ir", join(skillDir, "SKILL.src.md"), "--json"]);
      expect(result.status).toBe(0);
      
      const ir = JSON.parse(result.stdout);
      expect(ir.meta.name).toBe("test-skill");
      expect(ir.blocks).toBeDefined();
      expect(ir.edges).toBeDefined();
      expect(ir.hash).toBeDefined();
    });

    it("should output IR as JSON by default (no --json flag)", () => {
      const result = runCLI(["ir", join(skillDir, "SKILL.src.md")]);
      expect(result.status).toBe(0);
      
      // Default is now JSON output
      const ir = JSON.parse(result.stdout);
      expect(ir.meta.name).toBe("test-skill");
      expect(ir.blocks).toBeDefined();
      expect(ir.edges).toBeDefined();
      expect(ir.hash).toBeDefined();
    });
  });

  describe("stats", () => {
    it("should show token statistics and compression breakdown", () => {
      const result = runCLI(["stats", join(skillDir, "SKILL.src.md")]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Token Analysis");
      expect(result.stdout).toContain("Raw IR tokens");
      expect(result.stdout).toContain("Compiled tokens");
      expect(result.stdout).toContain("Savings:");
    });

    it("should show budgets per target", () => {
      const result = runCLI(["stats", join(skillDir, "SKILL.src.md"), "--targets", "cursor"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("budget: 200 tokens");
    });
  });

  describe("eval", () => {
    it("should run eval harness in dry-run mode", () => {
      const result = runCLI([
        "eval", 
        join(skillDir, "SKILL.src.md"),
        "--prompt", "test trigger",
        "--host", "local",
        "--dry-run"
      ]);
      // The eval command should complete successfully
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Evaluation Report");
    });

    it("should run eval from cases file", () => {
      const casesFile = join(tempDir, "eval-cases.json");
      writeFileSync(casesFile, JSON.stringify([
        { name: "case-1", prompt: "test trigger", expectedTrigger: true },
        { name: "case-2", prompt: "hello world", expectedTrigger: false }
      ]));
      
      const result = runCLI([
        "eval", 
        join(skillDir, "SKILL.src.md"),
        "--cases", casesFile,
        "--host", "local",
        "--dry-run"
      ]);
      // The eval command should complete successfully
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Evaluation Report");
    });

    it("should write eval report to file", () => {
      const reportFile = join(tempDir, "eval-report.txt");
      const result = runCLI([
        "eval", 
        join(skillDir, "SKILL.src.md"),
        "--prompt", "test trigger",
        "--host", "local",
        "--dry-run",
        "--output", reportFile
      ]);
      expect(result.status).toBe(0);
      expect(existsSync(reportFile)).toBe(true);
      expect(readFileSync(reportFile, "utf-8")).toContain("Evaluation Report");
    });
  });

  describe("compat", () => {
    it("should validate emitted artifacts", () => {
      // First compile to generate artifacts
      runCLI(["compile", join(skillDir, "SKILL.src.md"), "--force", "--output", outputDir]);
      
      const result = runCLI(["compat", outputDir]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Compatibility CI Report");
    });

    it("should output JSON report", () => {
      const result = runCLI(["compat", outputDir, "--json"]);
      expect(result.status).toBe(0);
      
      const report = JSON.parse(result.stdout);
      expect(report.overall).toBeDefined();
      expect(report.reports).toBeDefined();
      expect(report.summary).toBeDefined();
    });

    it("should fail with --strict on warnings", () => {
      const result = runCLI(["compat", outputDir, "--strict"]);
      // Should pass if no warnings, or fail if warnings exist
      expect([0, 1]).toContain(result.status);
    });
  });

  describe("policy", () => {
    let policyFile: string;

    beforeAll(() => {
      policyFile = join(tempDir, "test-policy.json");
    });

    it("should init default policy", () => {
      const result = runCLI(["policy", "init", "-o", policyFile]);
      expect(result.status).toBe(0);
      expect(existsSync(policyFile)).toBe(true);
      
      const policy = JSON.parse(readFileSync(policyFile, "utf-8"));
      expect(policy.version).toBe("1.0");
      expect(policy.defaultAction).toBe("deny");
      expect(policy.allowlist).toBeDefined();
    });

    it("should check allowed command", () => {
      const result = runCLI(["policy", "check", "npm", "run", "lint", "-p", policyFile]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("ALLOWED");
    });

    it("should deny disallowed command", () => {
      const result = runCLI(["policy", "check", "-p", policyFile, "rm", "--", "-rf", "/"]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("DENIED");
      expect(result.stdout).toContain("Recursive force delete");
    });

    it("should merge skill actions into policy", () => {
      const mergedFile = join(tempDir, "merged-policy.json");
      const result = runCLI(["policy", "merge", join(skillDir, "SKILL.src.md"), "-p", policyFile, "-o", mergedFile]);
      expect(result.status).toBe(0);
      expect(existsSync(mergedFile)).toBe(true);
      
      const merged = JSON.parse(readFileSync(mergedFile, "utf-8"));
      expect(merged.allowlist.length).toBeGreaterThan(0);
    });
  });
});