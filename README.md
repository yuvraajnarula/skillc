# Skillc

Skillc helps solo developers and engineering teams turn existing Markdown procedures into reusable agent skills. It maps a source file into a typed intermediate representation, runs structural and trigger checks, and emits files for supported agent hosts.

The goal is to reduce copy/paste drift and catch obvious routing mistakes before a workflow is shared. Skillc does not currently run an agent model or prove that a skill improves task results.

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

## Commands

- `skillc lint <source>` checks required metadata and reports structural warnings, including trigger quality and risky command detection.
- `skillc test <source>` checks positive/negative prompt examples and file-glob examples.
- `skillc ir <source>` prints the parsed intermediate representation as JSON.
- `skillc compile <source>` emits selected host formats and the SkillIR.
- `skillc stats <source>` compares source and generated instruction token counts.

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

- Classification is based on Markdown structure and recognizable section headings; unusual layouts may not map to the intended block types. Ambiguous classifications are tracked via `fallbackReason` and surfaced as lint warnings.
- Trigger tests validate explicit phrases and globs only. Host-specific matching and task outcomes need real agent evaluations.
- Generated action scripts execute commands from the source workflow. Review those commands before running the generated script.
- YAML checks in generated scripts use a built-in simple parser (no external dependency). Complex YAML (anchors, aliases, complex mappings) may not parse correctly; for those cases install `js-yaml` (JS) or `PyYAML` (Python) and the generated script will use the library if available.
- The micro-router Markdown output uses a token budget; very long reference content may be truncated with a spill file.

For best results, keep one skill focused on a coherent workflow, include realistic positive and negative trigger examples, and revise it when real runs expose a miss or false trigger.