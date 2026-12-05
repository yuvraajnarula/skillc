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

## Test trigger rules

`skillc test` checks configured trigger phrases against positive and negative prompts, and configured globs against relative file paths:

```bash
npx skillc test SKILL.src.md \
  --prompts "Please review this change" \
  --negative-prompts "Explain how photosynthesis works" \
  --files src/feature.ts
```

These are deterministic checks of the declared phrases and basic `*`, `**`, and `?` glob patterns. They do **not** simulate an agent host's model-based activation, evaluate the quality of generated answers, or measure time and token savings. Use them to catch mismatches in your trigger rules, not as a quality score.

## Commands

- `skillc lint <source>` checks required metadata and reports structural warnings.
- `skillc test <source>` checks positive/negative prompt examples and file-glob examples.
- `skillc ir <source>` prints the parsed intermediate representation as JSON.
- `skillc compile <source>` emits selected host formats and the SkillIR.
- `skillc stats <source>` compares source and generated instruction token counts.

Run `skillc <command> --help` for command options.

## Current limits

- Classification is based on Markdown structure and recognizable section headings; unusual layouts may not map to the intended block types.
- Trigger tests validate explicit phrases and globs only. Host-specific matching and task outcomes need real agent evaluations.
- Generated action scripts execute commands from the source workflow. Review those commands before running the generated script.
- YAML checks in generated scripts require `js-yaml` for JavaScript or PyYAML for Python; the generated script notes the install command when such a check is present.

For best results, keep one skill focused on a coherent workflow, include realistic positive and negative trigger examples, and revise it when real runs expose a miss or false trigger.
