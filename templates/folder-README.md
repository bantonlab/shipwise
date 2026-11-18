# shipwise

This folder holds what makes shipwise this repo's own: its skills, its rubric, its task lists,
and the scores that show how accurate its reviews and self-scores are. shipwise's commands,
agents and Stop hook are in `.claude/` (`shipwise upgrade` keeps them current). Everything in
this folder belongs to the repo and is sharpened by the retro that closes every task.

```
shipwise/
  skills/           the repo's skills: build, plan, review-*, test-*, commit, and its overrides
                    of pack skills (with .origin.json saying what each overrides)
  rubric.md         what good work means here: dimensions with 1/3/5 anchors
  config.json       commit on approval (default off), task archiving, skills to ignore
  packs.json        packs the repo relies on, so teammates get them (shipwise import)
  scores.jsonl      one line per retro: both scores, findings and misses per skill,
                    defects that reached you, and the controls and edits made
  tasks/
    <git-user-name>/  one folder per person: tasks.md, archive/, specs/, runs/
  cli               ./shipwise/cli skills | override | import | tasks | status | report | upgrade | doctor
  version.json      the shipwise version, and hashes of its files for upgrade
  local/            the report, fetched packs and upgrade leftovers (gitignored)
```

## Skills from gstack, pstack and other packs

/shipwise uses the review skills already installed on your machine as they are, next to the
repo's own. A skill in `skills/` with the same name overrides one from a pack:
`./shipwise/cli override review` copies gstack's `review` here, and from then on shipwise runs
and edits the copy. The original is never changed, and `./shipwise/cli skills` tells you when it
has moved on since. `./shipwise/cli import gstack` records a pack in `packs.json` so teammates
who don't have it get it fetched.

## How work flows

1. Add a task at the top of your `tasks.md`, or run `/shipwise "what to build"`.
2. `/shipwise` plans and builds. It stops for your approval only for multi-phase work or
   decisions the code can't settle. Fresh-context agents then review, test and score the change.
3. You test it and say how it went. The retro, the last stage of `/shipwise`, traces anything that reached you to its
   cause, proposes the strongest fix (a type or test first, a review check last), and applies
   what you approve in one go.

Each finished task keeps a `Result:` line saying what was done and why, so the task list is
the repo's memory. Finished tasks past the newest three move to `archive/` on their own.
