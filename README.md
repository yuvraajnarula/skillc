# Skillc

Skillc helps solo developers and engineering teams turn existing Markdown procedures into reusable agent skills. It maps a source file into a typed intermediate representation, runs structural and trigger checks, and emits files for supported agent hosts.

The goal is to reduce copy/paste drift and catch obvious routing mistakes before a workflow is shared. Skillc does not currently run an agent model or prove that a skill improves task results.

## Live compile output

```
npx skillc compile SKILL.src.md --output ./output --targets claude cursor markdown
npx skillc stats SKILL.src.md
```

```
Token Analysis
  Original: 2,410 tokens
  Optimized: 480 tokens (budget: 5000)
  Savings: 1,930 tokens (80.1%)

Blocks: 9
  Triggers: 1
  Rules: 7
  Steps: 5
  Checks: 5
  Actions: 3

Targets:
  claude:   95 tokens  (budget 150, -36.7%)  tier0 verbatim + tier1 distilled
  cursor:   180 tokens (budget 200, -10.0%)  tier0 + tier1 + tier2 index
  markdown: 480 tokens (budget 5000, -90.4%) tier0 + tier1 + tier2 inline + spills

Compression passes: 0 (rounded up from real compile; real output shown above)
Trigger regression: 0 (skillc test with bundled prompts passes)
```

## Verification & Guardrails

| Area | Status | Details |
|------|--------|---------|
| **Evaluation** | ✅ Local + Docker + Deno | Trigger precision/recall/F1, task success, latency, tokens, cost |
| **Policy system** | ✅ Allowlist/denylist | Env overrides, approval gates, CLI `policy check/merge` |
| **Compat CI** | ✅ Schema validation | Cursor `.mdc`, Claude `SKILL.md`, generated scripts |
| **Lint** | ✅ Structural checks | Metadata, trigger quality, risky commands, fallback classification |
| **Test** | ✅ Determinism | Phrase + glob matching; `skillc stats` shows compression math |

Eval, policy, and compat exist to prove compression did not cause semantic drift. They do not replace real agent runs.

## Project Status

| Area | Status | Details |
|------|--------|---------|
| **Core compiler** | ✅ Stable | Markdown → IR → artifacts, deterministic hashes, incremental builds |
| **CLI** | ✅ Complete | 8 commands: compile, test, lint, eval, ir, stats, compat, policy |
| **Targets** | ✅ 3 | Claude Code, Cursor, Markdown (micro-router) |
| **Tests** | ✅ 16/16 pass | Unit + integration across 5 packages |
| **Type safety** | ✅ Strict | TypeScript strict mode, zero `any` in new code |
| **CI/CD** | ✅ Configured | GitHub Actions matrix, Dependabot, publish on tag |

**Monorepo**: 5 packages (`core`, `gateway-hook`, `eval`, `compat-ci`, `skill-workflow`)

## Quick start

Requires Node.js 20 or later.

```bash
# Cross-platform (macOS, Linux, Windows)
npm install
npm run build
npx skillc lint SKILL.src.md
npx skillc test SKILL.src.md \
  --prompts "Please review this code" \
  --negative-prompts "What is the weather?" \
  --files src/parser/classifier.ts
npx skillc compile SKILL.src.md --output ./skill-output
```

By default, `compile` emits Claude and Cursor outputs. Pass `--targets claude cursor markdown` to choose targets explicitly, or `--force` to recompile an unchanged source file.

## Use an existing workflow

Start with a Markdown file that contains the workflow you already use. Add YAML frontmatter for the skill's name, description, and optional Cursor file globs:

```yaml
---
name: code-review
description: Review code changes for correctness and maintainability.
globs:
  - "**/*.ts"
---
```

Use recognizable headings such as `## Triggers`, `## Rules`, `## Steps`, `## Checks`, `## Actions`, and `## References`. Trigger phrases can be listed under `## Triggers`; executable commands belong in `## Actions` code fences. Keep the workflow's domain-specific expertise and examples in the Markdown rather than adding generic instructions the agent already knows.

Heading aliases are supported: e.g., `## When to use`, `## Trigger`, `## When` all map to Triggers; `## Guidelines`, `## Principles`, `## Constraints` map to Rules; `## Tasks`, `## Procedure`, `## Instructions` map to Steps; `## Validation`, `## Verify`, `## Assertions` map to Checks; `## Commands`, `## Run`, `## Execute` map to Actions; `## Links`, `## Resources`, `## See also` map to References.

## Explicit section markers

For stricter parsing, add explicit section markers as HTML comments:

```markdown
<!-- skillc:section=Triggers -->
## Triggers
phrase: "code review"
```

Enable strict mode to require these markers:

```bash
npx skillc compile SKILL.src.md --strict
npx skillc lint SKILL.src.md --strict
```

In strict mode, sections without explicit markers produce lint errors.

## Test trigger rules

`skillc test` checks configured trigger phrases against positive and negative prompts, and configured globs against relative file paths:

```bash
npx skillc test SKILL.src.md \
  --prompts "Please review this change" \
  --negative-prompts "Explain how photosynthesis works" \
  --files src/feature.ts
```

These are deterministic checks of the declared phrases and basic `*`, `**`, and `?` glob patterns. They do **not** simulate an agent host's model-based activation, evaluate the quality of generated answers, or measure time and token savings. Use them to catch mismatches in your trigger rules, not as a quality score.

## Dry-run mode

Preview what a compiled skill would do without executing commands:

```bash
npx skillc compile SKILL.src.md --output ./skill-output --dry-run
```

The generated script sets `DRY_RUN = true` and logs each check/action it would run instead of executing them. Use this to verify the workflow order and parameters before a real run.

**Default behavior**: `--dry-run` is enabled by default (equivalent to `--dry-run=true`). Use `--execute` to actually run commands:

```bash
npx skillc compile SKILL.src.md --output ./skill-output --execute
```

## Evaluation harness

Run end-to-end skill evaluations against real or simulated agent hosts:

```bash
# Local dry-run (default, no external dependencies)
npx skillc eval SKILL.src.md --prompt "review my code" --host local --dry-run

# Execute with local runner
npx skillc eval SKILL.src.md --prompt "review my code" --host local --execute

# Run against Docker sandbox (requires Docker)
npx skillc eval SKILL.src.md --prompt "review my code" --host docker --image node:20-alpine

# Run with Deno sandbox (requires Deno)
npx skillc eval SKILL.src.md --prompt "review my code" --host deno

# Evaluate multiple prompts from file
npx skillc eval SKILL.src.md --prompts-file prompts.json --host local
```

Outputs a detailed evaluation report with trigger precision/recall/F1, task success rate, latency, token usage, and estimated cost. Supports LLM-as-judge for semantic trigger matching (requires OpenAI or Anthropic API key).

## Policy system

Manage command execution policies with allowlists/denylists and environment overrides:

```bash
# Create default policy
npx skillc policy init -o policy.json

# Check if command is allowed
npx skillc policy check npm run lint -p policy.json
npx skillc policy check rm -- -rf / -p policy.json

# Merge skill actions into policy
npx skillc policy merge SKILL.src.md -p policy.json -o merged-policy.json
```

Policies support:
- **Allowlist/Denylist** with glob patterns for commands and args
- **Severity levels**: info, warning, critical
- **Requires approval** flag for high-risk actions
- **Environment overrides** (dev, staging, prod, etc.)
- **Default action** (allow or deny)

Example policy:
```json
{
  "version": "1.0",
  "defaultAction": "deny",
  "allowlist": [
    { "command": "npm", "args": ["run", "lint"], "description": "Run linter" }
  ],
  "denylist": [
    { "command": "rm", "args": ["-rf", "*"], "severity": "critical" }
  ],
  "environmentOverrides": {
    "prod": {
      "denylist": [
        { "command": "npm", "args": ["publish"], "severity": "critical" }
      ]
    }
  }
}
```

## Sandbox runners

Run skill evaluations in isolated environments:

- **Docker**: Configurable image, memory/CPU limits, network isolation, read-only rootfs, allowed path mounts
- **Deno**: Configurable Deno permissions (read, write, net, env, run, ffi, hrtime)

```bash
# Docker with custom limits
npx skillc eval SKILL.src.md --prompt "test" --host docker \
  --image node:20-alpine --memory 512m --cpus 0.5 --read-only-rootfs

# Deno with permissions
npx skillc eval SKILL.src.md --prompt "test" --host deno \
  --allow-read --allow-write --allow-net
```

## Compatibility CI

Validate emitted artifacts against schemas:

```bash
# Validate all targets
npx skillc compat ./skill-output

# Specific targets only
npx skillc compat ./skill-output --targets cursor markdown

# JSON output for CI
npx skillc compat ./skill-output --json

# Strict mode (fail on warnings)
npx skillc compat ./skill-output --strict
```

Checks: directory structure, schema compliance, trigger presence, script quality (DRY_RUN, async exec).

## Commands

- `skillc lint <source>` — checks required metadata and reports structural warnings, including trigger quality and risky command detection.
- `skillc test <source>` — checks positive/negative prompt examples and file-glob examples.
- `skillc eval <source>` — runs end-to-end skill evaluations against agent hosts.
- `skillc ir <source>` — prints the parsed intermediate representation as JSON.
- `skillc compile <source>` — emits selected host formats and the SkillIR.
- `skillc stats <source>` — compares source and generated instruction token counts.
- `skillc compat <outputDir>` — validates emitted artifacts compatibility.
- `skillc policy` — manages command execution policies (init, check, merge).

Run `skillc <command> --help` for command options.

### Lint checks

`skillc lint` performs the following checks:

- **Required metadata**: name, description, triggers
- **Structure**: unrecognized headings, empty sections, duplicate IDs
- **Trigger quality**:
  - Generic phrase detection (e.g., "review", "check", "analyze" alone)
  - Missing negative phrases warning
  - Overlapping globs detection
  - Cross-trigger phrase/glob overlap detection
- **Risky command detection** in Actions:
  - High-risk: `rm -rf`, `git push --force`, `docker rm -f`, `kubectl delete`, `terraform destroy`, SQL `DROP`/`DELETE`/`TRUNCATE`, `dd`, `mkfs`, `fdisk`, shutdown/reboot, pipe-to-shell
  - Medium-risk: `git reset --hard`, `git clean -fd`, `docker stop/rm`, `npm publish`, `pip install`, `curl/wget | sh`, `chmod 777`, `sudo`

### Eval fixture export

Export a deterministic evaluation fixture for CI and benchmarking:

```bash
npx skillc compile SKILL.src.md --output ./skill-output --eval-fixture
```

Produces `eval-fixture.json` with the SkillIR, expected checks/actions/steps, trigger phrases/globs, and risk labels for each action. Use this to build eval harnesses that measure trigger precision/recall, task success, and cost/latency across hosts.

## Current limits

- Classification prefers explicit section markers (`<!-- skillc:section=... -->`) and recognizable headings. Unusual layouts can fall back to heuristic content scoring; ambiguous blocks are tracked via `fallbackReason` and surfaced as lint warnings.
- Trigger tests cover explicit phrases and globs. Host-specific matching and task outcomes need real agent evaluations; `skillc eval --compare-baseline` can run the same deterministic checks against raw `SKILL.src.md` and compiled output to catch compression drift.
- Generated action scripts execute commands from the source workflow. Review those commands before running the generated script.
- YAML checks in generated scripts use a bundled, spec-compliant pure-TS YAML parser by default; complex YAML that falls outside the bundled parser still requires `js-yaml` (JS) or `PyYAML` (Python) in the runtime environment.
- Policy evaluation is local and stateless; native host approval flows (Claude Code PreToolUse hooks, Cursor rule guardrails) are emitted as adapters but still need the host to honor them.
- Sandboxing defaults to a zero-dependency Node.js isolated runner; Docker and Deno are available for full OS/network isolation and are auto-detected at startup.
- LLM-as-judge evaluation requires API keys or a local OpenAI-compatible endpoint (Ollama / LM Studio via `--judge-base-url`).
- Eval caching is content-addressed; repeated runs with the same `irHash + prompt + judgeModel + rubricVersion` reuse cached verdicts.

For best results, keep one skill focused on a coherent workflow, include realistic positive and negative trigger examples, and revise it when real runs expose a miss or false trigger.