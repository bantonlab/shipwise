# Skills

[← README](../README.md)

Every workflow step can follow a skill. Setup adds starter skills (`shp-build`, `shp-plan`,
`shp-review-*` and others) and tailors them to your repo, and the retro keeps improving them
after each run.

shipwise is made to be used with skill packs such as gstack and pstack: they give you good
skills, and shipwise gives them an order. Any workflow step can follow a skill from a pack you
have installed, so one workflow can mix your repo's skills with gstack's and pstack's.

## Skills from gstack, pstack and elsewhere

The skill picker lists the repo's skills and the ones installed on your machine: your personal
skills (`~/.claude/skills/`, where gstack links its skills) and installed plugins' skills
(`pstack:deslop`).

An agent follows the repo's copy of a skill when there is one
(`.agents/skills/<name>/SKILL.md`). Otherwise it loads the skill by name with the Skill tool.
An installed skill works only for people who have it installed, and a skill marked
`disable-model-invocation` (such as pstack's `poteto-mode`) can't be loaded by an agent at all.
To give teammates the same skills, or to change one for this repo, import it:

```bash
npx github:bantonlab/shipwise import gstack           # an installed pack
npx github:bantonlab/shipwise import pstack:ship      # one skill from a pack
```

It also takes a GitHub repo (`owner/repo`, with `--only a,b`) or a folder.

`import` copies instruction files only (`.md`, `.txt`). It never copies scripts or binaries,
and it never follows a link out of the skill. Skills the repo already has are kept unless you
pass `--force`. The repo's copy then wins over the installed one. Tailor it to the repo
in place.
