# Skillc Evaluation Scorecard

Lightweight template for solo devs / small teams to capture real usage evidence.

---

## Participant
- **Role**: (solo dev / team of N / tech lead / etc.)
- **Project type**: (library / app / infra / etc.)
- **Primary agent target**: (Claude Code / Cursor / both / other)
- **Date**: YYYY-MM-DD

---

## 1. Setup Friction (1–5 scale + notes)

| Step | 1 = trivial … 5 = blocked | Notes |
|------|---------------------------|-------|
| Install (`npm i -g skillc` or `npx`) | | |
| Author `SKILL.src.md` | | |
| First `skillc compile` | | |
| Integrate emitted skill into agent | | |
| Iterate (edit → recompile → test) | | |

**Biggest friction point**: ________________________________________

---

## 2. Workflow Fit

**Typical session** (check all that apply):
- [ ] Write skill from scratch in `SKILL.src.md`
- [ ] Migrate existing Markdown runbook / prompt
- [ ] Tweak emitted `SKILL.md` / scripts by hand
- [ ] Run `skillc test` with golden prompts
- [ ] Run `skillc lint` / `skillc stats`
- [ ] Commit `.skillc.lock` + emitted artifacts to repo
- [ ] Share skill with teammate / across machines

**Time to first working skill**: ______ minutes

---

## 3. What Worked

- [ ] Deterministic IR hash → lockfile skips rebuilds
- [ ] Token reduction on loaded skill body
- [ ] Trigger activation on real prompts
- [ ] Zero-dep generated scripts run correctly
- [ ] Cursor `.mdc` + Claude `SKILL.md` both valid
- [ ] Progressive disclosure (refs stay out of context)
- [ ] Lint catches frontmatter / ordering issues
- [ ] Other: ________________________________________

---

## 4. What Failed / Missing

- [ ] Trigger globs not parsed from frontmatter
- [ ] Duplicate Check blocks from code fences in Actions
- [ ] Nested list items become separate Steps
- [ ] Reference summaries truncated in emitted skill
- [ ] No `skillc eval` command for batch prompt testing
- [ ] No CI integration (GitHub Actions, etc.)
- [ ] No registry / versioning / signed releases
- [ ] Other: ________________________________________

---

## 5. Would You Use Skillc Again?

- [ ] **Yes, immediately** — solves a real pain point
- [ ] **Yes, if X is fixed** — (specify X)
- [ ] **Maybe** — need to see eval / CI / registry first
- [ ] **No** — (why?) ________________________________________

**Primary reason**: ________________________________________

---

## 6. Net Promoter (0–10)

How likely to recommend Skillc to a colleague? **___ / 10**

---

## 7. One Thing to Build Next

________________________________________

---

## Submission

Return this file (or answers in any format) to the Skillc maintainers. Anonymous OK.

**Thank you.** This evidence directly shapes the roadmap.