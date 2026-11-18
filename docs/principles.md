# How shipwise thinks

AI-generated code behaves like poured concrete, not hand-carved stone. When you stopped
carving every block by hand, you lost the ability to guarantee integrity just by knowing your
own chisel strokes. So you learn structural mechanics, stress-test the load paths, and
control the quality of the pour, because poured concrete cracks under load if you trust the
mixer and skip the rebar.

That makes building with AI closer to manufacturing than to craft. You can't inspect every
atom, so you need durable principles, honest measurements, and control over the production
line. shipwise borrows the ones that have held up longest, from the Toyota Production System,
and applies them where they change what gets built. Each one is automatic: you add tasks,
test what comes back, and approve. The rest is shipwise's job.

## 1. Stop the line when something's wrong (jidoka)

A defect found and fixed at the station costs minutes; one found by the customer costs trust.
**In shipwise:** fresh-context reviewers must clear every MUST before the handoff, a run that
needs a person stops and says so (`waiting`), and nothing marked broken is handed on as done.

## 2. Make mistakes impossible, not just noticed (poka-yoke)

A check someone has to remember is the weakest control there is. **In shipwise:** every
defect that reaches you is locked in with the strongest practical control, in this order:
**prevent** it (a type, a constraint, an API that can't be misused), **test** for it (a test or
lint rule that fails the build), **review** for it (a check in a review skill), and only then
**manual** (a step in "Test by hand"). A defect class that comes back moves up the ladder, and
the review check a test replaces is deleted. Over time the review skills shrink and the rebar
grows.

## 3. Know your load paths

Not every wall carries the building. **In shipwise:** `/shipwise-setup` lists the few flows that
must never break (sign-in, checkout, the main write path) in CLAUDE.md, each with the test
that exercises it. A change that touches one gets that test run or written, and can't score
above 3 on `bugs` or `tests` without it. A flow that breaks without being listed becomes one.

## 4. Find the root cause (five whys, kept to three)

Fixing the symptom guarantees the next one. **In shipwise:** for every defect that reached
you, the retro asks what went wrong in the code, why it was written that way (an unclear spec,
a missing convention, a gap in the build skill), and why nothing caught it (no test, no check,
no load path). The fix goes where the cause is, not where it surfaced.

## 5. Go and see (genchi genbutsu)

Judge the work, not the report about the work. **In shipwise:** reviewers and the scorer get
the task and the code, never the builder's account of what it did. The scorer checks the
evidence itself. You test the real thing by hand.

## 6. Standard work, improved continuously (kaizen)

You can only improve a process that's written down. **In shipwise:** the repo's skills and
rubric are its standard work, owned by the repo and committed with the code. Every retro
sharpens them a little, and `git log shipwise/skills` shows how they got that way.

## 7. Small batches

Big pours crack. **In shipwise:** a task that spans independent areas or more than one load
path is split into tasks that ship one at a time, each small enough to review and to trace
when something breaks.

## Measure the line

Two numbers say whether the line is getting better, and three say whether its own
inspections can be trusted. All five are in `./shipwise/cli report`:

| Measure | What it tells you |
|---|---|
| **First-pass yield** | The share of tasks where you found no defect |
| **Escapes per task** | Defects that reached you, per task |
| **Self-score gap** | How far the self-score is from yours |
| **Review precision** | The share of review findings that held up |
| **Review recall** | The share of real defects the reviews caught before you did |

## What shipwise leaves out

Kanban boards, takt time and value-stream maps. They add ceremony without changing what gets
built.
