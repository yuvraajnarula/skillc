import { performance } from "perf_hooks";
import { parseSkillSource } from "@skillc/core/parse";
import { extractNodesWithLocation } from "@skillc/core/parse";
import { classifyNodes } from "@skillc/core/parse";
import { extractBlocks } from "@skillc/core/parse";
import { buildGraph, compressGraph, computeIRHash } from "@skillc/core/validate";
import { generateSkillMarkdown } from "@skillc/core/emit/skill";
import { generateScript } from "@skillc/core/emit/skill";
import { emitGateManifest } from "@skillc/core/emit/policy";
import { computeTokenStats } from "@skillc/core/stats";
import { minifyProse, minifyProseStream } from "@skillc/core/emit/skill";
import { writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const SKILL_SOURCE = `---
name: "code-review"
description: "Automated code review skill that checks for style, security, and best practices"
version: "1.0.0"
globs:
  - "**/*.ts"
  - "**/*.js"
  - "**/*.py"
alwaysApply: false
---

# code-review

## Triggers
phrase: "code review", "pull request", "review my code"
globs: "**/*.ts", "**/*.js"
negativePhrases: "deploy", "release", "merge"

## Rules
- Follow the project style guide (ESLint/Prettier)
- No console.log in production code
- All functions must have JSDoc comments
- Prefer const over let
- Use meaningful variable names
- No magic numbers - use named constants
- Handle errors explicitly with try/catch
- Write tests for new functionality
- Keep functions small and focused
- Use TypeScript strict mode
- Avoid any type - use proper typing
- No circular dependencies
- Follow SOLID principles
- Document complex algorithms
- Use dependency injection for testability

## Steps
- Parse changed files from git diff
- Run static analysis tools (ESLint, TypeScript)
- Check for security vulnerabilities (npm audit)
- Verify test coverage meets threshold
- Review code for performance issues
- Check for proper error handling
- Validate API contracts
- Ensure documentation is updated

## Checks
- All lint checks pass
- TypeScript compilation succeeds
- All tests pass (unit + integration)
- Test coverage >= 80%
- No critical security vulnerabilities
- Bundle size within limits
- No console.log in production code

## Actions
\`\`\`bash
npm run lint
\`\`\`
\`\`\`bash
npm run typecheck
\`\`\`
\`\`\`bash
npm test
\`\`\`
\`\`\`bash
npm audit --audit-level=high
\`\`\`
\`\`\`bash
npm run build
\`\`\`

## References
- https://github.com/airbnb/javascript
- https://typescript-eslint.io/
- https://eslint.org/docs/rules/
`;

interface BenchmarkResult {
  name: string;
  avgMs: number;
  minMs: number;
  maxMs: number;
  p95Ms: number;
  iterations: number;
}

const results: BenchmarkResult[] = [];

function benchmark(name: string, fn: () => void, iterations: number = 100): number {
  // Warmup
  for (let i = 0; i < 10; i++) {
    fn();
  }
  
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    fn();
    const end = performance.now();
    times.push(end - start);
  }
  
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const min = Math.min(...times);
  const max = Math.max(...times);
  const sorted = times.sort((a, b) => a - b);
  const p95 = sorted[Math.floor(times.length * 0.95)];
  
  console.log(`${name}: avg=${avg.toFixed(2)}ms min=${min.toFixed(2)}ms max=${max.toFixed(2)}ms p95=${p95.toFixed(2)}ms (${iterations} iterations)`);
  
  results.push({ name, avgMs: avg, minMs: min, maxMs: max, p95Ms: p95, iterations });
  return avg;
}

async function runBenchmarks() {
  console.log("=".repeat(60));
  console.log("skillc Performance Benchmarks");
  console.log("=".repeat(60));
  console.log("");

  // Parse
  let ast: any;
  benchmark("parseSkillSource", () => {
    ast = parseSkillSource(SKILL_SOURCE);
  });

  // Extract nodes
  let nodes: any;
  benchmark("extractNodesWithLocation", () => {
    nodes = extractNodesWithLocation(ast.ast, SKILL_SOURCE);
  });

  // Classify
  let classified: any;
  benchmark("classifyNodes", () => {
    classified = classifyNodes(nodes, ast.meta);
  });

  // Extract blocks
  let blocks: any;
  benchmark("extractBlocks", () => {
    blocks = extractBlocks(classified);
  });

  // Build graph
  let edges: any;
  benchmark("buildGraph", () => {
    edges = buildGraph(blocks);
  });

  // Compress graph
  let compressed: any;
  benchmark("compressGraph", () => {
    compressed = compressGraph(blocks, edges);
  });

  // Compute IR hash
  let ir: any;
  benchmark("computeIRHash + IR construction", () => {
    ir = {
      version: "0.1",
      meta: ast.meta,
      blocks: compressed.blocks,
      edges: compressed.edges,
      hash: computeIRHash({
        version: "0.1",
        meta: ast.meta,
        blocks: compressed.blocks,
        edges: compressed.edges,
      }),
    };
  });

  // Generate skill markdown
  benchmark("generateSkillMarkdown (minifyProse)", () => {
    generateSkillMarkdown(ir, { maxTokens: 2000 });
  });

  // Generate script
  benchmark("generateScript (javascript)", () => {
    generateScript(ir, "javascript", 50000);
  });

  // Emit gate manifest
  benchmark("emitGateManifest", () => {
    emitGateManifest(ir);
  });

  // Token stats
  benchmark("computeTokenStats", () => {
    computeTokenStats(ir);
  });

  // Prose minifier
  const longText = SKILL_SOURCE.repeat(5);
  // Create a large IR for minify testing
  const largeIr = {
    ...ir,
    blocks: [
      ...ir.blocks,
      ...Array.from({ length: 50 }, (_, i) => ({
        id: `extra-rule-${i}`,
        type: "Rule" as const,
        text: `Rule ${i}: Some additional rule content for testing`.repeat(5),
        sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
        confidence: 1,
      })),
      ...Array.from({ length: 30 }, (_, i) => ({
        id: `extra-step-${i}`,
        type: "Step" as const,
        text: `Step ${i}: Some additional step content for testing`.repeat(5),
        sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
        confidence: 1,
      })),
    ],
  };
  
  benchmark("minifyProse (large IR)", () => {
    minifyProse(largeIr, { maxTokens: 1000 });
  });

  // Streaming minifier
  benchmark("minifyProseStream (large IR)", async () => {
    for await (const _ of minifyProseStream(largeIr, { maxTokens: 1000 })) {
      // consume
    }
  });

  console.log("");
  console.log("=".repeat(60));
  console.log("Full Compilation Pipeline");
  console.log("=".repeat(60));

  // Full pipeline
  benchmark("Full compile pipeline", () => {
    const { meta, ast: a, contentLines } = parseSkillSource(SKILL_SOURCE);
    const n = extractNodesWithLocation(a, SKILL_SOURCE);
    const c = classifyNodes(n, meta);
    const b = extractBlocks(c);
    const e = buildGraph(b);
    const { blocks: cb, edges: ce } = compressGraph(b, e);
    const ir2 = {
      version: "0.1",
      meta: meta as any,
      blocks: cb,
      edges: ce,
      hash: computeIRHash({ version: "0.1", meta: meta as any, blocks: cb, edges: ce }),
    };
    generateSkillMarkdown(ir2, { maxTokens: 2000 });
    generateScript(ir2, "javascript", 50000);
    emitGateManifest(ir2);
    computeTokenStats(ir2);
  }, 50);

  console.log("");
  console.log("=".repeat(60));
  console.log("Benchmarks complete!");
  console.log("=".repeat(60));

  // Write results to JSON
  const outputPath = join(__dirname, "results.json");
  writeFileSync(outputPath, JSON.stringify({
    timestamp: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    results
  }, null, 2));
  console.log(`Results written to ${outputPath}`);
}

runBenchmarks().catch(console.error);