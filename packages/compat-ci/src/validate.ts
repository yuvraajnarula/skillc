import Ajv from "ajv";
import addFormats from "ajv-formats";
import { readFileSync, readdirSync, statSync, existsSync } from "fs";
import { join, extname, dirname } from "path";
import { fileURLToPath } from "url";
import type {
  CursorRuleSchema,
  SkillMarkdownSchema,
  ScriptSchema,
  CompatReport,
  ValidationError,
  ValidationWarning} from "./schemas.js";
import {
  cursorRuleSchema,
  skillMarkdownSchema,
  scriptSchema,
} from "./schemas.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

const AjvConstructor = Ajv.default || Ajv;
const addFormatsFn = addFormats.default || addFormats;

const ajv = new AjvConstructor({ allErrors: true, strict: false });
addFormatsFn(ajv);

const validateCursorRule = ajv.compile(cursorRuleSchema);
const validateSkillMarkdown = ajv.compile(skillMarkdownSchema);
const validateScript = ajv.compile(scriptSchema);

export interface ValidateOptions {
  outputDir: string;
  targets?: ("cursor" | "markdown" | "claude" | "script")[];
  strict?: boolean;
}

export interface ValidateResult {
  overall: boolean;
  reports: CompatReport[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    errors: number;
    warnings: number;
  };
}

export function validateArtifacts(options: ValidateOptions): ValidateResult {
  const { outputDir, targets = ["cursor", "markdown", "script"], strict = false } = options;
  
  const reports: CompatReport[] = [];
  
  if (targets.includes("cursor")) {
    reports.push(validateCursorOutput(outputDir, strict));
  }
  
  if (targets.includes("markdown")) {
    reports.push(validateMarkdownOutput(outputDir, strict));
  }
  
  if (targets.includes("script")) {
    reports.push(validateScriptOutput(outputDir, strict));
  }
  
  if (targets.includes("claude")) {
    reports.push(validateClaudeOutput(outputDir, strict));
  }
  
  const total = reports.length;
  const passed = reports.filter(r => r.valid).length;
  const failed = total - passed;
  const errors = reports.reduce((sum, r) => sum + r.errors.filter(e => e.severity === "error").length, 0);
  const warnings = reports.reduce((sum, r) => sum + r.errors.filter(e => e.severity === "warning").length + r.warnings.length, 0);
  
  return {
    overall: failed === 0,
    reports,
    summary: { total, passed, failed, errors, warnings },
  };
}

function validateCursorOutput(outputDir: string, strict: boolean): CompatReport {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];
  const metadata: Record<string, unknown> = {};
  
  const cursorDir = join(outputDir, ".cursor");
  const rulesDir = join(cursorDir, "rules");
  
  if (!existsSync(cursorDir)) {
    errors.push({ code: "MISSING_CURSOR_DIR", message: ".cursor directory not found", path: cursorDir, severity: "error" });
    return { target: "cursor", valid: false, errors, warnings, metadata };
  }
  
  if (!existsSync(rulesDir)) {
    errors.push({ code: "MISSING_RULES_DIR", message: ".cursor/rules directory not found", path: rulesDir, severity: "error" });
    return { target: "cursor", valid: false, errors, warnings, metadata };
  }
  
  const ruleFiles = readdirSync(rulesDir).filter(f => extname(f) === ".mdc");
  
  if (ruleFiles.length === 0) {
    warnings.push({ code: "NO_RULE_FILES", message: "No .mdc rule files found", path: rulesDir });
  }
  
  metadata.ruleCount = ruleFiles.length;
  
  for (const ruleFile of ruleFiles) {
    const rulePath = join(rulesDir, ruleFile);
    const content = readFileSync(rulePath, "utf-8");
    
    const parsed = parseCursorRule(content, ruleFile);
    if (!parsed) {
      errors.push({ code: "INVALID_RULE_FORMAT", message: `Failed to parse rule file: ${ruleFile}`, path: rulePath, severity: "error" });
      continue;
    }
    
    const valid = validateCursorRule(parsed);
    if (!valid) {
      for (const err of validateCursorRule.errors || []) {
        errors.push({
          code: "SCHEMA_VALIDATION",
          message: `${err.instancePath} ${err.message}`,
          path: `${rulePath}${err.instancePath}`,
          severity: "error",
        });
      }
    }
    
    if (!parsed.globs || parsed.globs.length === 0) {
      warnings.push({ code: "EMPTY_GLOBS", message: "Rule has empty globs array", path: rulePath });
    }
    
    if (parsed.alwaysApply) {
      warnings.push({ code: "ALWAYS_APPLY", message: "Rule has alwaysApply=true - may trigger on all files", path: rulePath });
    }
  }
  
  return {
    target: "cursor",
    valid: errors.filter(e => e.severity === "error").length === 0,
    errors,
    warnings,
    metadata,
  };
}

function validateMarkdownOutput(outputDir: string, strict: boolean): CompatReport {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];
  const metadata: Record<string, unknown> = {};
  
  const skillsDir = join(outputDir, "skills");
  
  if (!existsSync(skillsDir)) {
    errors.push({ code: "MISSING_SKILLS_DIR", message: "skills directory not found", path: skillsDir, severity: "error" });
    return { target: "markdown", valid: false, errors, warnings, metadata };
  }
  
  const skillDirs = readdirSync(skillsDir).filter(f => statSync(join(skillsDir, f)).isDirectory());
  
  if (skillDirs.length === 0) {
    warnings.push({ code: "NO_SKILLS", message: "No skill directories found", path: skillsDir });
  }
  
  metadata.skillCount = skillDirs.length;
  
  for (const skillDir of skillDirs) {
    const skillPath = join(skillsDir, skillDir);
    const skillMdPath = join(skillPath, "SKILL.md");
    
    if (!existsSync(skillMdPath)) {
      errors.push({ code: "MISSING_SKILL_MD", message: `SKILL.md not found in ${skillDir}`, path: skillPath, severity: "error" });
      continue;
    }
    
    const content = readFileSync(skillMdPath, "utf-8");
    const parsed = parseSkillMarkdown(content, skillDir);
    
    if (!parsed) {
      errors.push({ code: "INVALID_SKILL_FORMAT", message: `Failed to parse SKILL.md: ${skillDir}`, path: skillMdPath, severity: "error" });
      continue;
    }
    
    const valid = validateSkillMarkdown(parsed);
    if (!valid) {
      for (const err of validateSkillMarkdown.errors || []) {
        errors.push({
          code: "SCHEMA_VALIDATION",
          message: `${err.instancePath} ${err.message}`,
          path: `${skillMdPath}${err.instancePath}`,
          severity: "error",
        });
      }
    }
    
    if (!parsed.triggers || parsed.triggers.length === 0) {
      errors.push({ code: "NO_TRIGGERS", message: "Skill has no triggers", path: skillMdPath, severity: "error" });
    }
    
    const referencesDir = join(skillPath, "references");
    if (existsSync(referencesDir)) {
      const refFiles = readdirSync(referencesDir).filter(f => extname(f) === ".md");
      metadata.referenceCount = (metadata.referenceCount as number || 0) + refFiles.length;
    }
    
    const scriptsDir = join(skillPath, "scripts");
    if (existsSync(scriptsDir)) {
      const scriptFiles = readdirSync(scriptsDir).filter(f => extname(f) === ".mjs" || extname(f) === ".py");
      metadata.scriptCount = (metadata.scriptCount as number || 0) + scriptFiles.length;
    }
  }
  
  return {
    target: "markdown",
    valid: errors.filter(e => e.severity === "error").length === 0,
    errors,
    warnings,
    metadata,
  };
}

function validateScriptOutput(outputDir: string, strict: boolean): CompatReport {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];
  const metadata: Record<string, unknown> = {};
  
  const skillsDir = join(outputDir, "skills");
  
  if (!existsSync(skillsDir)) {
    return { target: "script", valid: true, errors, warnings, metadata };
  }
  
  const skillDirs = readdirSync(skillsDir).filter(f => statSync(join(skillsDir, f)).isDirectory());
  let scriptCount = 0;
  
  for (const skillDir of skillDirs) {
    const scriptsDir = join(skillsDir, skillDir, "scripts");
    if (!existsSync(scriptsDir)) continue;
    
    const scriptFiles = readdirSync(scriptsDir).filter(f => extname(f) === ".mjs" || extname(f) === ".py");
    
    for (const scriptFile of scriptFiles) {
      scriptCount++;
      const scriptPath = join(scriptsDir, scriptFile);
      const content = readFileSync(scriptPath, "utf-8");
      
      const language = extname(scriptFile) === ".mjs" ? "javascript" : "python";
      
      if (!content.includes("DRY_RUN")) {
        warnings.push({ code: "NO_DRY_RUN", message: "Script does not reference DRY_RUN constant", path: scriptPath });
      }
      
      if (language === "javascript") {
        if (!content.includes("import") && !content.includes("require")) {
          warnings.push({ code: "NO_IMPORTS", message: "JavaScript script has no imports", path: scriptPath });
        }
        if (content.includes("execSync") || content.includes("spawnSync")) {
          warnings.push({ code: "SYNC_EXEC", message: "Script uses synchronous exec - consider async", path: scriptPath });
        }
      }
      
      const parsed: ScriptSchema = {
        language,
        content,
        dryRun: content.includes("DRY_RUN"),
        maxOutputTokens: extractMaxTokens(content) || 4000,
      };
      
      const valid = validateScript(parsed);
      if (!valid) {
        for (const err of validateScript.errors || []) {
          errors.push({
            code: "SCHEMA_VALIDATION",
            message: `${err.instancePath} ${err.message}`,
            path: `${scriptPath}${err.instancePath}`,
            severity: "error",
          });
        }
      }
    }
  }
  
  metadata.scriptCount = scriptCount;
  
  return {
    target: "script",
    valid: errors.filter(e => e.severity === "error").length === 0,
    errors,
    warnings,
    metadata,
  };
}

function validateClaudeOutput(outputDir: string, strict: boolean): CompatReport {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];
  const metadata: Record<string, unknown> = {};
  
  const claudeDir = join(outputDir, ".claude");
  
  if (!existsSync(claudeDir)) {
    return { target: "claude", valid: true, errors, warnings, metadata };
  }
  
  const agentsDir = join(claudeDir, "agents");
  if (existsSync(agentsDir)) {
    const agentFiles = readdirSync(agentsDir).filter(f => extname(f) === ".md");
    metadata.agentCount = agentFiles.length;
  }
  
  return {
    target: "claude",
    valid: errors.filter(e => e.severity === "error").length === 0,
    errors,
    warnings,
    metadata,
  };
}

function parseCursorRule(content: string, filename: string): CursorRuleSchema | null {
  try {
    const lines = content.split("\n");
    let description = "";
    let globs: string[] = [];
    let alwaysApply = false;
    let inFrontmatter = false;
    let frontmatterContent = "";
    let frontmatterCount = 0;
    
    for (const line of lines) {
      if (line.trim() === "---") {
        if (!inFrontmatter) {
          inFrontmatter = true;
          frontmatterCount++;
          if (frontmatterCount > 1) {
            // Reset for second frontmatter block
            frontmatterContent = "";
          }
        } else {
          inFrontmatter = false;
          if (frontmatterCount === 1) {
            // Only parse first frontmatter block completely
            break;
          }
        }
        continue;
      }
      if (inFrontmatter) {
        frontmatterContent += line + "\n";
      }
    }
    
    if (frontmatterContent) {
      const fm = parseFrontmatter(frontmatterContent);
      description = String(fm.description || "");
      globs = Array.isArray(fm.globs) ? fm.globs : [];
      alwaysApply = Boolean(fm.alwaysApply);
    }
    
    // If no description in first frontmatter, try to find it in the content
    if (!description) {
      const descMatch = content.match(/description:\s*"([^"]+)"/);
      if (descMatch) {
        description = descMatch[1];
      }
    }
    
    // If still no description, use filename
    if (!description) {
      description = filename.replace(".mdc", "");
    }
    
    return { description, globs, alwaysApply };
  } catch {
    return null;
  }
}

function parseSkillMarkdown(content: string, skillName: string): SkillMarkdownSchema | null {
  try {
    const lines = content.split("\n");
    let inFrontmatter = false;
    let frontmatterContent = "";
    
    for (const line of lines) {
      if (line.trim() === "---") {
        if (!inFrontmatter) {
          inFrontmatter = true;
        } else {
          inFrontmatter = false;
          break;
        }
        continue;
      }
      if (inFrontmatter) {
        frontmatterContent += line + "\n";
      }
    }
    
    const fm = parseFrontmatter(frontmatterContent);
    
    const triggers: string[] = [];
    const globs: string[] = Array.isArray(fm.globs) ? fm.globs : [];
    const steps: string[] = [];
    const checks: any[] = [];
    const actions: any[] = [];
    const references: any[] = [];
    
    let currentSection = "";
    let inCodeBlock = false;
    let codeBlockContent = "";
    let codeBlockLang = "";
    
    for (const line of lines) {
      if (line.startsWith("## ")) {
        currentSection = line.substring(3).trim().toLowerCase();
        continue;
      }
      
      // Handle **Triggers:** format
      if (line.match(/^\*\*\w+:\*\*/)) {
        const sectionMatch = line.match(/^\*\*(\w+):\*\*/);
        if (sectionMatch) {
          currentSection = sectionMatch[1].toLowerCase();
          // Extract content after **Section:**
          const contentAfter = line.substring(sectionMatch[0].length).trim();
          if (contentAfter && currentSection.includes("trigger")) {
            const phrases = contentAfter.split(",").map(p => p.trim().replace(/^["']|["']$/g, ""));
            triggers.push(...phrases);
          }
        }
        continue;
      }
      
      if (line.startsWith("```")) {
        if (!inCodeBlock) {
          inCodeBlock = true;
          codeBlockLang = line.substring(3).trim();
          codeBlockContent = "";
        } else {
          inCodeBlock = false;
          if (currentSection.includes("action") && codeBlockLang === "bash") {
            const parts = codeBlockContent.trim().split(/\s+/);
            if (parts.length > 0) {
              actions.push({
                command: parts[0],
                args: parts.slice(1),
                description: `Action from ${skillName}`,
                risk: "low",
              });
            }
          }
          codeBlockContent = "";
          codeBlockLang = "";
        }
        continue;
      }
      
      if (inCodeBlock) {
        codeBlockContent += line + "\n";
        continue;
      }
      
      if (currentSection.includes("trigger") && line.trim().startsWith("phrase:")) {
        const phraseLine = line.trim().substring(7).trim();
        const phrases = phraseLine.split(",").map(p => p.trim().replace(/^["']|["']$/g, ""));
        triggers.push(...phrases);
      }
      
      if (currentSection.includes("step") && /^\d+\./.test(line.trim())) {
        steps.push(line.trim().replace(/^\d+\.\s*/, ""));
      }
      
      if (currentSection.includes("check") && line.trim().startsWith("-")) {
        const checkLine = line.trim().substring(1).trim();
        if (checkLine.startsWith("File:")) {
          checks.push({ type: "file", params: { path: checkLine.substring(5).trim() } });
        } else if (checkLine.startsWith("JSON:")) {
          checks.push({ type: "json", params: { path: checkLine.substring(5).trim() } });
        } else if (checkLine.startsWith("Exit:")) {
          checks.push({ type: "exit", params: { command: checkLine.substring(5).trim() } });
        }
      }
      
      if (currentSection.includes("reference") && line.trim().startsWith("-")) {
        const refLine = line.trim().substring(1).trim();
        const match = refLine.match(/^(.+?)\s+\((.+)\)$/);
        if (match) {
          references.push({ title: match[1].trim(), path: match[2].trim() });
        } else {
          references.push({ title: refLine, path: refLine });
        }
      }
    }
    
    return {
      name: String(fm.name || skillName),
      description: String(fm.description || ""),
      version: String(fm.version || "1.0.0"),
      triggers,
      globs,
      steps,
      checks,
      actions,
      references,
    };
  } catch {
    return null;
  }
}

function parseFrontmatter(content: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = content.split("\n");
  
  for (const line of lines) {
    const match = line.match(/^(\w+):\s*(.*)$/);
    if (match) {
      const key = match[1];
      let value = match[2].trim();
      
      if (value.startsWith("[") && value.endsWith("]")) {
        try {
          result[key] = JSON.parse(value);
        } catch {
          result[key] = value;
        }
      } else if (value === "true" || value === "false") {
        result[key] = value === "true";
      } else if (/^\d+$/.test(value)) {
        result[key] = parseInt(value, 10);
      } else {
        result[key] = value.replace(/^["']|["']$/g, "");
      }
    }
  }
  
  return result;
}

function extractMaxTokens(content: string): number | null {
  const match = content.match(/maxOutputTokens\s*[:=]\s*(\d+)/);
  if (match) {
    return parseInt(match[1], 10);
  }
  return null;
}

export function generateReport(result: ValidateResult): string {
  let output = "# Compatibility CI Report\n\n";
  output += `**Overall:** ${result.overall ? "✅ PASS" : "❌ FAIL"}\n\n`;
  output += `**Summary:** ${result.summary.passed}/${result.summary.total} targets passed, ${result.summary.errors} errors, ${result.summary.warnings} warnings\n\n`;
  
  for (const report of result.reports) {
    output += `## ${report.target.toUpperCase()} ${report.valid ? "✅" : "❌"}\n\n`;
    
    if (Object.keys(report.metadata).length > 0) {
      output += "**Metadata:**\n";
      for (const [key, value] of Object.entries(report.metadata)) {
        output += `- ${key}: ${value}\n`;
      }
      output += "\n";
    }
    
    if (report.errors.length > 0) {
      output += "**Errors:**\n";
      for (const err of report.errors) {
        output += `- [${err.severity.toUpperCase()}] ${err.code}: ${err.message} (${err.path})\n`;
      }
      output += "\n";
    }
    
    if (report.warnings.length > 0) {
      output += "**Warnings:**\n";
      for (const warn of report.warnings) {
        output += `- [WARNING] ${warn.code}: ${warn.message} (${warn.path})\n`;
      }
      output += "\n";
    }
  }
  
  return output;
}