---
name: summary
description: Write summary.md so a person can review the data model and approach in about five minutes. Used by a Summary step.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- Base it on the full diff since the task started and on spec.md.
- Lead with the outcome: what changed and whether it works.
- Sections: Data model (table: entity, field, type, why), Migrations and deploy order, How it works (one or two short paragraphs), Deviations, Risks, Verified and not verified, Review first.
- Review first: numbered, riskiest first; each a path:line, the decision, the risk, and one yes/no question.
- Bullets over prose; one claim per sentence; one name per concept throughout.
- Frontmatter: status: pending.

This repo
- Diagram format: <e.g. mermaid>
