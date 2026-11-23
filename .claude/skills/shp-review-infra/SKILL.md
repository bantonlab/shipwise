---
name: shp-review-infra
description: Review CI, packaging and release changes.
---

- INFRA-01 What's published (the package's `files` in `package.json`) holds only what users run: `bin/`, `lib/`, `ui/dist/`, `templates/`. No tests, dev tooling or local files.
- INFRA-02 The package has no runtime dependencies; anything new goes in devDependencies, pinned exactly.
- INFRA-03 CI keeps every required check, including that `ui/dist/` matches `ui/src/`; no skipped tests or weaker gates.
- INFRA-04 Actions are pinned to a major version or digest; workflow permissions stay minimal.

This repo
- CI: `.github/workflows/ci.yml` runs `npm run check` and the `ui/dist/` check on Node 22. Users run the package with `npx github:bantonlab/shipwise` (later `npx shipwise`); there's no image or service. The `Makefile` is for developing shipwise only
- Secrets: none
