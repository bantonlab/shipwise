# Specs

Specs for tasks that need more than a few lines in `../tasks.md`. Link a spec from its task
(`Spec: specs/login-rate-limit.md`), and every step of the run reads it.

- Small features: one file, e.g. `specs/login-rate-limit.md`.
- Bigger features: a folder of files, e.g. `specs/billing/overview.md` and `specs/billing/data.md`.
  Link the folder (`specs/billing/`) or the files you mean.

A spec usually covers:

- **Problem:** who has it, and what it costs them today.
- **Goal:** what success looks like, in one or two sentences.
- **Requirements:** numbered, so tests and reviews can cite them.
- **Out of scope.**
- **UX notes:** flows, screens and states; name existing screens it should feel like.
- **Data:** new or changed information to store, in product terms.
- **Constraints:** performance, security, compliance, rollout and deadlines.
- **Open questions:** settle these before you start the task.
