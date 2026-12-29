# Pioneer · Bridge protocol 1

The interactive workspace is a separate, opt-in mode. It binds to 127.0.0.1:8319 by default. POST /login exchanges the key for a short-lived bearer ticket. POST /events opens an authenticated newline-delimited JSON response with a fresh channel ID, full state, text deltas, prompts and heartbeats. POST /workspace accepts chat, board or dialog requests with that channel ID. The board receives no ticket; its same-origin parent binds requests to the selected session. Switching sessions discards the old frame. A reconnect invalidates the previous channel. Never replay mutations automatically. POST /logout revokes the ticket. All POSTs require the exact origin and application/json. The browser server does not expose generic RPC or serve workspace paths as static files.

## Shared session stream

An embedded Fleet view requests an initial `state` with `watch: true`. The workspace returns a `boardRevision` and sends subsequent `boardPatch` frames on the existing authenticated event channel. Each patch carries the selected session ID, base revision, revision and changed fields. A revision gap or `boardReset` requires a fresh snapshot; do not replay actions. The chat reducer validates text offsets once, then forwards a bounded display projection rather than full chat history to Fleet. Standalone clients can still request snapshots without subscribing.

## Editor links

Only a connected, interactive graph can request an editor target. The `editor` action takes a session ID and a kind (`workspace`, `file` or `copy`). File and copy requests include an owner key, artifact key and revision. The host resolves them against the current graph; it never opens a browser-supplied path. Copies contain only a bounded preview and live in a private temporary directory. The SSH alias stays in the browser. Following a VS Code URI is a separate user action, never a command executed on the server.

## Fleet reveal

With `PIONEER_REVEAL_EDITOR=1`, an active legacy VS Code workspace can register a local notification socket under the same private directory as Bridge. The socket name identifies a workspace root by a digest. A launch notification carries only the existing session fingerprint and owner PID. The editor checks the live owner and workspace trust before revealing Fleet. This one-way action cannot answer prompts, run commands, acquire session ownership or read session data. The existing authorization prompt still gates the dashboard.

## Pioneer-owned RPC

A Pioneer-owned Pi uses its private fd 3 for session-scoped review cards and one-time decisions. Registration does not enable the permission policy. The same renderer handles terminal and RPC prompts. RPC Ask maps the active tool's structured questions to matching select/input requests; unmatched dialogs stay native. No prompt text is sent to the model as a substitute for a decision.

## Research

Chat uses the same session-scoped Fleet transport as existing agent controls. `research-plan` takes a brief, validates the proposed roles, topics and models and returns a preview plus an opaque token. `research-cancel` discards it. After user confirmation, `research-launch` consumes the token before dispatch. No caller-supplied task is accepted at that step. The Director uses completion events only for acknowledged run IDs and never calls tools.

## Terminal bridge

A process exposes a session-scoped Unix socket in the user's private (0700) ~/.pi/vsc directory. Use the exported owners and ownerFor helpers to match the exact session ID + absolute JSONL path. Verify the UID and live PID before connecting. One control client per session. The user approves each connection on the terminal. This socket is not exposed over the network. The optional local browser and SSH monitor use a separate loopback HTTP service with a fresh per-launch bearer token. No cookie, URL query or unauthenticated API access.

UTF-8 lines terminated by LF. Send the unchanged v1 handshake: "bridge <identity>" (identity is exported by the package entry point). A refusal is text followed by EOF. Verify the connected frame's version, PID, sessionId and file. Additive fields are optional; ignore unknown event types. On a gap or disconnect request a fresh snapshot or reconnect; never automatically replay a mutation. The editor reads committed messages from Pi history, not a second copy on the wire.

- Requests contain {id: UUID,sessionId,type,...}; response {type:"response",id,success,data?,error?}. Frames are bounded; keep requests under 500 KB. Read-only operations include get_state, get_commands, get_available_models, get_available_thinking_levels, get_fork_messages and get_last_assistant_text.
- prompt with message hands a message to Pi; during a running turn it steers. Dispatch is not proof of completion. abort requests cancellation. set_model, set_thinking_level, set_session_name act on the idle TUI. No direct bash or general UI-response method.
- snapshot is authoritative for leaf, current activity, partial text, tool previews, busy and waiting state. usage, reviewer and mcp are optional. fleet {method,params} returns {requestId,data?,error?} via pi-subagents. Commands affecting agents should have explicit user action and confirmation.
- get_session_stats returns active branch counts and context usage, not message content. compact accepts optional customInstructions while idle, with no pending interaction or queued messages.
- review-push.v1: subscribe with reviews:true for session-scoped, one-time permission cards when explicitly enabled in Pi policy. Each card carries the complete request and evidence as escaped JSON. Optional surface and ruleFloor fields label the check. review_shown is only a display receipt; the card does not time out in Pioneer. Disconnect, review_unavailable or session shutdown defers pending decisions to Pi. review_decide must match the current requestId and nonce. A response is not a guarantee of tool execution.
- stream.v1: request subscribe with stream:true. A full snapshot precedes text {offset,delta} updates (offset in JS UTF-16 code units). Legacy clients keep receiving full snapshots.
- fleet-changed.v1: coalesced invalidation after Pi subagent lifecycle events; reread status for the current session only. Not an increment or terminal verdict.
- questions.v1: connected.questions and questions.items are complete lists of open rpiv questionnaires. Submit answer with the displayed toolCallId, nonce, and answers:[{questionIndex,optionIndexes?,text?}] with zero-based indexes. The first accepted answer wins. Only an explicit positive rpiv verdict reports success. No implicit consent, automatic retry or generic permission control. Rich option previews remain in Pi.
