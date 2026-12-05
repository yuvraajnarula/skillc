#!/usr/bin/env node
import { Command } from "commander";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import chalk from "chalk";
import {
  parseSkillSource,
  extractNodesWithLocation,
  classifyNodes,
  extractBlocks,
  buildGraph,
  compressGraph,
  computeIRHash,
  computeSourceHash,
  serializeIR,
  deserializeIR,
  writeIR,
  readIR,
  writeLockfile,
  shouldRecompile,
  createLockfile,
  generateScript,
  generateSkillMarkdown,
  emitAll,
  analyzeTokens,
  evaluateTriggers,
  lintSkill,
  type SkillIR,
  type SkillMeta,
  type Block,
  type ClassifiedBlock,
} from "@skillc/core";

const __dirname = dirname(fileURLToPath(import.meta.url));

const program = new Command()
  .name("skillc")
  .description("Compile Markdown workflows to typed SkillIR, validated skill files, and optional runner scripts")
  .version("0.1.0");

program
  .command("compile")
  .description("Compile a skill source file")
  .argument("<source>", "Path to SKILL.src.md")
  .option("-o, --output <dir>", "Output directory", "./skill-output")
  .option("--targets <targets...>", "Target formats: claude, cursor, markdown", ["claude", "cursor", "markdown"])
  .option("--script-language <lang>", "Script language: javascript, python, auto", "auto")
  .option("--max-output-tokens <n>", "Max output tokens for generated scripts", "4000")
  .option("--force", "Force recompile even if source unchanged", false)
  .option("--dry-run", "Generate scripts with dry-run mode (print commands without executing)", false)
  .action(async (source, options) => {
    const sourcePath = resolve(source);
    const outputDir = resolve(options.output);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    if (!options.force && shouldRecompile(sourcePath, outputDir)) {
      console.log(chalk.yellow("No changes detected (lockfile up to date). Use --force to recompile."));
      return;
    }

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta);
    const blocks = extractBlocks(classifiedBlocks);
    const edges = buildGraph(blocks);
    const { blocks: compressedBlocks, edges: compressedEdges } = compressGraph(blocks, edges);

    const ir: SkillIR = {
      version: "0.1",
      meta: meta as SkillMeta,
      blocks: compressedBlocks,
      edges: compressedEdges,
      hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks: compressedBlocks, edges: compressedEdges }),
    };

    const lockfile = createLockfile(ir, sourceContent);
    writeLockfile(lockfile, outputDir);
    writeIR(ir, join(outputDir, "skill.ir.json"));

    const emitOptions = {
      outputDir,
      targets: options.targets as ("claude" | "cursor" | "markdown")[],
      maxOutputTokens: parseInt(options.maxOutputTokens, 10),
      scriptLanguage: options.scriptLanguage as "javascript" | "python" | "auto",
      dryRun: options.dryRun,
    };
    await emitAll(ir, emitOptions);

    console.log(chalk.green("✓ Compilation complete"));
    console.log(`  IR hash: ${ir.hash}`);
    console.log(`  Blocks: ${ir.blocks.length}, Edges: ${ir.edges.length}`);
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

    // Use core lint function with classified blocks for fallback warnings
    const { errors, warnings } = lintSkill(ir, classifiedBlocks);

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

    const { originalTokens, optimizedTokens, savings, savingsPercent } = analyzeTokens(
      sourceContent,
      generateSkillMarkdown(ir, { maxTokens: 5000 })
    );

    console.log("Token Analysis");
    console.log(`  Original: ${originalTokens} tokens`);
    console.log(`  Optimized: ${optimizedTokens} tokens`);
    console.log(`  Savings: ${savings} tokens (${savingsPercent.toFixed(1)}%)`);
    console.log();
    console.log(`Blocks: ${ir.blocks.length}`);
    const types = ["Trigger", "Rule", "Step", "Check", "Action", "Reference", "Script", "Macro"] as const;
    for (const type of types) {
      const count = ir.blocks.filter(b => b.type === type).length;
      if (count > 0) console.log(`  ${type}s: ${count}`);
    }
  });

program.parse();