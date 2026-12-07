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
  compileSkill,
  type SkillIR,
  type SkillMeta,
  type Block,
  type ClassifiedBlock,
  type ParseOptions,
  type TokenBudgetConfig,
  type MinifyOptions,
  type MinifyStats,
  type SectionType,
} from "@skillc/core";
import { runEvalHarness, generateEvalReport, type EvalCase, type HostType, type HostRunnerOptions } from "@skillc/eval";
import { evaluateCommand, createDefaultPolicy, loadPolicyFromFile, mergePolicyWithSkillIR, type CommandPolicy } from "@skillc/gateway-hook";
import { validateArtifacts, generateReport } from "@skillc/compat-ci";
import { generateEvalFixture, serializeEvalFixture } from "@skillc/core";

function headingTextToSectionType(headingText: string): SectionType {
  const aliases: Record<string, string[]> = {
    rules: ["rule", "rules", "guideline", "guidelines", "guardrail", "guardrails", "constraint", "constraints", "policy", "policies", "standard", "standards", "convention", "conventions"],
    steps: ["step", "steps", "procedure", "procedures", "process", "workflow", "phase", "phases", "stage", "stages", "task", "tasks"],
    checks: ["check", "checks", "checklist", "checklists", "verify", "verification", "validation", "validate", "assert", "assertion", "assertions", "test", "tests", "ensure", "confirm", "confirmation"],
    actions: ["action", "actions", "command", "commands", "script", "scripts", "run", "execute", "execution", "cmd", "cli"],
    references: ["reference", "references", "see", "refer", "doc", "docs", "documentation", "link", "links", "resource", "resources", "related", "further reading"],
  };
  const words = headingText.match(/[a-z0-9]+/g) ?? [];
  for (const [type, list] of Object.entries(aliases)) {
    if (words.some(w => list.includes(w))) return type as SectionType;
  }
  return "unknown";
}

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
  .option("--token-budget-claude <n>", "Token budget for Claude target", "150")
  .option("--token-budget-cursor <n>", "Token budget for Cursor target", "200")
  .option("--token-budget-markdown <n>", "Token budget for Markdown target", "5000")
  .option("--token-budget-default <n>", "Default token budget for all targets")
  .option("--force", "Force recompile even if source unchanged", false)
  .option("--dry-run", "Generate scripts with dry-run mode (default)", true)
  .option("--execute", "Actually execute commands in generated scripts (not dry-run)")
  .option("--strict", "Require explicit section markers (<!-- skillc:section=... -->)", false)
  .option("--eval-fixture", "Export evaluation fixture for CI/benchmarking", false)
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
    const classifiedBlocks = classifyNodes(nodes, meta, { strict: options.strict });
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

    const dryRun = !options.execute;
    const tokenBudget: TokenBudgetConfig = {
      claude: parseInt(options.tokenBudgetClaude, 10),
      cursor: parseInt(options.tokenBudgetCursor, 10),
      markdown: parseInt(options.tokenBudgetMarkdown, 10),
      default: options.tokenBudgetDefault ? parseInt(options.tokenBudgetDefault, 10) : undefined,
    };
    const emitOptions = {
      outputDir,
      targets: options.targets as ("claude" | "cursor" | "markdown")[],
      maxOutputTokens: parseInt(options.maxOutputTokens, 10),
      scriptLanguage: options.scriptLanguage as "javascript" | "python" | "auto",
      dryRun,
      tokenBudget,
    };
    await emitAll(ir, emitOptions);

    if (options.evalFixture) {
      const fixture = generateEvalFixture(ir);
      const fixturePath = join(outputDir, "eval-fixture.json");
      writeFileSync(fixturePath, serializeEvalFixture(fixture), "utf-8");
      console.log(chalk.green(`  Eval fixture written to ${fixturePath}`));
    }

    console.log(chalk.green("✓ Compilation complete"));
    console.log(`  IR hash: ${ir.hash}`);
    console.log(`  Blocks: ${ir.blocks.length}, Edges: ${ir.edges.length}`);
    if (dryRun) {
      console.log(chalk.yellow("  Generated scripts run in DRY-RUN mode. Use --execute to run commands."));
    }
  });

program
  .command("test")
  .description("Test configured trigger phrases and file globs against examples")
  .argument("<source>", "Path to SKILL.src.md")
  .option("--prompts <prompts...>", "Positive prompts expected to match trigger phrases")
  .option("--negative-prompts <prompts...>", "Negative prompts expected not to match trigger phrases")
  .option("--files <paths...>", "File paths expected to match configured globs")
  .option("--strict", "Require explicit section markers (<!-- skillc:section=... -->)", false)
  .action((source, options) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta, { strict: options.strict });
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
  .option("--strict", "Require explicit section markers (<!-- skillc:section=... -->)", false)
  .action((source, options) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta, { strict: options.strict });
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
  .command("migrate")
  .description("Auto-insert <!-- skillc:section=... --> markers for unmapped sections")
  .argument("<source>", "Path to SKILL.src.md")
  .option("-o, --output <file>", "Output file (default: overwrite source)")
  .action((source, options) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");
    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classified = classifyNodes(nodes, meta, { strict: false });

    // Find headings whose classified block has a fallbackReason and insert a marker before them.
    const classifiedMap = new Map<string, ClassifiedBlock>();
    for (const c of classified) {
      const key = `${c.block.sourceRef.startLine}`;
      classifiedMap.set(key, c);
    }

    const lines = sourceContent.split("\n");
    const markerLines: Array<{ lineIdx: number; marker: string }> = [];
    for (let i = 0; i < nodes.length; i++) {
      const nodeInfo = nodes[i];
      if (!nodeInfo) continue;
      const node = nodeInfo.node as any;
      if (node.type !== "heading") continue;
      const key = `${nodeInfo.startLine}`;
      const classifiedBlock = classifiedMap.get(key);
      if (!classifiedBlock) continue;
      if (!classifiedBlock.fallbackReason) continue;
      const headingText = (node.children?.filter((c: any) => c.type === "text").map((c: any) => c.value).join("") || "").toLowerCase();
      const sectionType = headingTextToSectionType(headingText);
      if (sectionType && sectionType !== "unknown") {
        markerLines.push({ lineIdx: nodeInfo.startLine - 1, marker: `<!-- skillc:section=${sectionType} -->` });
      }
    }

    // Apply markers in reverse line order so indices stay valid
    const outputLines = [...lines];
    const sortedMarkers = markerLines.sort((a, b) => b.lineIdx - a.lineIdx);
    for (const m of sortedMarkers) {
      outputLines.splice(m.lineIdx, 0, m.marker);
    }

    const outputContent = outputLines.join("\n");
    const outputPath = options.output ? resolve(options.output) : sourcePath;
    writeFileSync(outputPath, outputContent, "utf-8");
    console.log(chalk.green(`Migrated ${markerLines.length} section marker(s) → ${outputPath}`));
    for (const m of markerLines) {
      console.log(chalk.gray(`  ${m.marker}`));
    }
  });

program
  .command("ir")
  .description("Output the SkillIR for a source file")
  .argument("<source>", "Path to SKILL.src.md")
  .option("--json", "Output as JSON", true)
  .option("--strict", "Require explicit section markers (<!-- skillc:section=... -->)", false)
  .action((source, options) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta, { strict: options.strict });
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
  .command("eval")
  .description("Run evaluation harness against skill")
  .argument("<source>", "Path to SKILL.src.md")
  .option("--cases <file>", "JSON file with eval cases")
  .option("--prompt <prompt...>", "Prompt to test (can be used multiple times)")
  .option("--expected-trigger <bool>", "Expected trigger match for prompt cases", "true")
  .option("--host <host>", "Execution host: local, claude-code, cursor", "local")
  .option("--dry-run", "Run in dry-run mode (default)", true)
  .option("--execute", "Actually execute commands (not dry-run)")
  .option("--output <file>", "Output report file (default: stdout)")
  .option("--strict", "Require explicit section markers", false)
  .option("--compare-baseline", "Also run trigger checks against raw SKILL.src.md and report delta", false)
  .action(async (source, options) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta, { strict: options.strict });
    const blocks = extractBlocks(classifiedBlocks);
    const edges = buildGraph(blocks);

    const ir: SkillIR = {
      version: "0.1",
      meta: meta as SkillMeta,
      blocks,
      edges,
      hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks, edges }),
    };

    let cases: EvalCase[] = [];

    if (options.cases) {
      const casesContent = readFileSync(resolve(options.cases), "utf-8");
      cases = JSON.parse(casesContent);
    } else if (options.prompt) {
      for (const prompt of options.prompt) {
        cases.push({
          name: `prompt-${cases.length + 1}`,
          prompt,
          expectedTrigger: options.expectedTrigger === "true",
        });
      }
    } else {
      console.error(chalk.red("Provide either --cases <file> or --prompt <text>"));
      process.exitCode = 1;
      return;
    }

    if (cases.length === 0) {
      console.error(chalk.red("No evaluation cases provided"));
      process.exitCode = 1;
      return;
    }

    const dryRun = !options.execute;
    const host = options.host as HostType;
    const hostOptions: HostRunnerOptions = {};
    const summary = await runEvalHarness({ skillIR: ir, cases, host, hostOptions, dryRun });
    const report = generateEvalReport(summary);

    if (options.compareBaseline) {
      console.log();
      console.log("## Baseline comparison (raw SKILL.src.md vs compiled)");
      const baselineCases = {
        positivePrompts: cases.map(c => c.prompt),
        negativePrompts: cases.filter(c => !c.expectedTrigger).map(c => c.prompt),
        filePaths: cases.flatMap(c => c.files ?? []),
      };
      const compiledResult = evaluateTriggers(ir, baselineCases);
      const rawIR: SkillIR = {
        version: "0.1",
        meta: meta as SkillMeta,
        blocks,
        edges,
        hash: computeIRHash({ version: "0.1", meta: meta as SkillMeta, blocks, edges }),
      };
      const rawResult = evaluateTriggers(rawIR, baselineCases);

      const baselinePassed = compiledResult.passed ? chalk.green("PASS") : chalk.red("FAIL");
      const rawPassed = rawResult.passed ? chalk.green("PASS") : chalk.red("FAIL");
      console.log(`  Raw source:    ${rawPassed} (${compiledResult.positivePrompts.filter(r => r.matched).length}/${baselineCases.positivePrompts.length} positive, ${compiledResult.negativePrompts.filter(r => !r.matched).length}/${baselineCases.negativePrompts.length} negative)`);
      console.log(`  Compiled:      ${baselinePassed} (${compiledResult.positivePrompts.filter(r => r.matched).length}/${baselineCases.positivePrompts.length} positive, ${compiledResult.negativePrompts.filter(r => !r.matched).length}/${baselineCases.negativePrompts.length} negative)`);

      const triggerDelta = Math.abs(
        compiledResult.positivePrompts.filter(r => r.matched).length - rawResult.positivePrompts.filter(r => r.matched).length
      );
      if (triggerDelta === 0) {
        console.log(chalk.green("  Trigger regression: 0 (no change in trigger matching)"));
      } else {
        console.log(chalk.yellow(`  Trigger regression: ${triggerDelta} trigger(s) differ between raw and compiled`));
      }
    }

    if (options.output) {
      writeFileSync(resolve(options.output), report, "utf-8");
      console.log(chalk.green(`Report written to ${options.output}`));
    } else {
      console.log(report);
    }

    if (summary.failed > 0) {
      process.exitCode = 1;
    }
  });

program
  .command("stats")
  .description("Show token statistics and compression breakdown")
  .argument("<source>", "Path to SKILL.src.md")
  .option("--strict", "Require explicit section markers (<!-- skillc:section=... -->)", false)
  .option("--targets <targets...>", "Targets to show budgets for: claude, cursor, markdown", ["claude", "cursor", "markdown"])
  .action((source, options) => {
    const sourcePath = resolve(source);
    const sourceContent = readFileSync(sourcePath, "utf-8");

    const targets = options.targets as ("claude" | "cursor" | "markdown")[];

    console.log("Token Analysis");
    console.log();

    for (const target of targets) {
      const budget = target === "claude" ? 150 : target === "cursor" ? 200 : 5000;
      const result = compileSkill(sourceContent, {
        target,
        tokenBudget: {
          [target]: budget,
        },
        compression: { tier0Only: false },
      });
      const stats = result.tokenStats;
      const compression = stats.compression!;

      console.log(`## ${target} (budget: ${budget} tokens)`);
      console.log(`  Raw IR tokens: ${compression.rawTokens}`);
      console.log(`  Compiled tokens: ${compression.compiledTokens} (${compression.compiledTokens > budget ? chalk.red('OVER BUDGET') : chalk.green('within budget')})`);
      console.log(`  Savings: ${compression.rawTokens - compression.compiledTokens} tokens (${((compression.rawTokens - compression.compiledTokens) / compression.rawTokens * 100).toFixed(1)}%)`);
      console.log(`  Compression passes: ${compression.compressionPasses.join(', ') || 'none'}`);
      console.log(`  Blocks: ${compression.originalBlocks} → ${compression.compressedBlocks}`);
      if (compression.distilledRules > 0) console.log(`  Distilled rules: ${compression.distilledRules}`);
      if (compression.distilledSteps > 0) console.log(`  Distilled steps: ${compression.distilledSteps}`);
      if (compression.spilledReferences > 0) console.log(`  Spilled references: ${compression.spilledReferences}`);
      console.log();
    }

    // Show block counts from the full IR
    const { meta, ast, contentLines } = parseSkillSource(sourceContent);
    const nodes = extractNodesWithLocation(ast, sourceContent);
    const classifiedBlocks = classifyNodes(nodes, meta, { strict: options.strict });
    const blocks = extractBlocks(classifiedBlocks);

    console.log(`Blocks (full IR): ${blocks.length}`);
    const types = ["Trigger", "Rule", "Step", "Check", "Action", "Reference", "Script", "Macro"] as const;
    for (const type of types) {
      const count = blocks.filter(b => b.type === type).length;
      if (count > 0) console.log(`  ${type}s: ${count}`);
    }
  });

const policyCmd = program
  .command("policy")
  .description("Manage command execution policies");

policyCmd
  .command("init")
  .description("Create a default policy file")
  .option("-o, --output <file>", "Output policy file", "./skillc-policy.json")
  .action((options) => {
    const policy = createDefaultPolicy();
    writeFileSync(resolve(options.output), JSON.stringify(policy, null, 2), "utf-8");
    console.log(chalk.green(`Default policy created at ${options.output}`));
  });

policyCmd
  .command("check")
  .description("Check if a command is allowed by policy")
  .argument("<command>", "Command to check")
  .argument("[args...]", "Command arguments")
  .option("-p, --policy <file>", "Policy file", "./skillc-policy.json")
  .option("--env <env>", "Environment name", "default")
  .action((command, args, options) => {
    let policy: CommandPolicy;
    try {
      policy = loadPolicyFromFile(resolve(options.policy));
    } catch {
      console.error(chalk.red(`Policy file not found: ${options.policy}`));
      process.exitCode = 1;
      return;
    }
    
    const result = evaluateCommand(policy, command, args, options.env);
    
    if (result.allowed) {
      console.log(chalk.green(`✓ ALLOWED: ${result.reason}`));
      if (result.requiresApproval) {
        console.log(chalk.yellow("  ⚠ Requires explicit approval"));
      }
    } else {
      console.log(chalk.red(`✗ DENIED: ${result.reason}`));
      console.log(chalk.gray(`  Severity: ${result.severity}`));
      process.exitCode = 1;
    }
  });

policyCmd
  .command("merge")
  .description("Merge skill actions into policy allowlist")
  .argument("<skill>", "Path to SKILL.src.md")
  .option("-p, --policy <file>", "Policy file", "./skillc-policy.json")
  .option("-o, --output <file>", "Output policy file")
  .action(async (skill, options) => {
    const sourcePath = resolve(skill);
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
    
    let policy: CommandPolicy;
    try {
      policy = loadPolicyFromFile(resolve(options.policy));
    } catch {
      policy = createDefaultPolicy();
    }
    
    const mergedPolicy = mergePolicyWithSkillIR(policy, ir);
    const outputFile = options.output ? resolve(options.output) : resolve(options.policy);
    
    writeFileSync(outputFile, JSON.stringify(mergedPolicy, null, 2), "utf-8");
    console.log(chalk.green(`Policy merged and saved to ${outputFile}`));
  });

program
  .command("compat")
  .description("Validate emitted artifacts compatibility")
  .argument("<outputDir>", "Output directory to validate")
  .option("-t, --targets <targets...>", "Targets to validate: cursor, markdown, claude, script", ["cursor", "markdown", "script"])
  .option("--strict", "Fail on warnings", false)
  .option("--json", "Output JSON report", false)
  .action((outputDir, options) => {
    const result = validateArtifacts({
      outputDir: resolve(outputDir),
      targets: options.targets as ("cursor" | "markdown" | "claude" | "script")[],
      strict: options.strict,
    });
    
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(generateReport(result));
    }
    
    if (!result.overall) {
      process.exitCode = 1;
    }
  });

program.parse();