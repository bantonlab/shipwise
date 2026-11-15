---
name: review-data
description: Review staged schema, migration and query changes for safety, indexes, integrity and privacy.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- DATA-01 Names, keys, timestamps and soft deletes follow the schema conventions; read existing migrations first.
- DATA-02 Migrations are zero-downtime: expand, migrate, contract; no long locks on large tables.
- DATA-03 Old code works with the new schema and new code with the old one during deploy.
- DATA-04 Every new query pattern has an index; check the plan for the important ones.
- DATA-05 Derived state is stored as a field the triggering event sets, not recomputed from history on every read.
- DATA-06 Metadata about one side of a relationship lives with that relationship, not in a new table.
- DATA-07 Foreign keys, uniqueness and not-null match the business rules.
- DATA-08 Backfills are batched and resumable; PII has protection and a deletion path.

This repo
- Database and version: <e.g. Postgres 18>. Migrations: <tool and path>
