# Command reference

[← README](../README.md)

You rarely need these: `npx github:bantonlab/shipwise` and asking your agent cover the
everyday work. Run them as `npx github:bantonlab/shipwise <command>`.

| Command | What it does |
|---|---|
| (none) | Set the repo up the first time, then open the editor (`--port n`, `--no-open`) |
| `init` | Set the repo up without opening the editor. `--instructions <file>` names the instruction file your agent reads; `--restore` puts back deleted starter skills and workflows; `--reset <name>` replaces one with the starter copy |
| `upgrade` | Replace shipwise's own skills and CLAUDE.md section with the latest (see [Upgrading](install.md#upgrading)) |
| `ui` | Open the editor without setting anything up |
| `list` / `check [name]` | List the workflows / check them (exits 1 on errors); agents run `check` after building one |
| `skills` / `import <ref>` | List skills and installed packs / copy skills into the repo (see [Skills](skills.md)) |
| `version` | Print the version |
