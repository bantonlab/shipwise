# Tasks

## Task 2: Remaining work for v0.2 and adoption

Templates

- [ ] Decide where skills live: mirror target paths in `templates/` (`templates/sgb-orchestrator/…`, `templates/.claude/skills/…`, `templates/new-task/…`, `templates/docker/`), or keep skills under `sgb-orchestrator/` and have the engine inject them. Claude Code only finds skills in `.claude/skills/`.
- [ ] Copy the default workflow into each repo at `init`, so it can be edited like any other workflow.

Quick install that users can trust

- [ ] Publish to npm from GitHub Actions with `npm publish --provenance`, so `npx sgb-orchestrator init` works.
- [ ] Add GitHub build attestations to the GHCR image workflow.
- [ ] `sgb init --quick`: scaffold, starter skills and the default workflow, with no setup agent. `sgb setup` tailors later.
- [ ] `sgb demo`: a throwaway repo with the fake `claude`, opening the dashboard on a sample run. No tokens spent, the user's repo is untouched.
- [ ] README: a "What install changes" list (one folder, `.claude/skills/`, CLAUDE.md sections, `.gitignore` lines; never commits, never runs on `main`, no telemetry).
- [ ] `sgb uninstall`: removes exactly what `init` added.
- [ ] Lower the default cost caps for new installs (today $60 per task), and show caps and each step's allowed tools in `sgb doctor` and the dashboard.
- [ ] README: state the safety model (zero runtime dependencies, localhost-only dashboard behind a token, no network calls of its own).
- [ ] Claude Code plugin entry point: `/sgb init` and `/sgb run`.
- [ ] A 30-second README GIF: drawing a workflow, then approving a run waiting at a gate.
- [ ] `CHANGELOG.md` and semantic versioning; keep the wrapper pinned to a version.
- [ ] `SECURITY.md` with how to report a vulnerability.

Release housekeeping

- [ ] Release v0.1.0: push main, tag `v0.1.0`, make the GHCR package public.
- [ ] Re-run the Docker test (`SGB_DOCKER_TEST=1 npm test`) after the `userSlug` "username" fallback change.

## Task 1

- [ ]

