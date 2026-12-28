import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Only bundled resources can be selected. Match the user's assignment,
// never tool output, shared-board messages or a model-generated report.
const topics = [
  ['experiment-runs', 'Experiment runs', /^(experiments?|metrics?|telemetry|checkpoints?|loss|mlflow|эксперимент\p{L}*|метрик\p{L}*|чекпоинт\p{L}*)$/u],
  ['compute', 'Compute', /^(compute|gpus?|cuda|oom|vram|slurm|h100|a100|вычислен\p{L}*|видеопамят\p{L}*)$/u],
  ['lit-review', 'Literature review', /^(literature|citations?|references|arxiv|bibliography|papers|литератур\p{L}*|цитирован\p{L}*|источник\p{L}*)$/u],
  ['reports', 'Reports', /^(reports?|reporting|отч[её]т\p{L}*)$/u],
  ['figures', 'Figures', /^(plots?|plotting|charts?|figures?|matplotlib|seaborn|plotly|график\p{L}*|диаграмм\p{L}*|визуализаци\p{L}*)$/u],
  ['paper', 'Paper', /^(latex|manuscript|preprint|paper|рукопис\p{L}*|стать[яюеи]|препринт\p{L}*)$/u],
  ['git', 'Git', /^(git|worktrees?|commits?|branches|branch|коммит\p{L}*|ветк\p{L}*)$/u],
  ['python-env', 'Python environment', /^(pip|venv|virtualenv|conda|poetry|pyproject|lockfile|зависимост\p{L}*|окружени\p{L}*)$/u],
  ['project-admin', 'Project administration', /^(permissions?|ownership|sharing|visibility|доступ\p{L}*|владелец|владельц\p{L}*)$/u],
  ['customize', 'Customization', /^(customi[sz]\p{L}*|providers?|routing|skills?|провайдер\p{L}*|скилл?\p{L}*)$/u],
  ['feedback', 'Feedback', /^(feedback|bugreport|repro|workaround|фидб[еэ]к\p{L}*|багрепорт\p{L}*)$/u],
] as const;
export const researchTopics = topics.map(([id, label]) => ({ id, label }));

export interface Profile {
  mode?: 'standard' | 'research';
  topic?: string;
}

function inferTopic(text: string): string | undefined {
  const words = new Set(text.toLowerCase().match(/[\p{L}\d]+/gu));
  let best = 0;
  let match: string | undefined;
  for (const [id, , pattern] of topics) {
    let score = 0;
    for (const word of words) if (pattern.test(word)) score++;
    if (score > best) {
      best = score;
      match = id;
    } else if (score === best) {
      match = undefined;
    }
  }
  return match;
}

// Resolve once per lane or queue entry. A saved job must not change its
// specialist if the team goal is edited before launch.
export function profile({mode = 'standard', topic}: Profile, focus = '', brief = ''): Profile {
  if (mode === 'standard') return {};
  if (mode !== 'research') throw new Error('Choose a valid research profile.');
  if (topic === 'auto' || topic === undefined) topic = inferTopic(focus) ?? inferTopic(brief);
  if (topic === 'general') topic = undefined;
  if (topic !== undefined && !topics.some(([id]) => id === topic)) throw new Error('Choose a valid research profile.');
  return { mode, topic };
}

function skill(id: string) {
  const file = resolve(__dirname, '../../skills', `pioneer-${id}`, 'SKILL.md');
  const body = readFileSync(file, 'utf8')
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    .trim();
  if (!body.startsWith('# ') || body.length > 4000) throw new Error('Invalid bundled research skill.');
  return body;
}

export function instructions(input: Profile, kind = 'task') {
  const { mode, topic } = profile(input);
  if (!mode) return '';
  const review =
    kind === 'review'
      ? 'Try to falsify the original result independently. Separate reproduced evidence from reported claims.'
      : '';
  return [
    `Pioneer · Research · ${topic ? `pioneer-${topic}` : 'General research'}`,
    skill(kind === 'director' ? 'swarm-director' : 'swarm'),
    'For longer tasks, post a brief public progress update at a meaningful milestone or blocker. State what you checked and what remains, without private reasoning or raw tool logs.',
    review,
    topic && skill(topic),
  ]
    .filter(Boolean)
    .join('\n\n');
}
