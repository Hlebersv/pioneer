'use strict';

// Optional public pi-permission-system chain link. Registration alone never
// enables the link. The operator must explicitly list it AFTER the reviewer.
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const { MAX_FRAME } = require('./protocol');
const MAX_WAITING = 64;

function installedService(id) {
  const base = process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent');
  const npm = createRequire(path.join(base, 'npm', 'package.json'));
  const entry = npm.resolve('@gotgenes/pi-permission-system');
  // The installed public API is TS. Use Pi's extension package loader, never
  // a module from the session's project or private permission registries.
  const load = npm('jiti').createJiti(entry);
  return load(entry).getPermissionsService(id);
}

// Expose invisible formatting literally. JSON already escapes ESC, line
// breaks inside strings and other C0 controls. Never execute or render HTML.
function visible(text: string) {
  return text.replace(/[\u007f-\u009f\u2028\u2029\p{Cf}]/gu, char =>
    char.split('').map(unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0')).join('')
  );
}

function reviewCard(details) {
  const { requestId, payload, forwarding, ruleFloor } = details;
  const request = payload?.request;
  if (typeof requestId !== 'string' || !requestId || typeof request?.surface !== 'string' ||
      !request.surface || typeof request.value !== 'string' || !request.value) return;

  // A floor changes an inherited allow to an ask, not to a deny. Preserve
  // the reason, deciding path, resolved targets and forwarding provenance.
  const body = visible(JSON.stringify(
    { ruleFloor, request, command: details.command, forwarding, evidence: payload.evidence },
    null, 2
  ));
  const label = (value: string) => visible(JSON.stringify(value).slice(1, -1));
  const card = {
    requestId,
    nonce: randomUUID(),
    surface: label(request.surface),
    tool: label(request.invokedToolName || request.toolName || request.surface),
    agent: label(forwarding?.requesterAgentName || details.agentName || 'Main'),
    agentId: forwarding?.requesterSessionId,
    ruleFloor,
    body,
    waiting: 0,
  };
  // Do not truncate a request or disconnect Bridge by writing a partial
  // frame. Reserve room for the largest possible queue count.
  const frame = JSON.stringify({ type: 'review', review: { ...card, waiting: MAX_WAITING } });
  if (Buffer.byteLength(frame) <= MAX_FRAME) return card;
}

function permissionLink(pi, resolve = installedService, mode: 'tui' | 'rpc' = 'tui') {
  type Verdict = 'allow' | 'deny' | 'defer';
  type Card = ReturnType<typeof reviewCard>;
  type Job = { card: Card; resolve: (verdict: Verdict) => void };
  type Active = Job & {
    displayed?: unknown;
    controller: AbortController;
  };
  let ctx: {
      sessionManager: { getSessionId(): string };
      ui: {
        select: (
          title: string,
          choices: string[],
          options: { signal: AbortSignal; blockedKind: string }
        ) => Promise<string>;
      };
    },
    id: string,
    dispose: () => void,
    pending: Active;
  const waiting = new Map<string, Job>();
  const viewers = new Map(),
    subscribers = new Map(),
    webClients = new Set();
  function publish() {
    if (pending) pending.card.waiting = waiting.size;
    for (const notify of subscribers.values()) {
      try {
        notify(pending?.card);
      } catch {
        /* a disconnected viewer cannot decide */
      }
    }
  }
  function live() {
    return !!ctx && ctx.sessionManager.getSessionId() === id;
  }
  function clear() {
    drain();
    viewers.clear();
    subscribers.clear();
    webClients.clear();
    dispose?.();
    dispose = undefined;
    ctx = undefined;
    id = undefined;
  }
  function drain() {
    for (const item of waiting.values()) item.resolve('defer');
    waiting.clear();
    if (pending) finish(pending, 'defer');
  }
  function finish(item: Active, verdict: Verdict) {
    if (item !== pending) return;
    pending = undefined;
    item.controller.abort();
    item.resolve(verdict);
    if (waiting.size && live() && webClients.size) {
      const next = waiting.values().next().value;
      waiting.delete(next.card.requestId);
      present(next);
    } else {
      if (waiting.size) drain();
      publish();
    }
  }
  function present(job: Job) {
    // The session owns this request. A hidden tab or a slow reader must
    // not lose the ability to decide it. Disconnect and shutdown still defer.
    const controller = new AbortController();
    const item: Active = { ...job, controller };
    pending = item;
    publish();
    if (webClients.size) return;
    Promise.resolve()
      .then(() =>
        ctx.ui.select('Permission review in Pioneer', ['Review in terminal'], {
          signal: controller.signal,
          blockedKind: 'permission',
        })
      )
      .then(
        () => finish(item, 'defer'),
        () => finish(item, 'defer')
      );
  }
  async function authorize(details, _query, log) {
    if (!live() || (!subscribers.size && ![...viewers.values()].some(t => Date.now() - t < 3500)))
      return { kind: 'defer' };
    const card = reviewCard(details);
    if (!card || !ctx.ui?.select || pending?.card.requestId === card.requestId || waiting.has(card.requestId))
      return { kind: 'defer' };
    if (pending && (!webClients.size || waiting.size >= MAX_WAITING)) return { kind: 'defer' };
    const kind = await new Promise<Verdict>(resolveVerdict => {
      const job = { card, resolve: resolveVerdict };
      if (!pending) return present(job);
      waiting.set(card.requestId, job);
      publish();
    });
    log?.review('pi_desk_review', { requestId: card.requestId, kind });
    return { kind };
  }
  function register() {
    if (!live() || dispose) return;
    try {
      dispose = resolve(id)?.registerAuthorizer('pi-desk', authorize);
    } catch {
      /* Optional dependency absent: Pi runs its own permission UI. */
    }
  }
  pi.on('session_start', (_, context) => {
    clear();
    if (context.mode !== mode) return;
    ctx = context;
    id = ctx.sessionManager.getSessionId();
    register();
  });
  pi.events.on('permissions:ready', e => {
    if (id && e?.sessionId === id && e.adjudicatesLocally !== false) register();
  });
  pi.events.on('permissions:decision', e => {
    if (!e?.requestId) return;
    if (pending?.card.requestId === e.requestId) return finish(pending, 'defer');
    const job = waiting.get(e.requestId);
    if (job) {
      waiting.delete(e.requestId);
      job.resolve('defer');
      publish();
    }
  });
  pi.on('session_shutdown', clear);
  return {
    subscribe(viewer, notify, webFirst = false) {
      if (webFirst) webClients.add(viewer);
      subscribers.set(viewer, notify);
      notify(pending?.card);
    },
    pending: () => Boolean(pending),
    shown(viewer, message) {
      if (
        !pending ||
        !live() ||
        !webClients.has(viewer) ||
        message.requestId !== pending.card.requestId ||
        message.nonce !== pending.card.nonce
      )
        return false;
      pending.displayed = viewer;
      return true;
    },
    unavailable(viewer) {
      if (webClients.has(viewer) && pending && (!pending.displayed || pending.displayed === viewer)) drain();
    },
    view(viewer) {
      if (!live() || !dispose) return;
      viewers.set(viewer, Date.now());
      return pending?.card;
    },
    leave(viewer) {
      viewers.delete(viewer);
      subscribers.delete(viewer);
      const wasWeb = webClients.delete(viewer);
      if (
        (wasWeb && (!webClients.size || pending?.displayed === viewer)) ||
        (!subscribers.size && !viewers.size)
      )
        drain();
    },
    answer(viewer, message) {
      const card = pending?.card;
      if (
        !live() ||
        !card ||
        (!viewers.has(viewer) && !subscribers.has(viewer)) ||
        message.requestId !== card.requestId ||
        message.nonce !== card.nonce ||
        !['allow', 'deny', 'defer'].includes(message.verdict)
      ) {
        throw new Error('Review closed or already handled. Check terminal Pi.');
      }
      finish(pending, message.verdict);
      return { notice: 'Decision submitted. Pi policy still applies.' };
    },
  };
}
export = { permissionLink, installedService, reviewCard };
