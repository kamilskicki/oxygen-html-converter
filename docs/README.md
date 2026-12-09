# Documentation

This folder contains public product and release documentation for the Core plugin.

Recommended reading order:

1. [Supported Scope](SUPPORTED_SCOPE.md)
2. [Definition of Done for v0.9.1-beta](DOD-0.9.1-BETA.md)
3. [Open Core Model](OPEN_CORE.md)
4. [Release Checklist](RELEASE_CHECKLIST.md)
5. [Release Notes for v0.9.1-beta](RELEASE_NOTES_0.9.1_BETA.md)
6. [Upgrade Guide](UPGRADE.md)
7. [Operations and cache permissions](OPERATIONS.md)
8. [Performance and Process Safety](PERFORMANCE.md)
9. [Translation Workflow](TRANSLATION_WORKFLOW.md)
10. [Dependency Audit](DEPENDENCY_AUDIT.md)

## What Each Document Covers

- `SUPPORTED_SCOPE.md`
  - what Core is expected to handle today
  - what is intentionally out of scope
  - the release quality bar for the current beta line
- `DOD-0.9.1-BETA.md`
  - release definition of done for `0.9.1-beta`
- `OPEN_CORE.md`
  - the boundary between Core and Pro
- `RELEASE_CHECKLIST.md`
  - release hygiene, staging smoke, and packaging steps
- `RELEASE_NOTES_0.9.1_BETA.md`
  - release-candidate public summary for the current beta line
- `UPGRADE.md`
  - expected `0.8.0-beta` to `0.9.x` beta upgrade behavior
  - migration behavior and post-upgrade checks
- `OPERATIONS.md`
  - Oxygen uploads/cache ownership and write-permission requirements
  - recovery steps when converter-triggered cache regeneration fails
- `PERFORMANCE.md`
  - conversion benchmark thresholds and release subprocess controls
- `TRANSLATION_WORKFLOW.md`
  - text-domain conventions and POT generation commands
- `DEPENDENCY_AUDIT.md`
  - recorded Composer and npm advisory audit notes
