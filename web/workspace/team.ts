'use strict';

interface ResearchTopic {
  id: string;
  label: string;
}
function createProfile() {
  const row = document.createElement('div');
  row.className = 'team-row research-profile';
  const mode = document.createElement('select'),
    topic = document.createElement('select');
  const help = document.createElement('small');
  function option(label: string, value: string) {
    const o = document.createElement('option');
    o.textContent = label;
    o.value = value;
    return o;
  }
  mode.setAttribute('aria-label', 'Swarm mode');
  topic.setAttribute('aria-label', 'Research skill');
  mode.append(option('Standard', 'standard'), option('Research', 'research'));
  function update() {
    topic.hidden = mode.value !== 'research';
    row.classList.toggle('research-enabled', !topic.hidden);
    help.textContent = topic.hidden ? '' : 'Review selected skills before launch.';
  }
  mode.onchange = update;
  row.append(mode, topic, help);
  function setTopics(topics: ResearchTopic[]) {
    const previous = topic.value;
    topic.replaceChildren(
      option('Auto · match task', 'auto'),
      option('General research', 'general'),
      ...topics.map(t => option(t.label, t.id))
    );
    const match = [...topic.options].find(item => item.value === previous);
    if (match) match.selected = true;
    update();
  }
  function reset(topics: ResearchTopic[] = []) {
    mode.selectedIndex = 0;
    topic.replaceChildren();
    setTopics(topics);
  }
  reset();
  return {
    row,
    reset,
    setTopics,
    agentTopic() {
      const field = topic.cloneNode(true) as HTMLSelectElement;
      field.hidden = false;
      field.className = 'agent-topic';
      field.setAttribute('aria-label', 'Agent research skill');
      field.prepend(option('Use swarm selection', ''));
      field.selectedIndex = 0;
      return field;
    },
    value: () => (mode.value === 'research' ? { mode: 'research', topic: topic.value || 'auto' } : {}),
  };
}

interface TeamJob {
  mode?: string;
  topic?: string;
  id: string;
  title: string;
  kind: string;
  needs: string[];
  status: string;
  model: string;
  role: string;
  run?: string;
}
interface TeamPost {
  id: string;
  parent?: string;
  author: string;
  at: number;
  text: string;
  kind: string;
  run?: string;
  artifacts?: string[];
}
interface TeamSnapshot {
  goal: string;
  paused: boolean;
  limit: number;
  available: number;
  revision: number;
  jobs: TeamJob[];
  posts: TeamPost[];
  advice: string[];
  unreviewed: string[];
  questions: number;
}
interface TeamReply {
  id: string;
  request: number;
  error?: string;
  result?: {
    team: TeamSnapshot;
    researchTopics?: ResearchTopic[];
    roles?: string[];
    models?: string[];
    notice?: string;
  };
}
function createTeam(send: (type: string, extra: Record<string, unknown>) => void) {
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  }
  function button(label: string, click: () => void) {
    const b = el('button', label);
    b.type = 'button';
    b.className = 'secondary';
    b.onclick = click;
    return b;
  }
  function option(label: string, value: string) {
    const o = el('option', label);
    o.value = value;
    return o;
  }
  function field(label: string, element: HTMLElement) {
    const row = el('label', label);
    element.setAttribute('aria-label', label);
    row.append(element);
    return row;
  }
  function fill(select: HTMLSelectElement, items: HTMLOptionElement[]) {
    const values = new Set([...select.options].filter(item => item.selected).map(item => item.value));
    const stamp = JSON.stringify(items.map(item => [item.textContent, item.value]));
    if (stamp === select.dataset.stamp) return;
    select.dataset.stamp = stamp;
    select.replaceChildren(...items);
    for (const item of items) if (values.has(item.value)) item.selected = true;
  }
  const panel = el('section');
  panel.className = 'team-panel';
  panel.hidden = true;
  const summary = el('div'),
    advice = el('div'),
    queue = el('div'),
    threads = el('div'),
    notice = el('div');
  notice.setAttribute('role', 'status');
  notice.className = 'team-notice';
  const goal = el('textarea');
  goal.rows = 2;
  goal.maxLength = 1500;
  const limit = el('select');
  for (const n of [1, 2, 3, 4]) limit.append(option(String(n), String(n)));
  const title = el('textarea');
  title.rows = 2;
  title.maxLength = 1000;
  const model = el('select'),
    role = el('select'),
    needs = el('select'),
    target = el('select');
  needs.multiple = true;
  needs.size = 3;
  const text = el('textarea');
  text.rows = 2;
  text.maxLength = 3000;
  const replying = el('div');
  let current: SessionCard,
    agents: AgentCard[] = [],
    team: TeamSnapshot,
    serial = 0,
    pending = 0,
    operation = '',
    parent = '',
    last = '',
    dirty = false,
    visible = false;
  let roles: string[] = [],
    models: string[] = [];
  const toggle = button('Team', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) request(models.length ? 'state' : 'catalog');
  });
  toggle.classList.add('team-toggle');
  toggle.setAttribute('aria-expanded', 'false');
  const save = button('Save goal', () =>
    request('settings', { goal: goal.value, limit: Number(limit.value) })
  );
  const pause = button('Pause queue', () => request('pause', { paused: !team.paused }));
  const director = button('Queue Director', () => enqueue('director'));
  const add = button('Queue task', () => enqueue('task'));
  const post = button('Post', () => request('post', { text: text.value, parent: parent || undefined }));
  const cancel = button('Cancel reply', () => replyTo());
  const form = el('div');
  form.className = 'team-form';
  const settings = el('div');
  settings.className = 'team-row';
  settings.append(
    field('Parallel runs', limit),
    save,
    pause,
    button('Refresh', () => request('catalog'))
  );
  const profile = createProfile();
  const assignment = el('div');
  assignment.className = 'team-row';
  assignment.append(field('Role', role), field('Model', model));
  const actions = el('div');
  actions.className = 'team-row';
  actions.append(add, director);
  form.append(
    field('Team goal', goal),
    settings,
    summary,
    el('h3', 'Director'),
    advice,
    profile.row,
    assignment,
    field('Assignment', title),
    field('Depends on · optional', needs),
    actions,
    el('small', 'Queueing never starts an agent. Review each launch separately.')
  );
  const compose = el('div');
  compose.className = 'team-row';
  compose.append(post, cancel);
  const queueTitle = el('h3', 'Queue');
  queueTitle.className = 'team-queue-title';
  panel.append(
    notice,
    form,
    queueTitle,
    queue,
    el('h3', 'Shared board'),
    replying,
    field('Message', text),
    compose,
    field('Relay a post to', target),
    threads
  );
  goal.oninput = limit.onchange = () => {
    dirty = true;
  };
  function replyTo(item?: TeamPost) {
    parent = item?.id || '';
    cancel.hidden = !parent;
    replying.textContent = item ? `Reply to ${item.author}: ${item.text.slice(0, 100)}` : '';
    post.textContent = item ? 'Post reply' : 'Post';
    if (item) text.focus();
  }
  replyTo();
  function request(action: string, params: Record<string, unknown> = {}) {
    if (!current?.managed || pending || panel.hidden) return;
    pending = ++serial;
    operation = action;
    if (action !== 'state')
      notice.textContent = ['launch', 'relay'].includes(action)
        ? 'Waiting for your confirmation…'
        : 'Updating…';
    panel.setAttribute('aria-busy', 'true');
    send('team', { request: pending, action, ...params });
  }
  function enqueue(kind: string, source?: TeamJob) {
    if (!role.value || !model.value) {
      notice.textContent = 'Refresh the model catalog first.';
      return;
    }
    const deps = kind === 'task' ? [...needs.options].filter(o => o.selected).map(o => o.value) : [];
    request('queue', {
      ...profile.value(),
      kind,
      title: title.value,
      role: role.value,
      model: model.value,
      needs: source ? [source.id] : deps,
    });
  }
  function taskRow(job: TeamJob) {
    const card = el('article');
    card.className = 'team-card';
    card.append(el('strong', job.title), el('small', `${job.status} · ${job.role} · ${job.model}`));
    if (job.mode === 'research')
      card.append(
        el(
          'small',
          ['Research', job.kind === 'director' ? 'Director' : 'Swarm', job.topic].filter(Boolean).join(' · ')
        )
      );
    if (job.run) card.append(el('small', `Run ${job.run}`));
    if (job.needs.length)
      card.append(
        el('small', `Depends on: ${job.needs.map(id => team.jobs.find(j => j.id === id)?.title).join(', ')}`)
      );
    const bar = el('div');
    bar.className = 'team-row';
    if (job.status === 'unconfirmed' || job.status === 'unknown' || job.status === 'submitted') {
      bar.append(button('Reconcile', () => request('reconcile', { job: job.id })));
    }
    if (job.status === 'ready') {
      const launch = button('Review launch', () => request('launch', { job: job.id }));
      launch.disabled = team.available === 0;
      bar.append(launch);
    }
    if (team.unreviewed.includes(job.id)) {
      const review = button('Queue independent review', () => enqueue('review', job));
      review.title = 'Uses the role and model selected above. Choose a different role or model.';
      bar.append(review);
    }
    if (
      !job.run &&
      ['ready', 'blocked', 'paused'].includes(job.status) &&
      !team.jobs.some(j => j.needs.includes(job.id))
    ) {
      bar.append(button('Remove', () => request('remove', { job: job.id })));
    }
    if (bar.childElementCount) card.append(bar);
    return card;
  }
  function renderPosts() {
    const byId = new Set(team.posts.map(p => p.id));
    const children = new Map<string, TeamPost[]>();
    for (const entry of team.posts) {
      const root = byId.has(entry.parent) ? entry.parent : '';
      if (!children.has(root)) children.set(root, []);
      children.get(root).push(entry);
    }
    const visited = new Set<string>();
    function thread(item: TeamPost, depth = 0) {
      const card = el('article');
      card.className = depth ? 'team-card team-reply' : 'team-card';
      visited.add(item.id);
      card.append(
        el('strong', item.author),
        el('small', `${item.kind} · ${new Date(item.at).toLocaleString()}`),
        el('p', item.text)
      );
      if (item.artifacts?.length) card.append(el('small', `Artifacts: ${item.artifacts.join(', ')}`));
      const buttons = el('div');
      buttons.className = 'team-row';
      buttons.append(button('Reply', () => replyTo(item)));
      if (target.options.length)
        buttons.append(
          button('Review relay', () => request('relay', { post: item.id, runKey: target.value }))
        );
      card.append(buttons);
      for (const row of children.get(item.id) || [])
        if (!visited.has(row.id)) card.append(thread(row, depth + 1));
      return card;
    }
    threads.replaceChildren(...(children.get('') || []).reverse().map(p => thread(p)));
    if (!team.posts.length)
      threads.append(
        el('small', 'No posts yet. Confirmed launches, results and questions will appear here.')
      );
  }
  function draw() {
    if (!team) return;
    const signature = JSON.stringify([team, agents.map(a => [a.key, a.status]), roles, models]);
    if (signature === last) return;
    last = signature;
    if (!dirty) {
      goal.value = team.goal;
      limit.value = String(team.limit);
    }
    pause.textContent = team.paused ? 'Resume queue' : 'Pause queue';
    summary.textContent = `${team.available} of ${team.limit} slots free · ${team.questions} open questions`;
    advice.replaceChildren(...team.advice.map(note => el('p', note)));
    fill(
      role,
      roles.map(name => option(name, name))
    );
    fill(
      model,
      models.map(name => option(name, name))
    );
    fill(
      needs,
      team.jobs.map(j => option(`${j.title} · ${j.status}`, j.id))
    );
    fill(
      target,
      agents
        .filter(a => a.active && a.key.startsWith('async:'))
        .map(a => option(`${a.title} · ${a.model || a.id}`, a.key))
    );
    target.disabled = !target.options.length;
    queue.replaceChildren(...team.jobs.map(taskRow));
    if (!team.jobs.length) queue.append(el('small', 'No queued tasks.'));
    renderPosts();
  }
  function reply(data: TeamReply) {
    if (data.id !== current?.id || !pending || data.request !== pending) return;
    pending = 0;
    panel.setAttribute('aria-busy', 'false');
    if (data.error || !data.result) {
      notice.textContent = data.error || 'Team unavailable.';
      return;
    }
    if (operation === 'settings') {
      dirty = false;
      last = '';
    }
    if (operation === 'post') {
      text.value = '';
      replyTo();
    }
    if (operation === 'queue') {
      title.value = '';
      needs.selectedIndex = -1;
    }
    if (operation !== 'state') notice.textContent = data.result.notice || '';
    team = data.result.team;
    if (data.result.models) {
      profile.setTopics(data.result.researchTopics || []);
      roles = data.result.roles;
      models = data.result.models;
    }
    draw();
  }
  if (typeof setInterval === 'function')
    setInterval(() => {
      if (visible && !document.hidden && !panel.hidden && !pending) request('state');
    }, 2500);
  return {
    panel,
    toggle,
    reply,
    reconnect() {
      const uncertain = pending && !['catalog', 'state'].includes(operation);
      pending = 0;
      panel.setAttribute('aria-busy', 'false');
      if (uncertain) notice.textContent = 'Connection restored. Check the board and Pi before retrying. Nothing was resent.';
      if (visible && !panel.hidden) request(models.length ? 'state' : 'catalog');
    },
    visible(value: boolean) {
      visible = value;
      if (value && !panel.hidden) request('state');
    },
    update(session: SessionCard, runs: AgentCard[]) {
      if (current?.id !== session?.id || !session?.managed) {
        panel.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        pending = 0;
        panel.setAttribute('aria-busy', 'false');
        last = '';
        team = undefined;
        profile.reset();
        models = [];
        roles = [];
        dirty = false;
        goal.value = title.value = text.value = notice.textContent = '';
        replyTo();
        for (const node of [needs, role, model, target, advice, queue, threads, summary]) {
          node.replaceChildren();
          delete node.dataset.stamp;
        }
      }
      current = session;
      agents = runs;
      toggle.disabled = !session?.managed;
      if (!panel.hidden) draw();
    },
  };
}
Object.assign(window, { piTeam: createTeam, piProfile: createProfile });
