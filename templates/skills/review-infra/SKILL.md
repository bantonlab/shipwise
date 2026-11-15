---
name: review-infra
description: Review staged deploy, CI, container and runtime config changes.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- INFRA-01 No in-process state shared across requests; caches and locks use the shared mechanism.
- INFRA-02 Cron and leader-only work runs once, not once per instance.
- INFRA-03 Health checks, graceful shutdown and startup order are correct.
- INFRA-04 New config and secrets follow the naming convention and exist in every environment.
- INFRA-05 Resource limits and autoscaling are set for anything new.
- INFRA-06 Rollout has a flag or a rollback path; migrations run before the code needs them.
- INFRA-07 CI keeps every required check; no skipped tests or weaker gates.
- INFRA-08 New managed resources, log volume and egress have a cost you'd accept.

This repo
- Environments: <list>. Secrets come from: <source>
