---
name: pioneer-compute
description: Estimate resources and diagnose capacity issues before a run.
disable-model-invocation: true
---

# Compute

Inventory the requested backend, resource limits, device type and available memory from supplied evidence. Separate reserved from usable capacity. Estimate peak memory and wall time from a small representative run and state assumptions; multiply by device count for cost.

For a stall or OOM, distinguish queue delay, data starvation and memory pressure. Propose one minimal change, a budget cap and a stop signal. Do not allocate machines, install software, stop jobs or initiate charges.
