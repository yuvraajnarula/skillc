# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 0.1.x   | :white_check_mark: |

## Reporting a Vulnerability

If you discover a security vulnerability in Skillc, please report it responsibly:

1. **Do not** open a public issue for security vulnerabilities
2. Email the maintainers at: **yuvraajnarula30@gmail.com**
3. Include the following details:
   - Description of the vulnerability
   - Steps to reproduce
   - Potential impact
   - Any suggested fixes

## Response Timeline

- **Acknowledgment**: Within 48 hours
- **Initial Assessment**: Within 5 business days
- **Fix Development**: Depends on severity (typically 2-4 weeks)
- **Disclosure**: Coordinated with reporter

## Security Considerations

Skillc processes Markdown files and generates executable scripts. When using Skillc:

- Only compile skills from trusted sources
- Review generated scripts before execution
- The `--force` flag bypasses lockfile checks - use with caution
- Generated scripts run with your user permissions

## Safe Usage Guidelines

1. **Source Verification**: Only compile `SKILL.src.md` files from trusted repositories
2. **Script Review**: Inspect generated scripts in `scripts/` before running
3. **Lockfile Integrity**: Commit `.skillc.lock` to track IR changes
4. **Dependency Updates**: Keep dependencies updated (`npm audit`, `npm update`)

## Disclosure Policy

We follow responsible disclosure. Security fixes will be released as patch versions with details published after users have had time to upgrade.