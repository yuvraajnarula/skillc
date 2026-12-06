import type { SkillIR } from "../../parse/types.js";
import { generateSkillMarkdown, minifyProseStream, type MinifyOptions, type TokenBudgetConfig } from "./prose-minifier.js";
import { generateScript } from "./script-synth.js";
import { join } from "path";
import { mkdir, writeFile, chmod } from "fs/promises";
import { existsSync } from "fs";

export interface EmitOptions {
  outputDir: string;
  targets: ("claude" | "cursor" | "markdown")[];
  maxOutputTokens?: number;
  scriptLanguage?: "javascript" | "python" | "auto";
  dryRun?: boolean;
  tokenBudget?: TokenBudgetConfig;
}

function getTokenBudget(options: EmitOptions, target: "claude" | "cursor" | "markdown"): number {
  return options.tokenBudget?.[target] ?? options.tokenBudget?.default ?? 
    (target === "claude" ? 150 : target === "cursor" ? 200 : 5000);
}

export async function emitClaude(ir: SkillIR, options: EmitOptions): Promise<void> {
  const skillDir = join(options.outputDir, "skills", ir.meta.name);
  const scriptsDir = join(skillDir, "scripts");

  await ensureDir(skillDir);
  await ensureDir(scriptsDir);

  const maxTokens = getTokenBudget(options, "claude");
  const skillMd = generateSkillMarkdown(ir, { maxTokens });
  await writeFile(join(skillDir, "SKILL.md"), skillMd);

  const language = options.scriptLanguage === "auto" ? detectLanguage(options.outputDir) : options.scriptLanguage || "javascript";
  const script = generateScript(ir, language, options.maxOutputTokens, options.dryRun);
  const scriptExt = language === "javascript" ? "mjs" : "py";
  await writeFile(join(scriptsDir, `run.${scriptExt}`), script);
  await makeExecutable(join(scriptsDir, `run.${scriptExt}`));
}

export async function emitCursor(ir: SkillIR, options: EmitOptions): Promise<void> {
  const cursorDir = join(options.outputDir, ".cursor", "rules");
  await ensureDir(cursorDir);

  const maxTokens = getTokenBudget(options, "cursor");
  const skillMd = generateSkillMarkdown(ir, { maxTokens });
  const cursorContent = `---\nglobs: ${JSON.stringify(ir.meta.globs || [])}\nalwaysApply: ${ir.meta.alwaysApply || false}\n---\n\n${skillMd}`;
  await writeFile(join(cursorDir, `${ir.meta.name}.mdc`), cursorContent);
}

export async function emitMarkdown(ir: SkillIR, options: EmitOptions): Promise<void> {
  const skillDir = join(options.outputDir, "skills", ir.meta.name);
  const scriptsDir = join(skillDir, "scripts");
  const refsDir = join(skillDir, "references");

  await ensureDir(skillDir);
  await ensureDir(scriptsDir);
  await ensureDir(refsDir);

  const maxTokens = getTokenBudget(options, "markdown");
  const skillMd = generateSkillMarkdown(ir, { maxTokens });
  await writeFile(join(skillDir, "SKILL.md"), skillMd);

  const language = options.scriptLanguage === "auto" ? detectLanguage(options.outputDir) : options.scriptLanguage || "javascript";
  const script = generateScript(ir, language, options.maxOutputTokens, options.dryRun);
  const scriptExt = language === "javascript" ? "mjs" : "py";
  await writeFile(join(scriptsDir, `run.${scriptExt}`), script);
  await makeExecutable(join(scriptsDir, `run.${scriptExt}`));

  const references = ir.blocks.filter(b => b.type === "Reference");
  for (const ref of references) {
    const refBlock = ref as any;
    if (refBlock.path && !refBlock.path.startsWith("http")) {
      await writeFile(join(refsDir, `${ref.id}.md`), `# ${refBlock.summary}\n\n${refBlock.path}`);
    }
  }
}

export async function emitAll(ir: SkillIR, options: EmitOptions): Promise<void> {
  for (const target of options.targets) {
    switch (target) {
      case "claude":
        await emitClaude(ir, options);
        break;
      case "cursor":
        await emitCursor(ir, options);
        break;
      case "markdown":
        await emitMarkdown(ir, options);
        break;
    }
  }
}

function detectLanguage(projectRoot: string): "javascript" | "python" {
  const pkgPath = join(projectRoot, "package.json");
  const pyPath = join(projectRoot, "pyproject.toml");
  const reqPath = join(projectRoot, "requirements.txt");

  if (existsSync(pkgPath)) return "javascript";
  if (existsSync(pyPath) || existsSync(reqPath)) return "python";
  return "javascript";
}

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

async function makeExecutable(path: string): Promise<void> {
  await chmod(path, 0o755);
}