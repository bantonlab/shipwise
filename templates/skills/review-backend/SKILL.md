---
name: review-backend
description: Review staged server changes for layering, access control, queries, concurrency, scaling and error contracts.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- BE-01 Layering holds: handlers call services, services call data modules, never the database directly.
- BE-02 Access checks only read. A permission function never creates rows; checks run in parallel and a find-then-create races into duplicates.
- BE-03 Every new endpoint goes through the feature's one central access check, scoped to the tenant or owner.
- BE-04 One purpose per query; independent reads run in parallel; dependent writes share a transaction.
- BE-05 No N+1 queries, unbounded result sets or lookups by scanning when a keyed lookup would do.
- BE-06 Stateless: nothing assumes one process; scheduled work runs once across instances.
- BE-07 Retries, webhooks and jobs are idempotent; external calls have timeouts.
- BE-08 Input is validated at every entry point; API changes stay backward compatible.
- BE-09 Errors meant for users carry a translatable code, never internal details; logs carry no secrets or PII.

This repo
- Layers: <paths>. Validation: <library>. Central access check: <function>
