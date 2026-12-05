#!/usr/bin/env node
import { Command } from "commander";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import chalk from "chalk";
import { parseSkillSource, extractNodesWithLocation } from "./parser/ast.js";
import { classifyNodes } from "./parser/classifier.js";
import type { SkillIR, SkillMeta, Block } from "./ir/types.js";
import { buildGraph, computeIRHash, computeSourceHash } from "./ir/graph.js";
import { compressIR } from "./ir/compress.js";
import { writeIR, readIR, writeLockfile, shouldRecompile, createLockfile } from "./ir/serialize.js";
import { generateScript } from "./compiler/script-synth.js";
import { generateSkillMarkdown } from "./compiler/prose-minifier.js";
import { emitAll } from "./emitters/index.js";
import { analyzeTokens, evaluateTriggers } from "./analyzer/tokenizer.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function extractBlocks(classified: Array<{ block: Block; sourceNode: any }>): Block[] {
  return classified.map(c => c.block);
}

const program = new Command()
  .name("skillc")
  .description("Compile Markdown workflows to typed SkillIR, validated skill files, and optional runner scripts")
  .version("0.1.0");

program
  .command("compile")
  .description("Compile SKILL.src.md to target formats")
  .argument("<source>", "Path to SKILL.src.md")
  .option("-o, --output <dir>", "Output directory", ".")
  .option("-t, --targets <targets...>", "Target emitters", ["claude", "cursor"])
  .option("--script-lang <lang>", "Script language (javascript|python|auto)", "auto")
  .option("--max-tokens <n>", "Max output tokens for scripts", "4000")
  .option("--no-compress", "Disable compression")
  .option("--force", "Force recompilation even when the source has not changed")
  .action(async (source, options) => {
    try {
      const sourcePath = resolve(source);
      const outputDir = resolve(options.output);

      if (!existsSync(sourcePath)) {
        console.error(chalk.red(`Source not found: ${sourcePath}`));
        process.exit(1);
      }

      const sourceContent = readFileSync(sourcePath, "utf-8");
      console.log(chalk.blue(`Compiling ${sourcePath}...`));

      if (!options.force && !shouldRecompile(sourcePath, outputDir)) {
        console.log(chalk.yellow("No changes detected (lockfile up to date). Use --force to recompile."));
        return;
      }

      const { meta, ast, contentLines } = parseSkillSource(sourceContent);
      const nodes = extractNodesWithLocation(ast, sourceContent);
      const classifiedBlocks = classifyNodes(nodes, meta);
      const blocks = extractBlocks(classifiedBlocks);
      const edges = buildGraph(blocks);
      let ir: SkillIR = {
        version: "0.1",
        meta: meta as SkillMeta,
        blocks,
        edges,
        hash: "",
      };

      ir.hash = computeIRHash(ir);

      if (options.compress !== false) {
        ir = compressIR(ir, { aggressive: false });
        ir.hash = computeIRHash(ir);
      }

      const lockfile = createLockfile(ir, sourceContent);
      writeLockfile(lockfile, outputDir);
      writeIR(ir, join(outputDir, "skill.ir.json"));

      console.log(chalk.gray(`  Emitting to ${options.targets.join(", ")}...`));
      await emitAll(ir, {
        outputDir,
        targets: options.targets,
        maxOutputTokens: parseInt(options.maxTokens),
        scriptLanguage: options.scriptLang as any,
      });

      console.log(chalk.green("✓ Compilation complete"));
      console.log(chalk.gray(`  IR hash: ${ir.hash}`));
      console.log(chalk.gray(`  Blocks: ${ir.blocks.length}, Edges: ${ir.edges.length}`));
    } catch (error) {
      console.error(chalk.red("Compilation failed:"), error);
      process.exit(1);
    }
  });

program
  .command("ir")
  .description("Output the SkillIR for a source file")
  .argument("<source>", "Path to SKILL.src.md")
  .option("--json", "Output as JSON", true)
  .action((source, options) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta);
    const blocks = extractBlocks(classifiedBlocks);
    const edges = buildGraph(blocks);

    const ir: SkillIR = {
      version: "0.1",
      meta: meta as SkillMeta,
      blocks,
      edges,
      hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks, edges }),
    };

    if (options.json) {
      console.log(JSON.stringify(ir, null, 2));
    } else {
      console.log(`Skill: ${ir.meta.name}`);
      console.log(`Description: ${ir.meta.description}`);
      console.log(`Blocks: ${ir.blocks.length}`);
      console.log(`Edges: ${ir.edges.length}`);
      console.log(`Hash: ${ir.hash}`);
      for (const block of ir.blocks) {
        console.log(`  ${block.type}: ${block.id} (confidence: ${block.confidence})`);
      }
    }
  });

program
  .command("inspect")
  .description("Inspect compiled IR file")
  .argument("<ir-file>", "Path to skill.ir.json")
  .action((irFile) => {
    const ir = readIR(resolve(irFile));
    console.log(`Skill: ${ir.meta.name}`);
    console.log(`Version: ${ir.version}`);
    console.log(`Hash: ${ir.hash}`);
    console.log(`Blocks: ${ir.blocks.length}`);
    console.log(`Edges: ${ir.edges.length}`);
    console.log("\nBlocks:");
    for (const block of ir.blocks) {
      console.log(`  [${block.type}] ${block.id} (confidence: ${block.confidence.toFixed(2)})`);
      if (block.type === "Rule") {
        console.log(`    "${(block as any).text.slice(0, 80)}..."`);
      } else if (block.type === "Step") {
        console.log(`    #${(block as any).order}: ${(block as any).instruction.slice(0, 80)}`);
      } else if (block.type === "Check") {
        console.log(`    kind: ${(block as any).kind}, onFail: ${(block as any).onFail}`);
      } else if (block.type === "Action") {
        console.log(`    cmd: ${(block as any).command} ${(block as any).args.join(" ")}`);
      }
    }
    console.log("\nEdges:");
    for (const edge of ir.edges) {
      console.log(`  ${edge.from} --${edge.type}--> ${edge.to}`);
    }
  });

program
  .command("test")
  .description("Test configured trigger phrases and file globs against examples")
  .argument("<source>", "Path to SKILL.src.md")
  .option("--prompts <prompts...>", "Positive prompts expected to match trigger phrases")
  .option("--negative-prompts <prompts...>", "Negative prompts expected not to match trigger phrases")
  .option("--files <paths...>", "File paths expected to match configured globs")
  .action((source, options) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta);
    const blocks = extractBlocks(classifiedBlocks);
    const edges = buildGraph(blocks);

    const ir: SkillIR = {
      version: "0.1",
      meta: meta as SkillMeta,
      blocks,
      edges,
      hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks, edges }),
    };

    const cases = {
      positivePrompts: options.prompts ?? [],
      negativePrompts: options.negativePrompts ?? [],
      filePaths: options.files ?? [],
    };
    const testCount = cases.positivePrompts.length + cases.negativePrompts.length + cases.filePaths.length;
    if (testCount === 0) {
      console.error(chalk.red("Provide at least one --prompts, --negative-prompts, or --files case."));
      process.exitCode = 1;
      return;
    }

    const report = evaluateTriggers(ir, cases);
    let passed = 0;
    const total = testCount;

    for (const result of report.positivePrompts) {
      if (result.matched) passed++;
      console.log(`${result.matched ? chalk.green("PASS") : chalk.red("FAIL")} positive prompt: ${result.prompt}`);
    }
    for (const result of report.negativePrompts) {
      if (!result.matched) passed++;
      console.log(`${result.matched ? chalk.red("FAIL") : chalk.green("PASS")} negative prompt: ${result.prompt}`);
    }
    for (const result of report.filePaths) {
      if (result.matched) passed++;
      console.log(`${result.matched ? chalk.green("PASS") : chalk.red("FAIL")} file glob: ${result.path}`);
    }

    console.log(`Trigger rule tests: ${passed}/${total} passed`);
    console.log(chalk.gray("These deterministic checks do not invoke an agent model or measure task quality."));
    if (!report.passed) process.exitCode = 1;
  });

program
  .command("lint")
  .description("Lint the skill for spec compliance")
  .argument("<source>", "Path to SKILL.src.md")
  .action((source) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta);
    const blocks = extractBlocks(classifiedBlocks);
    const edges = buildGraph(blocks);

    const ir: SkillIR = {
      version: "0.1",
      meta: meta as SkillMeta,
      blocks,
      edges,
      hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks, edges }),
    };

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!meta.name) errors.push("Missing required field: name");
    if (!meta.description) errors.push("Missing required field: description");
    if (meta.description && meta.description.length > 500) {
      warnings.push("Description exceeds 500 chars (may affect trigger matching)");
    }

    const triggers = ir.blocks.filter(b => b.type === "Trigger");
    if (triggers.length === 0) {
      warnings.push("No Trigger blocks found - skill may not activate");
    }

    // Semantic overlap / vagueness heuristics
    if (meta.description) {
      const desc = meta.description.toLowerCase();
      const genericWords = ["code", "review", "analyze", "check", "process", "handle", "manage", "work with", "help with", "assist with"];
      const vagueCount = genericWords.filter(w => desc.includes(w)).length;
      if (vagueCount >= 3 || (meta.description.length < 30 && vagueCount >= 1)) {
        warnings.push("Description uses many generic terms - may reduce LLM routing precision");
      }

      // Overlap between description and trigger phrases
      const triggerPhrases = triggers.flatMap(t => (t as any).phrases).map((p: string) => p.toLowerCase());
      const descWords = desc.split(/\s+/).filter((w: string) => w.length > 3);
      const phraseWords = triggerPhrases.flatMap((p: string) => p.split(/\s+/).filter((w: string) => w.length > 3));
      const overlap = descWords.filter((w: string) => phraseWords.includes(w)).length;
      if (overlap > 5) {
        warnings.push("High keyword overlap between description and trigger phrases - consider diversifying");
      }
    }

    const rules = ir.blocks.filter(b => b.type === "Rule");
    const steps = ir.blocks.filter(b => b.type === "Step");
    const checks = ir.blocks.filter(b => b.type === "Check");

    const ruleTokens = rules.reduce((sum, r) => sum + (r as any).text.length, 0);
    if (ruleTokens > 2000) {
      warnings.push(`Rules section large (${ruleTokens} chars) - consider progressive disclosure`);
    }

    for (const check of checks) {
      const c = check as any;
      if (c.kind === "exit" && !c.params.command) {
        errors.push(`Check ${c.id}: exit kind requires command param`);
      }
    }

    if (errors.length > 0) {
      console.log(chalk.red("Errors:"));
      for (const e of errors) console.log(`  ✗ ${e}`);
    }
    if (warnings.length > 0) {
      console.log(chalk.yellow("Warnings:"));
      for (const w of warnings) console.log(`  ⚠ ${w}`);
    }
    if (errors.length === 0 && warnings.length === 0) {
      console.log(chalk.green("✓ No issues found"));
    }

    if (errors.length > 0) process.exit(1);
  });

program
  .command("stats")
  .description("Show token statistics")
  .argument("<source>", "Path to SKILL.src.md")
  .action((source) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta);
    const blocks = extractBlocks(classifiedBlocks);
    const edges = buildGraph(blocks);

    const ir: SkillIR = {
      version: "0.1",
      meta: meta as SkillMeta,
      blocks,
      edges,
      hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks, edges }),
    };

    const optimized = generateSkillMarkdown(ir, { maxTokens: 150 });
    const analysis = analyzeTokens(sourceContent, optimized);

    console.log(chalk.bold("Token Analysis"));
    console.log(`  Original: ${analysis.originalTokens} tokens`);
    console.log(`  Optimized: ${analysis.optimizedTokens} tokens`);
    console.log(`  Savings: ${analysis.savings} tokens (${analysis.savingsPercent.toFixed(1)}%)`);
    console.log(`\nBlocks: ${ir.blocks.length}`);
    console.log(`  Triggers: ${ir.blocks.filter(b => b.type === "Trigger").length}`);
    console.log(`  Rules: ${ir.blocks.filter(b => b.type === "Rule").length}`);
    console.log(`  Steps: ${ir.blocks.filter(b => b.type === "Step").length}`);
    console.log(`  Checks: ${ir.blocks.filter(b => b.type === "Check").length}`);
    console.log(`  Actions: ${ir.blocks.filter(b => b.type === "Action").length}`);
    console.log(`  References: ${ir.blocks.filter(b => b.type === "Reference").length}`);
  });

program.parse();