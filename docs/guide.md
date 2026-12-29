# Pioneer user guide

## Start research

Type `/research <question>` in an idle Pi terminal or managed Web chat. With no question, Pioneer asks for one. The current model sees the question and a short list of configured model IDs, not your session history. It drafts a criterion and one to four independent checks. Inspect the complete assignments, specialists and selected providers. Choose **Launch** or cancel. Planning itself uses one model call; no worker starts during planning.

The plan belongs to one session and expires after ten minutes. A confirmed plan cannot be replayed. If delivery is uncertain, check Fleet before submitting another request. When all acknowledged runs report completion, the current session's Director reviews their public summaries using the original planning model. Its recommendations never launch more agents. Keep Pi running: pending plans and Director tracking do not survive a reload. For a manually configured batch, choose **New swarm** instead.

## Follow a swarm

**Fleet** opens first whenever a session is selected at startup, even before any agents start. Thoughts, Runs and Artifacts show the newest entries at the bottom. Open a tab or select an agent to jump to the latest entry. Scroll up to read older entries without following new ones. You can switch back to Chat while a swarm is running without being pulled back on each progress update.

Pioneer uses the browser by default. It requires no Pioneer extension in VS Code. To keep the legacy editor reveal notification, set `PIONEER_REVEAL_EDITOR=1` on the Pi host.

Without a matching window, Pi shows a non-blocking suggestion. Run `/pioneer-graph` locally or `/pioneer-graph web` over SSH to open that session. Use `/pioneer` for the full workspace. No additional shell or listener on a network port is started by the notification.

## Workspace

Use `/pioneer` inside Pi. To start the workspace without the plugin, run `npm ci --ignore-scripts` once in a checkout, then `npm start` (or `npm start -- --port 8320`). Use the same user, Pi agent directory and `TMPDIR` as the sessions you want to inspect. Install the plugin to connect to an existing terminal. Do not load it both as a package and a legacy symlink.

- **Sessions** fit on one line. Hover for the working folder, source and time. Expand the arrow to inspect tasks. **Waiting** filters sessions that need a reply.
- **Connect** asks for approval in the original terminal. The terminal stays the only writer. Disconnect the previous Bridge client before switching.
- **Chat** lets you start, resume or fork a session. Type `/` for supported commands. Terminal-only commands stay in Pi.
- **MCP** next to **Pi Lens** lists the current session’s servers, connection states and tool counts. Click again or press Escape to close the list. `/mcp` opens the same list.
- **Commands:** type `/` in Chat to see the available commands. For a session started by Pioneer (RPC), `!pwd` runs after confirmation and includes output in the model context. `!!pwd` excludes the output. A connected terminal (Bridge) keeps shell execution and terminal-only commands such as `/reload` in Pi. Fleet accepts plain messages to Main, not commands.
- **Pending messages** shows the RPC queue. A terminal connection can show only the inputs it observed.
- **Fleet** opens the agent graph. **Chat** returns to the conversation. **Thoughts** renders public summaries and agent messages as Markdown. If an agent publishes only a final answer, **Activity** shows observed tool calls rather than inferred reasoning. Raw tool output stays in **Runs (Code)** and **Artifacts**. **Stop all** targets the current turn and active async subagent runs, not unrelated background jobs or queued messages.

Keep the key private. Sign out before switching browsers. A tab ticket can survive refresh; reconnecting does not replay prompts or decisions. Ten minutes without browser activity shuts down the server. Stopping the workspace closes its RPC processes, not attached terminals. A workspace started inside Pi also closes when that session shuts down or reloads.

### What still needs the terminal

A session created with **+ Session** runs on the Pi host, not in the browser. Use Chat for `!`, `!!`, `/tree`, `/settings`, `/export` and `/quit`. When attached to an existing terminal, use that terminal for these commands. Both modes support `/session` and `/compact`.

Use Pi itself for host setup (login, logout, trust, packages, reload), scoped model cycling, local model administration, import, sharing, bug reports and the changelog. Start or close `/pioneer` and `/pioneer-graph` there and approve the initial connection. Extensions that require custom TUI widgets, interactive shell programs and terminal shortcuts still need the terminal.

## Read-only monitor

Run `npm run monitor` from the checkout after `npm ci --ignore-scripts` on the Pi host. Only sessions with retained async runs appear. The monitor has no chat, approval or stop controls and does not scan project files. Use the local address printed in the terminal. For a remote machine, forward port 8317:

```sh
ssh -N -L 127.0.0.1:8317:127.0.0.1:8317 my-vm
```

## Single-session graph

Run `/pioneer-graph` for a local graph. For remote access, forward port 8318 as above and confirm one mode in Pi:

- `/pioneer-graph web` lets the viewer inspect agents, answer Ask and review eligible permission requests. It does not expose parent chat or scan project files.
- `/pioneer-graph chat` also grants access to recent parent messages and lets the viewer send prompts to Main. Neither remote mode offers Stop all.

Enter the key at `http://127.0.0.1:8318/`. Use `/pioneer-graph close` to revoke access.

## Approvals

`@juicesharp/rpiv-ask-user-question` supplies interactive questions. Select **Expand** to read the complete questionnaire. **Back** and Escape keep your selections and drafts. Rich option previews are available only in the terminal. The first accepted answer wins. Permission prompts stay in Pi unless the operator explicitly adds `pi-desk` after existing reviewers in the `@gotgenes/pi-permission-system` authorizer chain. The authorizer keeps its original identifier for compatibility. The plugin does not change policy.

**+ Session** and **Connect** use the same permission and Ask cards in Chat and Fleet. Only an attached terminal has **In terminal**. A recognized RPC questionnaire appears as one form. Any unrecognized extension dialog keeps its native RPC controls. A browser reconnect restores pending cards for a running Pioneer-owned process; it never replays a decision.

Chat and Fleet can review file access, including paths outside the working directory. **Expand** shows the full request, including resolved targets when Pi provides them. Invisible formatting is escaped. A warning marks a request that Pi changed from an automatic allow to a manual check because it could not validate a policy.

Choose **Allow once**, **Deny** or **In terminal**. Connecting or opening a card never approves anything. Pioneer has no display or decision countdown. Disconnecting from an attached terminal returns pending reviews to Pi. Pi's own denials and forwarding timeouts still apply. Incomplete requests and requests too large for a Bridge frame are left to Pi, never truncated for approval.

## Fleet and Team

Install `pi-subagents` for run data and agent controls. In Web, use **Fleet** in the top bar to see the graph. To manage agents from **Chat**, type `/fleet` or choose **Subagents → Open Fleet** in Session details. Choose **New swarm** for a parallel review, or **Team** for a queue with a goal, prerequisites and a limit of 1–4 concurrent runs. Roles and models depend on your Pi configuration.

**Standard** preserves the default prompts. **Research** adds the Swarm or Director instructions. **Auto · match task** chooses up to one specialist per agent using English and Russian keywords. It checks the lane focus or assignment first, then the shared brief or goal. If neither has a clear match, the agent receives general research instructions. Select a specialist manually to override Auto, or **General research** to skip it. In **New swarm**, each agent can inherit the swarm selection or override it independently. The launch preview shows the resolved instructions; queued tasks keep their selection. The selector runs locally without a model call.

For explicit use outside Fleet, run a command such as `/skill:pioneer-lit-review` in Pi. These skills are not automatically suggested to the model in ordinary chats. The 13 bundled skills adapt [OpenResearch workflows](https://github.com/alphaXiv/OpenResearch/tree/c4803af42817fa21a7ff9a81b60cf6483c6d8246/shipped-prompts/skills) by alphaXiv (MIT). They require no OpenResearch runtime. Instructions are not a sandbox.

Each launch needs confirmation. After reconnecting, check the board for launches whose replies were lost. Pioneer does not resend them. Pausing the queue does not stop running jobs. If a launch goes unacknowledged, verify its status in Pi before using **Reconcile**. A Director check-in is advisory. Independent reviews use fresh context and a different role or model.

Team stores plans and posts under `~/.pi/pioneer/teams`. Child messages can start with `DESK_POST:`, `DESK_QUESTION:` or `DESK_REPLY[post-id]:`. Recent posts appear in the next launch preview. Relaying a message to a running agent requires confirmation.

## Live output

Chat and Fleet use the same selected-session stream. In the workspace opened by `/pioneer`, public replies from the originating terminal are visible live after sign-in, even before you choose **Connect**. Sending messages and reviewing requests still require a separately approved Bridge connection. For other terminals, connect to see live output. Research streams the plan's criteria and assignments and the Director's response while they are being generated. **Fleet → Main → Thoughts** follows the current reply, public summaries and tool activity. Select a child to focus on its own activity. Only public text events supplied by the runner can be streamed; when a runner omits intermediate text, the dashboard shows its calls and recorded messages instead. The standalone graph and read-only monitor still refresh independently.

## Artifact explorer

Open **Fleet → Artifacts**, or type `/artifacts` in Web Chat. In a Pi terminal, `/artifacts [port]` shows the authenticated Web workspace URL with the explorer selected. It never places the access key in the URL. If the session is already open in that workspace, the tab switches directly.

Select **Main** to see every agent's artifacts, including Main's own commands, diffs and logs. Select one agent to see only its artifacts. Expand an agent and its folders, or search by agent or path. Each file row has one action, **Open in VS Code** or **Open copy in VS Code**, beside its name. Expanding the row only previews the content. Select a file to preview it, including captured edit diffs, plots, images and tables. **Download preview** saves the same bounded content, not the original bytes. The browser never executes artifact markup.

For a connected terminal or a Web-created session:
- **Open workspace** opens the current project folder in VS Code. **Open in VS Code** opens the verified project file. Successful write/edit receipts may also identify source files outside results directories. The project is not recursively indexed.
- For a snapshot, an agent reply or a generated table, choose **Open copy in VS Code**. This creates a private, read-only preview on the Pi host, separate from the project. Use **Save As** to keep it. Copies are removed when the session view is disposed. A partial preview is still partial.
- Choose **This computer** for a local Pi host. For a VM, choose **Remote SSH** and enter the SSH alias configured on your laptop, e.g. `my-vm`. Install Microsoft's Remote - SSH extension, not a Pioneer extension. The Web tunnel does not grant SSH access. The browser remembers the choice for this tab. If external links are blocked, use **Copy path** in the appropriate VS Code window.

The editor does not start automatically. Disconnected history and read-only views have no editor actions. To access project files from a live terminal choose **Connect** and confirm in Pi.

## Runs and artifacts

A workflow step is shown once its status arrives. When its child run appears, the child replaces the summary and supplies the model and logs. A missing model means Pi has not reported it yet.

Expand a call for its input and result. Pioneer uses retained Pi events and session-scoped task records in `.pi/tasks`, not a system-wide process list. It keeps up to 512 calls per journal and previews up to 32 Ki characters per input or output. Long command previews retain the beginning and the end, with an explicit omission marker. Background jobs show the latest 32 KiB of log output. A missing PID is not evidence of success.

In a connected graph, Pioneer watches `artifacts/`, `output/`, `outputs/`, `figures/`, `plots/`, `reports/` and `results/`. A script can write `results/run-42/epoch-07/loss.png` without any integration. The host also checks top-level images, PDFs and tabular files, excluding the home directory itself. Explicit write snapshots and literal save paths are supported separately.

Files must be stable across two scans at least 450 ms apart. Native events trigger a rescan; active graphs also reconcile every five seconds. Scans are bounded to six levels, 80 directories, 2,048 candidates and the newest 128 matched files. Watches expire after 20 seconds without refreshes. Overwritten revisions are not archived.

Attribution uses recorded calls and run times, not OS-level tracing. Ambiguous results appear under **Shared · unassigned**. Files outside recorded windows may not appear. **Keep secrets out of output folders.** The filter excludes private-looking names and reports a count, not the names. Inside output trees, labels such as `config-a/loss.png`, `per_token_f1.csv` and `session_summary.json` are supported. Anyone with board access can see matched files and log previews. Redaction is best effort.

Supported previews include PNG/JPEG, static SVG, CSV, JSON records, Markdown, the first XLSX sheet and the first PDF page (requires Poppler). Plotly previews use numeric data, never exported scripts. Printed pandas and Markdown tables are recognized on a best-effort basis. Most files are limited to 2 MiB; PDF and Plotly HTML to 8 MiB.

### Metrics

Have a child emit a flat JSON record per step in its recorded bash output or final answer:

```text
DESK_METRIC: {"step":1,"loss":0.42,"accuracy":0.91}
DESK_METRIC: {"step":2,"loss":0.36,"accuracy":0.93}
```

Use one trajectory per agent step. Later values at the same step replace earlier ones. The viewer keeps up to 512 points and 16 numeric fields per step. The preview flags partial data, rejected metric lines, omitted fields and conflicting values. Metrics are extracted from retained command events before the display text is shortened.

Compare up to eight datasets with matching metric names and units. Use the Artifacts search to narrow the comparison by filename or agent. A missing measurement breaks the line. The viewer never overlays explicit steps with implicit row numbers. CSV and JSON previews keep up to 512 complete records from the end of the file, preserving zero-based row numbers. Tables interleave compared runs and show up to 250 rows and 32 columns. For very wide data, export a subset of columns. For unsupported SVG features, export PNG.

### Attach a snapshot

To keep a copy in a retained run, use its ID and zero-based agent index on the host:

```sh
npm run cli -- publish RUN_ID 0 train.csv
npm run cli -- publish RUN_ID 0 loss.png
npm run cli -- publish RUN_ID 0 report.pdf 2
```

Use only trusted files. Publishing supports PNG (2 MiB), SVG/CSV/JSON (64 KiB) and PDF pages rendered to PNG by `pdftoppm`. The original PDF is not served.
