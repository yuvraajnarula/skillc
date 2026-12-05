# Contributing to Skillc

Thank you for your interest in contributing to Skillc! This document outlines the process for contributing to the project.

## Getting Started

1. Fork the repository
2. Clone your fork: `git clone https://github.com/your-username/skillc.git`
3. Install dependencies: `npm install`
4. Build the project: `npm run build`
5. Run tests: `npm test`

## Development Workflow

1. Create a new branch for your feature or fix: `git checkout -b feature/your-feature-name`
2. Make your changes
3. Ensure all tests pass: `npm test`
4. Ensure the build passes: `npm run build`
5. Run linting: `npm run lint` (if available)
6. Commit your changes with a clear message
7. Push to your fork and open a Pull Request

## Commit Message Convention

We follow conventional commits format:

- `feat:` - New feature
- `fix:` - Bug fix
- `docs:` - Documentation changes
- `test:` - Adding or updating tests
- `refactor:` - Code refactoring
- `chore:` - Maintenance tasks

Example: `feat: add support for new agent target`

## Code Style

- Follow the existing TypeScript code style
- Use meaningful variable and function names
- Add JSDoc comments for public APIs
- Keep functions small and focused

## Testing

- Write unit tests for new functionality
- Ensure existing tests continue to pass
- Test manually with the CLI when possible:
  ```bash
  node dist/cli.js compile SKILL.src.md -o output --targets claude cursor markdown
  ```

## Pull Request Process

1. Ensure your PR description clearly describes the problem and solution
2. Link any related issues
3. Ensure CI passes (tests, build, lint)
4. Request review from maintainers
5. Address feedback promptly

## Reporting Issues

When reporting issues, please include:
- Steps to reproduce
- Expected behavior
- Actual behavior
- Environment details (OS, Node version, etc.)
- Relevant logs or error messages

## Code of Conduct

Please be respectful and constructive in all interactions. We follow the [Contributor Covenant](https://www.contributor-covenant.org/) code of conduct.

## Questions?

Feel free to open an issue for any questions about contributing.