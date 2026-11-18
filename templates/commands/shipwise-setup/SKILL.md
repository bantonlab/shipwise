---
name: shipwise-setup
description: Build this repo's own skills and rubric from shipwise's starter framework after `shipwise init`, or check them for drift later. Use when the user says /shipwise-setup.
disable-model-invocation: true
---

# shipwise setup

`shipwise init` added shipwise to this repo: its commands, agents and Stop hook in `.claude/`,
and the repo's starter skills in `shipwise/skills/`, a rubric in `shipwise/rubric.md`, settings in
`shipwise/config.json`, and an `## shipwise` section in CLAUDE.md. Your job is to
turn the framework into this repo's own skills and rubric: specific to its architecture, data,
UI and risks, and committed with it, so the retro that closes each task can keep sharpening them. Git is the safety
net: the user reviews the diff, so never commit.

## Rules

- **Keep the user's content.** Don't reword, reorder or delete existing rules, skills or docs.
  Editing or moving anything that existed before init needs the user's yes.
- **One home per rule.** CLAUDE.md holds what all work needs. A review skill holds checks only
  its area needs, and *points to* building rules in CLAUDE.md rather than copying them.
- **Specific beats complete.** Follow `.claude/skills/shipwise/skill-writing.md`. Every check names
  real paths, helpers, components, tables or commands. Keep a generic framework check only if
  this repo has a history of getting it wrong. Otherwise delete it, because the model already
  knows it.

## Steps

1. **Study the repo (read-only).** Find:
   - the stack, the layout and the module boundaries, with which module may import which
   - the data layer: the schema, the migrations tool, the naming, keys and soft-delete
     conventions, and the query helpers
   - the UI layer: the design system, tokens, shared components, translation and two or three
     reference screens
   - the test, lint and typecheck commands, the CI and deploy config
   - the existing instruction files (CLAUDE.md, AGENTS.md, Cursor rules), skills, agents, hooks,
     task lists and specs
   - `git log` for the areas that change most and the fixes that keep recurring
   - **the load paths:** the three to seven flows that must never break (sign-in, checkout, a
     sync, the main write path), each with its entry point and the test that exercises it end
     to end, if one exists
   - the skills already on this machine: `./shipwise/cli skills` lists the ones /shipwise can
     use (gstack, pstack, plugins, `.claude/skills/`)
2. **Ask once,** as one checkpoint (the shape in `.claude/skills/shipwise/checkpoint.md`), or
   with AskUserQuestion if it's available. **Done** says what you found in a few lines (stack,
   layout, data, UI, tests, the skills already installed). **Decisions for you** asks only what
   the repo can't tell you, each with brief context and your best guess as the recommendation:
   - deployment facts (how many instances, shared state, environments)
   - whether your list of load paths is right
   - the areas that always deserve a person's look, and recurring mistakes the history doesn't show
   - **whether shipwise should commit when they approve a task** (default: no; most people
     commit themselves)
   - whether to move an existing task list into `shipwise/tasks/<user>/tasks.md`
3. **Build the repo's skills from the framework,** in `shipwise/skills/`.
   - `review-architecture`: write the real module map and the allowed dependency directions,
     with a check for each boundary that's easy to break.
   - `review-data`: write the real schema conventions, the migration rules and the query
     helpers, if the repo stores data.
   - `review-frontend`: name the design system, tokens, components and the reference screens
     that new UI should match, if the repo has a UI.
   - `review-core`, `build`, `plan` and `test-writing`: fill in their "This repo" lines.
   - Add a `review-<area>` skill for each high-risk area this repo has (billing, auth, sync, a
     public API), with a description that says when it applies, so /shipwise picks it.
   - Delete skills for areas the repo doesn't have. Where an existing skill or checklist already
     covers an area, merge into it. In every skill, add a `Scope:` line with its real
     directories and delete the "Starting point" line.
4. **Tailor the rubric.** In `shipwise/rubric.md`, rewrite each anchor so it names this
   repo's things: the reference screens for `ui`, the boundaries for `design`, the deploy order
   for `data`. Leave out the dimensions that can never apply (`ui` in a library with no UI), but
   keep the ids of the ones you keep. Add a dimension only for a quality the user cares about
   that none covers. Delete the "Starting point" paragraph.
5. **Fit in the packs the user already has.** /shipwise already uses installed review skills
   (gstack, pstack and others) as they are, and scores them next to the repo's own. Leave the
   ones that work as they are. Where one needs this repo's specifics (its paths, conventions,
   reference screens), run `./shipwise/cli override <name>` and tailor the copy in
   `shipwise/skills/<name>/`; never edit the original. If teammates should get a pack too, run
   `./shipwise/cli import <pack>`, which records it in `shipwise/packs.json`. Add workflow skills
   and ones irrelevant to this repo to `skills.ignore` in `shipwise/config.json`.
6. **Write the settings.** In CLAUDE.md's `## shipwise` section, fill in the test command (fast
   suites first; it's what `shipwise-tester` runs), the deployment context and the load paths
   (`<flow>: <entry point> → <test>`, or "no test yet"). In `shipwise/config.json`, set
   `commit` from the user's answer. For a load path with no test, add a task to tasks.md to
   write one.
7. **Finish with a checkpoint.** **Done:** the skills you built or added, what you deleted, how
   you tailored the rubric, the load paths, and anything you couldn't place, in at most five
   lines. **Next steps:** review the diff; commit it (`chore: set up shipwise for this repo`,
   say "commit"); then try `/shipwise` on a small task, suggesting one from the repo if you saw
   a good candidate.

## Rerunning

Look for drift:
- directories that no review skill's Scope covers
- skills or rubric anchors that name paths which no longer exist
- load paths whose entry point or test has moved, and flows that broke without being listed
- overrides whose original has changed (`./shipwise/cli skills` flags them): merge what's new
- new instruction files
- a CLAUDE.md that's grown past about 150 lines
- in `shipwise/scores.jsonl`: skills with many misses or rejected findings, and rubric
  dimensions where the self-score keeps differing from the user's

Propose fixes and ask once, as above.
