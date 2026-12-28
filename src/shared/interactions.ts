// Shared, transport-independent session state. Checked under tsconfig.controls.json.
declare const module: { exports: unknown };
interface Client extends InteractionState {
  closed?: string | boolean;
  queued?: boolean;
  capabilities: Set<string>;
  request<K extends keyof BridgeRequests>(type: K, params: BridgeRequests[K]): Promise<unknown>;
}
interface BridgeRequests {
  subscribe: {stream: boolean; reviews: boolean; webFirst: boolean; queue: boolean};
  review_shown: ReviewId;
  review_unavailable: Record<string, never>;
  review_decide: Decision;
}
interface QueueEvent {
  steering?: readonly string[];
  followUp?: readonly string[];
}

function projectQueue(event: QueueEvent, clean: (text: string) => string): QueueSnapshot {
  const rows: QueueRow[] = [];
  let count = 0;
  for (const [kind, items] of [['steer', event.steering], ['followUp', event.followUp]] as const) {
    if (!Array.isArray(items)) continue;
    for (const text of items) {
      if (typeof text !== 'string') continue;
      count++;
      if (rows.length < 40) rows.push({kind, text: clean(text).slice(0, 2000), clipped: text.length > 2000});
    }
  }
  return {rows, count};
}

function setQueue(client: Client, value?: QueueSnapshot, pending = false) {
  client.queue = value;
  client.queued = Boolean(value?.count || value?.pending || pending);
}

function snapshot(client?: Client): InteractionState {
  return {questions: client?.questions ?? [], permission: client?.permission, queue: client?.queue};
}

function subscribe(client: Client) {
  return client.request('subscribe', {
    stream: true,
    reviews: true,
    webFirst: client.capabilities.has('review-display.v1'),
    queue: client.capabilities.has('queue.v1'),
  });
}

function matches(client: Client, review: ReviewId) {
  const current = client.permission;
  return !client.closed && current && current.nonce === review.nonce && current.requestId === review.requestId;
}

function reviewShown(client: Client, {nonce, requestId}: ReviewId) {
  if (!client.capabilities.has('review-display.v1') || !matches(client, {nonce, requestId})) return;
  return client.request('review_shown', {nonce, requestId});
}

function reviewUnavailable(client: Client) {
  if (!client.closed && client.permission && client.capabilities.has('review-display.v1')) {
    void client.request('review_unavailable', {}).catch(() => {});
  }
}

async function decide(client: Client, {nonce, requestId, verdict}: Decision) {
  if (!matches(client, {nonce, requestId}) || !['allow','deny','defer'].includes(verdict)) {
    throw new Error('Review changed. Check Pi.');
  }
  return client.request('review_decide', {nonce, requestId, verdict});
}

module.exports = {projectQueue, setQueue, snapshot, subscribe, reviewShown, reviewUnavailable, decide};
