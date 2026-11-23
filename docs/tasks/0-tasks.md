# Tasks

## Task 8: Workflows on a canvas, run by Claude Code

Result: The orchestrator is gone. shipwise workflows are graphs drawn on a React Flow canvas and saved in the repo (`.claude/shipwise/workflows/*.json`): agent nodes, parallel reviewers with skeptic votes, commands, your reviews (gates), and transitions on next, pass, fail, approved or changes, with optional limits. Each agent node picks its context: continue an earlier agent (via SendMessage, so it keeps everything it knows), start fresh, or start fresh with a handoff brief such as the commit just made. `/shipwise <workflow> [key=value] <task>` runs one: the user's Claude Code session conducts it, and `shipwise start/next` decides each next node deterministically, so reviews happen in the chat, not the page. Run records stay local (`.claude/shipwise/runs/`, gitignored). `npx github:bantonlab/shipwise` sets a repo up and opens the page (Node, or a container with `--docker`), which has Workflows, Runs (the canvas lit up by the run, each step's output, resume links) and Sessions (active and recent Claude Code sessions with resume commands), in light and dark. `init` adds the starter skills, prefixed `shp-` so they never clash with a repo's own (including new `shp-commit-testing` and `shp-ui-review`), and three default workflows (`build`: implement → commit-testing → ui-review → your review → commit-testing again, with changes going back to the implementer; `feature`; `review`); `shipwise import` copies skills from gstack, pstack, GitHub or a folder into `.claude/skills/`.

- [x] Orchestrator with UI for planning workflows. Bring that back from previous commits with Docker, but just for configuring workflows and seeing runs (with Claude resume links), no functionality / approvals in UI. Simplify massively. Process runs should not be committed to git, setup should gitignore. Orchestator UI is not necessary, can also edit config file directly with Claude or manually, and run with Claude skill only.

## Task 7: Toyota principles, a smaller user role, overrides instead of copies, and upgrades

Result: The user now only adds tasks, approves a plan when one is needed, tests the handoff and approves one retro list; the retro traces defects (three whys) and locks lessons in with the strongest control (prevent > test > review > manual) instead of asking questions. The repo's own skills moved from `.claude/skills/` to `shipwise/skills/`, so retros never write to `.claude/`; installed pack skills (gstack, pstack, plugins, vendored `.claude/skills/`) are used as they are, and a same-named skill in `shipwise/skills/` overrides one (`shipwise override`). `shipwise upgrade` replaces shipwise's own files when unedited, using hashes recorded at install.
- Plan approval only for multi-phase tasks or decisions the code can't settle; committing on approval is a setting, off by default, asked once by /shipwise-setup.
- Load paths (in CLAUDE.md) must have a passing test when a change touches them; first-pass yield and escapes per task are the headline measures. See docs/principles.md.
- `shipwise import` now only records a pack in packs.json for teammates; GitHub packs are fetched to a gitignored cache, instruction files only.

- [x] Engineering principles from the Toyota Production System, light and applied, all automatic
- [x] The user only adds, runs, approves a plan or decisions, gives feedback and approves skill changes
- [x] Commit on approval as an option, off by default, set in setup
- [x] Repo skills out of `.claude/`; pack skills used from their originals unless the repo overrides them
- [x] `shipwise upgrade` that never touches the repo's skills or anything else in `.claude/`

## Task 6: Work with gstack, pstack and other skill packs; bring back the task archive

Result: `shipwise import` brought other packs' skills into the repo, and the v0.2 task framework came back as `lib/tasks.js`: `## Task: title` gets numbered, and finished tasks past the newest 3 move to `archive/<n>-archive.md` after each retro. Superseded in Task 7, where installed skills are used in place and the repo overrides only the ones it changes.
- Unlike v0.2, only finished tasks (with a `Result:` line) are archived.

- [x] A CLI to import pstack, gstack or other skills
- [x] The committed task framework: Result lines as task summaries, numbering, auto-archiving

## Task 5: Rename to shipwise

Result: The project is now shipwise: the package, the `shipwise/` folder in repos, the `/shipwise`, `/shipwise-retro` and `/shipwise-setup` skills, the `shipwise-*` agents and the CLI. The name was free on npm, is easy to say and spell, and says what's new (it gets wiser with every task it ships).
- Commands carry the brand because gstack already has `/ship` and `/retro`, and a personal skill wins over a project skill with the same name.
- To do: rename the GitHub repo to bantonlab/shipwise. The installed wrapper fetches `github:bantonlab/shipwise`.

- [x] Rename to shipwise

## Task 4: Repo-owned skills and a self-scoring rubric

Result: Each repo now owns its skills and a rubric (`sgb-orchestrator/rubric.md`: spec, bugs, design, ui, data, tests), built from sgb's framework by /sgb-setup and sharpened by /retro. A fresh sgb-scorer rates every run, the user corrects it in /retro, and scores.jsonl plus `sgb report` track the self-score gap, review precision and review recall.
- /retro sharpens a rubric anchor when the self-score is 2+ off the user's, or a point off in the same direction three retros running.
- Defects found by the user or the scorer count as review misses, so recall measures what the reviews caught first.

- [x] Skills local to the repo, built from a general framework (architecture, data and so on), and improved over time by a feedback loop
- [x] A rubric that scores spec vs. implementation, bugs and UI cohesion, combining user and AI review feedback, and keeps improving its own accuracy

## Task 3: Skills-first rewrite

Result: sgb is now Claude Code skills instead of a workflow engine: /ship conducts a task in your own session with fresh-context reviewer and tester subagents and a Stop hook that keeps it going, and /retro turns your feedback into scores and skill edits. The v0.2 engine, dashboard and Docker mode are on the `v0.2-workflow-engine` branch.
- A static `sgb report` replaces the live dashboard: you watch a run in the session, and the report shows the score trend per skill.
- The builder stays in the main session, so the retro happens in the conversation that built the change.

- [x] For the orchestrator, what I really want is to. Run a few clog sessions in sequence automatically so I will ask it to build a feature from a specification and then I will automatically want it to go and do a code review based on another skill. Depending on what's in the previous skill or depending on what was built, so that there would be a different skill involved depending on what's built. But I think Claude can decide what skills to use intelligently so we don't have to provide the skills directly. You can just say if this is what we built then look at the skills folder and choose the right skill to use. So I really want it to just automatically build the feature, do a review, maybe do another type of review like look at do a few different kinds of reviews, use a bunch of different types of skills that are in part of the repository, and then. The user will then look at it and test it manually and give feedback. Uh, so that the skill files are updated and we can trust the reviews and the building of the feature in the first place. Bad the feedback is really the important mechanism, so that it should actually ask you a bunch of questions based on your feedback or something and then you can just add things to the skill file and continually test how well it's working. But it's really and maybe the user should score how good a job it did. And building things in this repository that's kind of maybe that's kind of a central feature. I'm not sure that I want a big like workflow plan that goes through all of these different steps. But maybe it would be useful to build something that. It also does automatic. Testing is controlled by Claude of course. But that's part of the review section you know, like it'll just go through a few different skill files and then finally it doesn't do the tests and then iterate up it by itself until they're done. You know it's all part of a skill. The only thing that's different from what I'm doing now is that it you need to automatically get a new clod session and run it based on the testing skill just run it based on a skill And the skills take care of themselves and iterates to the end until the user is required for a review But the thing that clock can't do by itself is clear the context. And then run again. Unless it can do that now, I'm not sure, but I really want it to do is clear the context from the current session after building something so that it's like a completely fresh. It gathers new context on the review. So that it's reviews it with a kind of a clear context and the review by with the existing what it would it just went through building I think it makes it makes a big difference. And then it should be in charge of running all of the tests and everything like you shouldn't run tests or bash commands outside of Claud like Claud should be given the authority to run those things. So really, the orchestrators, I uh, what I really want is that Claud just clears its own contexts. That's kind of what I really want and then it goes into the end until I review it and then it gives me a very brief summary that was put in the things that I need to review. So I don't know, review what We have so far here, Determine if it's overly complicated. I think it probably is, although I do like the workflow aspect of being able to create a workflow, but the problem is that you can't easily get into the clause sessions and then like you should be able to. I guess you can resume a clause session once it's done. So maybe the CLI will be something that works well. It will run a few different commands based on your workflow. The dashboard may or may not be needed. Maybe some people will like it. But Clog Council directly edits the workflow itself; it doesn't need a dashboard thing. I don't know. I'll just review what we currently have based on this. Don't make any changes yet. Just maybe make some recommendations or think about this a little bit more in depth of what I actually want to make this work. Well, and if it would be valuable to other people. Above and beyond other things that are already out there, like pStack or GStack. I mean maybe it's just another kind of an opinionated mode of doing work. But I need to make it my way of doing work first and actually work with it and work well. My stack will probably be like something like dictation software. Like I think it might work well if you make a little workflow for yourself. It goes through a few different cloud prompts. Builds you have an idea for a future. It helps you. It looks through the code base to spec out the future. If it's a very complicated feature, only if it's like a couple of tasks, then it doesn't mean to do that stuff and it can just go ahead and implement. And then the next thing after that is like run the code review based on whatever skills that were applicable. And then run tests. And fix everything. And then user review and feedback session to the skills that you use to create everything. Suggestions for new skills if necessary, etc. And user feedback is it done with dictation like a CLI will return and then I can directly just start talking. Like there's a list of instructions for me to read or a list of output for me to read from the last session like what it did and why and decisions for me. I specifically mind kind of like I already have in my claudemd I think.

## Task 2: Remaining work for adoption

Trimmed for v0.3: items about the workflow engine, dashboard and Docker mode are gone with them.

- [ ] Use /ship and /retro on about five real tasks here and in one other repo, scoring every run.
- [ ] Publish to npm from GitHub Actions with `npm publish --provenance`, so `npx sgb-orchestrator init` works.
- [ ] `sgb uninstall`: removes exactly what `init` added.
- [ ] Claude Code plugin entry point that installs the skills into `.claude/skills/` (they must stay editable by /retro).
- [ ] A 30-second README GIF: /ship handing off, then /retro editing a skill.
- [ ] `CHANGELOG.md` and semantic versioning; keep the wrapper pinned to a version.
- [ ] `SECURITY.md` with how to report a vulnerability.
- [ ] Release v0.3.0: push main, tag `v0.3.0`.

## Task 1

- [ ]

