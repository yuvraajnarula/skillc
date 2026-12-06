---
name: "code-review"
description: "Comprehensive code review skill for pull requests"
version: "1.0.0"
author: "skillc team"
tags:
  - "code-review"
  - "pull-request"
  - "quality"
capabilities:
  - "filesystem"
  - "network"
globs:
  - "**/*.ts"
  - "**/*.js"
  - "**/*.py"
  - "**/*.md"
alwaysApply: false
---

**Triggers:** code review, review my code, review this PR, check my changes
**Globs:** **/*.ts, **/*.js, **/*.py, **/*.md
- Always start with a high-level summary before diving into details
- Focus on correctness, security, and maintainability
- Prefer asking questions over making assumptions
- Never approve code you don't understand
- Check for proper error handling and edge cases
- Verify tests cover new functionality
- Ensure commit messages are clear and descriptive
- Look for performance implications of changes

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

## References
- [See CONTRIBUTING.md for contribution guidelines](CONTRIBUTING.md)
- [See docs/code-review-checklist.md for detailed che](docs/code-review-checklist.md)
