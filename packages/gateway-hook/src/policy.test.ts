import { describe, it, expect } from "vitest";
import {
  evaluateCommand,
  createDefaultPolicy,
  mergePolicyWithSkillIR,
  type CommandPolicy,
  type CommandRule,
} from "./policy.js";

describe("gateway-hook: policy evaluation", () => {
  const defaultPolicy = createDefaultPolicy();

  describe("createDefaultPolicy", () => {
    it("should create a valid default policy", () => {
      expect(defaultPolicy.version).toBe("1.0");
      expect(defaultPolicy.defaultAction).toBe("deny");
      expect(defaultPolicy.allowlist.length).toBeGreaterThan(0);
      expect(defaultPolicy.denylist.length).toBeGreaterThan(0);
    });

    it("should have common development commands in allowlist", () => {
      const commands = defaultPolicy.allowlist.map(r => r.command);
      expect(commands).toContain("npm");
      expect(commands).toContain("git");
      expect(commands).toContain("node");
      expect(commands).toContain("python");
    });

    it("should have dangerous commands in denylist", () => {
      const commands = defaultPolicy.denylist.map(r => r.command);
      expect(commands).toContain("rm");
      expect(commands).toContain("git");
      expect(commands).toContain("docker");
      expect(commands).toContain("kubectl");
      expect(commands).toContain("terraform");
    });
  });

  describe("evaluateCommand - command matching", () => {
    it("should allow commands in allowlist with exact args match", () => {
      const result = evaluateCommand(defaultPolicy, "npm", ["run", "lint"]);
      expect(result.allowed).toBe(true);
      expect(result.reason).toContain("allowed by policy");
    });

    it("should allow commands in allowlist without args pattern", () => {
      const result = evaluateCommand(defaultPolicy, "node", ["script.js"]);
      expect(result.allowed).toBe(true);
    });

    it("should deny commands in denylist", () => {
      const result = evaluateCommand(defaultPolicy, "rm", ["-rf", "/"]);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain("denied by policy");
      expect(result.severity).toBe("critical");
    });

    it("should deny by default when not in allowlist", () => {
      const result = evaluateCommand(defaultPolicy, "unknown-command", []);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain("denied by default policy");
    });

    it("should allow by default when defaultAction is allow", () => {
      const allowPolicy: CommandPolicy = {
        ...defaultPolicy,
        defaultAction: "allow",
      };
      const result = evaluateCommand(allowPolicy, "unknown-command", []);
      expect(result.allowed).toBe(true);
      expect(result.reason).toContain("allowed by default policy");
    });

    it("should apply environment overrides - deny in specific environment", () => {
      const policy: CommandPolicy = {
        ...defaultPolicy,
        environmentOverrides: {
          prod: {
            denylist: [
              { command: "npm", args: ["publish"], severity: "critical" },
            ],
          },
        },
      };

      // In prod environment, npm publish should be denied
      const prodResult = evaluateCommand(policy, "npm", ["publish"], "prod");
      expect(prodResult.allowed).toBe(false);
      expect(prodResult.severity).toBe("critical");
    });

    it("should apply environment overrides - allow in specific environment", () => {
      const policy: CommandPolicy = {
        ...defaultPolicy,
        environmentOverrides: {
          dev: {
            allowlist: [
              { command: "deploy", args: ["local"] },
            ],
          },
        },
      };

      const devResult = evaluateCommand(policy, "deploy", ["local"], "dev");
      expect(devResult.allowed).toBe(true);
    });

    it("should prioritize denylist over allowlist", () => {
      const policy: CommandPolicy = {
        ...defaultPolicy,
        allowlist: [
          { command: "rm", args: ["-rf", "/"], description: "Allow dangerous rm" },
        ],
        denylist: [
          { command: "rm", args: ["-rf", "*"], description: "Deny dangerous rm", severity: "critical" },
        ],
      };

      const result = evaluateCommand(policy, "rm", ["-rf", "/"]);
      expect(result.allowed).toBe(false);
      expect(result.severity).toBe("critical");
    });

    it("should set requiresApproval from matched rule", () => {
      const policy: CommandPolicy = {
        ...defaultPolicy,
        allowlist: [
          { command: "deploy", args: ["prod"], requiresApproval: true, description: "Deploy to production" },
        ],
      };

      const result = evaluateCommand(policy, "deploy", ["prod"]);
      expect(result.allowed).toBe(true);
      expect(result.requiresApproval).toBe(true);
    });

    it("should match glob pattern in command", () => {
      const policy: CommandPolicy = {
        ...defaultPolicy,
        allowlist: [
          { command: "test*", description: "Allow test commands" },
        ],
      };

      const result = evaluateCommand(policy, "test123", []);
      expect(result.allowed).toBe(true);
    });

    it("should match glob pattern in args", () => {
      const policy: CommandPolicy = {
        ...defaultPolicy,
        allowlist: [
          { command: "git", args: ["*", "main"], description: "Allow git operations on main" },
        ],
      };

      const result1 = evaluateCommand(policy, "git", ["checkout", "main"]);
      expect(result1.allowed).toBe(true);

      const result2 = evaluateCommand(policy, "git", ["merge", "main"]);
      expect(result2.allowed).toBe(true);

      const result3 = evaluateCommand(policy, "git", ["push", "origin"]);
      expect(result3.allowed).toBe(false);
    });

    it("should match ? wildcard in command", () => {
      const policy: CommandPolicy = {
        ...defaultPolicy,
        allowlist: [
          { command: "test?", description: "Allow test commands" },
        ],
      };

      expect(evaluateCommand(policy, "test1", []).allowed).toBe(true);
      expect(evaluateCommand(policy, "test", []).allowed).toBe(false);
      expect(evaluateCommand(policy, "test12", []).allowed).toBe(false);
    });

    it("should handle empty args correctly", () => {
      const policy: CommandPolicy = {
        ...defaultPolicy,
        allowlist: [
          { command: "node" },
        ],
      };

      expect(evaluateCommand(policy, "node", []).allowed).toBe(true);
      expect(evaluateCommand(policy, "node", ["script.js"]).allowed).toBe(true);
    });
  });

  describe("mergePolicyWithSkillIR", () => {
    it("should add skill actions to allowlist", () => {
      const policy: CommandPolicy = {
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
        denylist: [],
      };
      const initialLength = policy.allowlist.length;
      const skillIR = {
        version: "0.1" as const,
        meta: { name: "test-skill", description: "Test" },
        blocks: [
          {
            id: "action-1",
            type: "Action" as const,
            command: "custom-script",
            args: ["--arg1", "value1"],
            sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
            confidence: 1,
          },
        ],
        edges: [],
        hash: "test",
      };

      const merged = mergePolicyWithSkillIR(policy, skillIR);
      
      expect(merged.allowlist.length).toBe(initialLength + 1); // 7 + 1 = 8
      const addedRule = merged.allowlist.find(r => r.command === "custom-script");
      expect(addedRule).toBeDefined();
      expect(addedRule?.args).toEqual(["--arg1", "value1"]);
      expect(addedRule?.description).toContain("action-1");
    });

    it("should not duplicate existing allowlist entries", () => {
      const policy = createDefaultPolicy();
      const skillIR = {
        version: "0.1" as const,
        meta: { name: "test-skill", description: "Test" },
        blocks: [
          {
            id: "action-1",
            type: "Action" as const,
            command: "npm",
            args: ["run", "lint"],
            sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
            confidence: 1,
          },
        ],
        edges: [],
        hash: "test",
      };

      const merged = mergePolicyWithSkillIR(policy, skillIR);
      
      const npmLintRules = merged.allowlist.filter(r => r.command === "npm" && JSON.stringify(r.args) === JSON.stringify(["run", "lint"]));
      expect(npmLintRules.length).toBe(1);
    });

    it("should handle skill with no actions", () => {
      const policy = createDefaultPolicy();
      const skillIR = {
        version: "0.1" as const,
        meta: { name: "test-skill", description: "Test" },
        blocks: [],
        edges: [],
        hash: "test",
      };

      const merged = mergePolicyWithSkillIR(policy, skillIR);
      
      expect(merged.allowlist.length).toBe(policy.allowlist.length);
    });

    it("should handle multiple actions", () => {
      const policy: CommandPolicy = {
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
        denylist: [],
      };
      const initialLength = policy.allowlist.length;
      const skillIR = {
        version: "0.1" as const,
        meta: { name: "test-skill", description: "Test" },
        blocks: [
          {
            id: "action-1",
            type: "Action" as const,
            command: "script1",
            args: [],
            sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
            confidence: 1,
          },
          {
            id: "action-2",
            type: "Action" as const,
            command: "script2",
            args: ["--flag"],
            sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
            confidence: 1,
          },
        ],
        edges: [],
        hash: "test",
      };

      const merged = mergePolicyWithSkillIR(policy, skillIR);
      
      expect(merged.allowlist.length).toBe(initialLength + 2);
      expect(merged.allowlist.some(r => r.command === "script1")).toBe(true);
      expect(merged.allowlist.some(r => r.command === "script2")).toBe(true);
    });

    it("should not add duplicate actions from skill", () => {
      const policy: CommandPolicy = {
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
        denylist: [],
      };
      const skillIR = {
        version: "0.1" as const,
        meta: { name: "test-skill", description: "Test" },
        blocks: [
          {
            id: "action-1",
            type: "Action" as const,
            command: "same-script",
            args: [],
            sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
            confidence: 1,
          },
          {
            id: "action-2",
            type: "Action" as const,
            command: "same-script",
            args: [],
            sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
            confidence: 1,
          },
        ],
        edges: [],
        hash: "test",
      };

      const merged = mergePolicyWithSkillIR(policy, skillIR);
      
      const sameScriptRules = merged.allowlist.filter(r => r.command === "same-script");
      expect(sameScriptRules.length).toBe(1);
    });
  });

  describe("generatePolicyFile", () => {
    it("should write policy to file", async () => {
      const { writeFileSync, readFileSync, unlinkSync } = await import("fs");
      const { join } = await import("path");
      const { tmpdir } = await import("os");
      const { generatePolicyFile } = await import("./policy.js");
      
      const tempFile = join(tmpdir(), "test-policy.json");
      const policy = createDefaultPolicy();
      
      generatePolicyFile(policy, tempFile);
      
      const content = readFileSync(tempFile, "utf-8");
      const parsed = JSON.parse(content);
      expect(parsed.version).toBe("1.0");
      expect(parsed.defaultAction).toBe("deny");
      
      unlinkSync(tempFile);
    });
  });
});