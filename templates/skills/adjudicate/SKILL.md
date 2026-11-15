---
name: adjudicate
description: Verify, merge and filter findings from parallel reviewers. Used after each review round.
---

Starting point from sgb-orchestrator. Fill in "This repo" for this codebase, then delete this line.

- Check every finding against the actual code. Reject any you can't point to.
- Severity: blocker = wrong behaviour, data loss, security hole or broken deploy; major = likely bug or a repo rule broken with real consequences; minor = a convention issue; nit = style.
- Reject style preferences no rule backs, and findings outside the reviewer's scope.
- Merge findings about the same problem; keep the higher severity and record the merged ids.
- Escalate only what a person must decide: spec ambiguity, a product trade-off, or a risk the code can't settle. Write it as one question.
- Keep suggestions only if they're general rules not already in CLAUDE.md or the skill.

This repo
- Rules that are always blockers here: <e.g. missing tenant scoping>
