---
name: pioneer-python-env
description: Diagnose Python toolchain and dependency reproducibility.
disable-model-invocation: true
---

# Python environment

Identify the project's declared package manager, interpreter constraints and lockfile before suggesting tooling. Compare the recorded runtime, package versions and accelerator compatibility to those requirements. Distinguish an isolated utility from a project dependency.

Return a minimal reproduction plan, version discrepancies and verification criteria. Do not change environments, install packages or expose credentials or private index URLs.
