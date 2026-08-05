# Changelog

All notable changes to this project are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Security

- **Marketplace injection scanner (`lib/injectionScan.ts`)**. The advisory prompt-injection
  heuristic now also catches trigger phrases smuggled with zero-width / bidi-control Unicode
  (e.g. `ignore` + U+200B + `previous` + U+200B + `instructions`), a documented OWASP LLM01
  technique. It scans the raw, invisible-stripped, and invisible-space-replaced views of the
  text so both mid-word and between-word smuggling are caught, and separately flags the mere
  presence of such characters as its own, non-accusatory, advisory-only reason.

### CI

- `npm run typecheck` (`tsc --noEmit`) is now a required CI step. `vite build` (esbuild) does
  not type-check, so a real type error (`components/PlanBadge.tsx` vs. its caller) had been
  silently shipping through a green build, fixed in this pass.
- `npm run audit:ci` (`scripts/audit-ci.mjs`), an existing, documented dependency-vulnerability
  gate with an allowlist mechanism, is now wired into CI. It previously existed on disk but was
  never invoked anywhere.
- `CONTRIBUTING.md`'s pre-PR checklist updated to match.

### Fixed

- `npm audit fix`. Bumped transitive `brace-expansion` and `undici` (both dev-only, via
  `eslint-plugin-react` and `jsdom`) to close two high-severity advisories
  ([GHSA-rgw5-rvv9-x895](https://github.com/advisories/GHSA-rgw5-rvv9-x895),
  [GHSA-4cwx-7wf7-3272](https://github.com/advisories/GHSA-4cwx-7wf7-3272)).
