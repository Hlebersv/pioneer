---
name: pioneer-experiment-runs
description: Inspect run telemetry, stage transitions and stopping rules.
disable-model-invocation: true
---

# Experiment runs

Trace each run ID to its command, code revision, environment, seed, inputs, split and output locations. Mark gaps explicitly. Separate queued, started, completed, stopped and failed states using timestamps and terminal evidence.

For a single verified trajectory, emit each observed step as one line starting with `DESK_METRIC:`, a space and a flat JSON record. Use a nonnegative integer `step` and numeric metric fields. Omit unverified values. Never merge unrelated runs, splits or units into one trajectory. If comparing multiple runs, keep their measurements separate in the report instead.

Compare metric trajectories at matched steps or cost, not just best values. Identify warm-up, validation cadence, stalls, divergence and incomplete checkpoints. Propose a smoke test, a baseline and a stop threshold before scaling. Return a compact run ledger with links or log paths; never submit or restart a run.
