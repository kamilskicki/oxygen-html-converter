# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `1.0.x-beta` | Yes |
| `0.9.x-beta` | Security fixes only for legacy emitter |
| Older versions | No |

## Reporting a Vulnerability

Do not open a public GitHub issue for security vulnerabilities.

1. Use GitHub Private Vulnerability Reporting for this repository when available.
2. Otherwise, contact the repository owner privately with `Security` in the subject line.

Please include the plugin version or commit hash, minimal reproduction HTML/CSS, and whether exploitation requires authentication or `unfiltered_html`.

See [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) for the browser sandbox, server sanitizer, and capability boundaries.
