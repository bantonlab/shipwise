# Review bundles

Disciplines are grouped by **when they apply**, not by topic. If a change touches
frontend files, every frontend concern applies at once: design system, measurements,
accessibility, client performance and client security. So those concerns live in one
`review-frontend` skill, run by one reviewer. That gives fewer runs, less duplicated
context gathering, and one reviewer who sees how the concerns interact.

Each bundle becomes a skill at `.claude/skills/review-<bundle>/SKILL.md`. The config entry
in `sgb-orchestrator/config.json` decides when it runs (`always`, `paths`, `when_flags`).

## Default bundles

| Bundle | Runs when | Covers |
|---|---|---|
| `core` | Always | Spec conformance, repo conventions, simplicity and reuse, error handling, baseline security, new dependencies, docs |
| `frontend` | UI paths change | Design system, components, measurements, states, responsive layout, a11y, i18n, client performance and security |
| `backend` | Server paths change | Layering, API contract, authn/authz, validation, concurrency and idempotency, jobs, observability, server performance |
| `data` | Schema, migrations, models or queries change, or `data_model_change` | Schema conventions, migration safety, indexes and queries, integrity, privacy and retention |
| `infra` | Deploy, CI, container or runtime config change | Multi-pod runtime, config and secrets, health and shutdown, rollout and rollback, CI, cost |
| `architecture` | `multi_phase` or `data_model_change` (first cycle only) | The whole change set against architecture.md: boundaries, coupling, consistency, readiness for later phases |

Baseline security is in `core` because every change can introduce it. The deep security
checks live in the bundle where the attack surface is: authz and injection in backend, XSS
in frontend, secrets and network exposure in infra.

## What each bundle should check

These lists are **areas to turn into repo-specific checks**, not checks to copy as they
are. For each area, the installer finds this repo's version, such as the exact token file,
the error-handling helper or the migration tool. It writes a check only where the repo has
a specific rule, or where the area is a known trap here. Drop any area the model would get
right without being told.

### core
- Does the change implement every requirement in the spec, and nothing the spec doesn't ask for?
- CLAUDE.md conventions that are easy to miss in review, such as module boundaries, naming and file placement
- Reuse: existing helpers, components or services that were duplicated
- Error handling follows the repo's pattern (where errors are wrapped, logged and surfaced)
- Baseline security: no secrets in code, validation at trust boundaries, authz present on any new entry point
- New dependencies: is the package justified, is the license on the allowed list, is it maintained, does it duplicate an existing dependency
- Public behavior changes are reflected in the docs and changelog the repo actually keeps

### frontend
- Design system: tokens only (name the token file paths), no raw colors, spacing or font values
- Components: the repo's component library is used, with no near-duplicates (name the library path and the usual offenders)
- Measurements: spacing scale, type scale, breakpoints, touch target sizes (state the actual values)
- Visual cohesion with neighboring screens: same patterns for forms, tables, empty states and modals
- States: loading, empty, error and disabled on every data-driven view
- Accessibility: semantics, labels, keyboard path, focus management in dialogs, contrast against the tokens
- i18n: user-facing strings go through the repo's translation mechanism, if it has one
- Client performance: bundle impact of new imports, memoization rules the repo follows, image handling
- Client security: no unsafe HTML injection, no secrets or internal URLs in client code
- Analytics and tracking events the repo requires for new UI

### backend
- Layering rules: what may call what (handler → service → repository, or the repo's equivalent)
- API contract: backward compatibility, versioning policy, error response shape, pagination convention
- Authn/authz: where permission checks must live, tenant or org scoping on every query
- Input validation: the repo's validation library at every entry point
- Concurrency and idempotency: retries, webhook replays, duplicate job runs, transaction boundaries, locking approach
- Background jobs and queues: idempotent handlers, timeouts, dead-letter handling
- External calls: timeouts, retries with backoff, circuit breaking per the repo's client wrappers
- Observability: structured logs with no PII, metrics and traces for new endpoints and jobs, alertable error paths
- Server performance: N+1 query patterns from the app side, unbounded queries, caching rules

### data
- Schema conventions: naming, primary key type, timestamps, soft-delete policy, enum handling
- Migration safety: zero downtime (expand, then migrate, then contract), reversible, no long locks on large tables, batched backfills
- Deploy ordering: can old code run against the new schema, and new code against the old one?
- Indexes for new query patterns, foreign keys and constraints, uniqueness that matches business rules
- Data model fit: does it represent the domain in the spec, and will it hold up for the next likely requirement?
- Privacy: PII fields identified, encryption at rest where required, retention and deletion paths
- ORM or query-builder rules specific to the repo

### infra
- Multi-pod runtime: no in-process state shared across requests, shared caches and locks via the repo's mechanism, a single runner for cron and leader-only work
- Graceful shutdown, readiness and liveness probes, startup ordering
- Config and secrets: the env var naming convention, where secrets come from, every environment updated
- Resource requests and limits, autoscaling impact
- Rollout: feature flag conventions, rollback path, migration-before-deploy ordering
- CI and CD: pipeline changes keep the required checks; no skipped tests or weaker gates
- Cost: new managed resources, log volume, egress

### architecture
- The implementation matches the approved architecture.md, and any deviations are explained
- Module boundaries and dependency direction are respected; no new cycles
- Consistent with existing patterns for the same problem elsewhere in the repo
- Later phases in tasks.md remain feasible with what's been built
- When `data_model_change` is set: the data model across the whole change set, not file by file

## Optional bundles

Add these only if the repo has the surface:

- `mobile`: platform guidelines, offline behavior, app store constraints
- `sdk` or `public-api`: semver, deprecation policy, generated clients, docs
- `ml` or `llm`: prompt and eval changes, model and version pinning, cost per call, prompt injection
- `payments` or `compliance`: regulated flows that need stricter checks than core and backend give

## Routing notes

- Globs use bash `[[ == ]]` matching, where `*` also matches `/`. So `apps/web/*`
  covers everything under it.
- A file can trigger several bundles, which is expected.
- `when_flags` applies only on the first build cycle. QA rounds route by path only.
- The model router (`router.model_assist`) can only **add** bundles that exist in
  config. It never removes one.
