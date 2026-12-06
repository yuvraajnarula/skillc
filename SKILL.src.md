---
name: "code-review"
description: "Comprehensive code review skill for pull requests"
version: "1.0.0"
author: "skillc team"
tags: ["code-review", "pull-request", "quality"]
capabilities: ["filesystem", "network"]
globs: ["**/*.ts", "**/*.js", "**/*.py", "**/*.md"]
alwaysApply: false
---

# Code Review Skill

<!-- skillc:section=Triggers -->
## Triggers
phrase: "code review", "review my code", "review this PR", "check my changes"
globs: "**/*.ts", "**/*.js"
when: "pull request opened or updated"

<!-- skillc:section=Rules -->
## Rules
- Always start with a high-level summary before diving into details
- Focus on correctness, security, and maintainability
- Prefer asking questions over making assumptions
- Never approve code you don't understand
- Check for proper error handling and edge cases
- Verify tests cover new functionality
- Ensure commit messages are clear and descriptive
- Look for performance implications of changes

<!-- skillc:section=Steps -->
## Procedure
1. Fetch the PR diff and changed files
2. Run automated checks (lint, typecheck, tests)
3. Review each changed file for:
   - Correctness and logic errors
   - Security vulnerabilities
   - Code style and consistency
   - Performance considerations
   - Test coverage
4. Summarize findings with severity levels
5. Provide actionable feedback

<!-- skillc:section=Checks -->
## Checks
- File: package.json exists
- JSON: package.json valid
- Exit: npm run lint
- Exit: npm run typecheck
- Exit: npm test

<!-- skillc:section=Actions -->
## Actions
```bash
npm run lint
```
```bash
npm run typecheck
```
```bash
npm test
```

<!-- skillc:section=References -->
## References
- See CONTRIBUTING.md for contribution guidelines
- See docs/code-review-checklist.md for detailed checklist checklist