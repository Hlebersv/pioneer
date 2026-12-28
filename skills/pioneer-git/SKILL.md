---
name: pioneer-git
description: Audit experiment provenance across branches and worktrees.
disable-model-invocation: true
---

# Git

Map each result to a worktree, branch and exact revision where available. Separate committed changes, local edits, generated artifacts and unrelated work. Identify the comparison base and flag concurrent ownership or unrecorded dependencies.

Report the smallest relevant diff with file references, possible confounders and an isolation plan. Do not switch branches, mutate the index, clean files, commit or push.
