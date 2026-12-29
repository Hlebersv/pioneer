# ![Pioneer](docs/images/pioneer.svg)

**Turn a research question into a small team of [Pi](https://pi.dev) agents.** Review the plan before anyone starts. Follow the work in a browser and compare the evidence behind each finding.

![Pioneer Fleet with six agents and their live updates](docs/images/swarm.png)

## Install

On the machine running Pi (macOS or Linux, Node.js 22+):

```sh
pi install git:github.com/Hlebersv/pioneer
```

Install [pi-subagents](https://www.npmjs.com/package/pi-subagents) for agent launches. Select a model in Pi. Restart Pi or run `/reload` when idle. No build is required.

Migrating from Pi Desk? Remove its package declaration first with `pi remove git:github.com/Hlebersv/pi-desk`. Do not load both plugins in one session.

## Ask a question

In the Pi terminal or Pioneer Chat:

```text
/research Why did recall fall after the last training run? Compare the evaluation split, checkpoints and retrieval settings.
```

1. **Plan.** Your current Pi model proposes a baseline, a success criterion and up to four independent checks.
2. **Review.** Inspect the roles, models and exact assignments. Cancel or confirm the launch. The planning call uses your model even if you cancel.
3. **Follow.** Open **Fleet**. Select an agent to see **Thoughts**, **Runs** and **Artifacts**.
4. **Decide.** The Director compares public results from acknowledged runs and suggests the next step. It cannot launch another experiment.

Keep the originating Pi session open for the Director. Planning, agents and synthesis can incur provider charges. Research tasks request inspection only; prompts are not a sandbox.

## Artifact explorer

Type `/artifacts` in Pi or Web Chat to browse an agent's files, diffs, tables and plots. In a connected workspace, open a file or the entire project in VS Code. For a remote machine, choose **Remote SSH** and supply the alias you use on your laptop. No Pioneer extension for VS Code is required.

[File previews, snapshots and remote editing](docs/guide.md#artifact-explorer)

## Open the workspace

Run `/pioneer` in Pi. Confirm, open [127.0.0.1:8319](http://127.0.0.1:8319/) and enter the key printed by Pi. Use `/pioneer close` to revoke access. **Treat the key like shell access.**

For a remote host, leave the listener on loopback and forward it from your laptop:

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8319:127.0.0.1:8319 my-vm
```

Prefer manual control? Type `/fleet` in Chat and choose **New swarm** or **Team**. **Standard** leaves prompts alone. **Research** lets you choose a specialist or match one automatically.

![Comparison of two validation loss curves in Artifacts](docs/images/artifacts.png)

*Screenshots use simulated training data.*

[User guide](docs/guide.md) · [Bridge protocol](docs/protocol.md) · [Skills](skills) · [MIT + No Capture License (MITNC-1.1)](LICENSE)

Pioneer is source-available under [MITNC-1.1](https://github.com/the-shop/mitnc). Previously released versions retain their original licenses. Third-party components retain their own licenses, including [markdown-it](web/vendor/markdown-it.LICENSE).

## Development

```sh
npm ci --ignore-scripts
npm run check
```

With a local Pi installation, use `PIONEER_SMOKE=1 npm run check` for offline integration tests. Run `npm run build` after UI changes and include `dist/web.js` in the commit. Update an installed copy with `pi update --extension git:github.com/Hlebersv/pioneer`.
