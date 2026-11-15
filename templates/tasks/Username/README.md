# Your task folder

`sgb init` names this folder after you: your git user name, lowercased with dashes, or
`username` if git has no name set. Set `SGB_USER` to choose another. Teammates each get
their own folder next to it.

- One subfolder per task: `sgb new <task>` creates it with `spec.md` and `tasks.md`.
- `sgb run <task>` adds `state.json`, `factory.log`, `logs/` and `reviews/` as it runs.
  `runs/` (raw Claude output) is gitignored.
- `archive/` is for finished tasks. `workflows/` and `skills/` are reserved for your own
  workflows and skills.
