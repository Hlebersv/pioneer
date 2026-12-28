'use strict';

const {clean} = require('../shared/tool-display');
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value : '';
const label = value => clean(value).replace(/\s+/g,' ').trim().slice(0,200);

function contentText(content) {
  if (typeof content === 'string') return content;
  return list(content).filter(b=>b?.type === 'text').map(b=>text(b.text)).join('\n');
}

function taskInfo(task) {
  if (!task || !text(task.id) || !text(task.status)) return;
  return {
    id:task.id,title:label(task.name) || task.id,status:label(task.status),
    startTime:Number(task.startTime)||0,endTime:Number(task.endTime)||0,
    pid:Number.isSafeInteger(task.pid) ? task.pid : undefined,
    exitCode:Number.isSafeInteger(task.exitCode) ? task.exitCode : undefined,
    agent:task.isAgent === true,error:label(task.error)
  };
}

function turnReport(details) {
  const lines = [];
  for (const file of list(details?.files).slice(0,80)) {
    if (!file) continue;
    lines.push(label(file.displayPath || file.filePath));
    for (const event of list(file.events).slice(0,80)) {
      if (!event) continue;
      const line = Number.isInteger(event.line) ? `L${event.line}` : '';
      lines.push([line,event.severity || event.kind,event.tool,event.ruleId,event.description]
        .map(label).filter(Boolean).join(' · '));
    }
  }
  return lines.join('\n').slice(0,12000);
}

function notice(m) {
  if (!m || m.display === false) return;
  const type = text(m.customType);
  const raw = contentText(m.content).trim();
  if (type === 'background-task-notification' || raw.startsWith('<background-task-notification>')) {
    const field = key => raw.match(new RegExp(`<${key}>([^<]*)</${key}>`))?.[1];
    const job = taskInfo(m.details) || taskInfo({id:field('task-id'),name:field('task-name'),status:field('status')});
    if (job) return {role:'background',job,text:`${job.title} · ${job.status}`};
  }
  if (/^(?:pilens|pi-lens)(?:[:/-]|$)/i.test(type) || /^\[pi-lens automated (check|context)\b/i.test(raw)) {
    const title = type === 'pilens:turn-summary' ? 'Turn summary' : 'Automated check';
    const report = turnReport(m.details);
    return {role:'lens',title,text:[clean(raw),report].filter(Boolean).join('\n\n').slice(0,16000)};
  }
}

function toolReport(name,result) {
  const diagnostic = name === 'lens_diagnostics' || name === 'lens_diagnostic_mark';
  if (!diagnostic && !['write','edit'].includes(name)) return;
  const output = clean(contentText(result?.content));
  if (diagnostic) return output.slice(0,12000);
  // Pi Lens appends these checks to the file tool result, including when
  // its turn-summary feature is disabled. Skip the host's write receipt.
  const start = output.search(/^(?:[✓⚠⏳🔴ℹ]|.*\bpi-lens\b.*(?:diagnostic|check))/imu);
  if (start >= 0) return output.slice(start,start+12000).trim();
}

function activityFeed(messages,snapshots) {
  const tasks = new Map(), reports = [];
  for (const msg of messages) {
    if (msg.role === 'background') tasks.set(msg.job.id,msg.job);
    if (msg.role === 'lens') reports.push({title:msg.title,text:msg.text});
    if (msg.role === 'tool' && msg.lens) reports.push({title:msg.target || msg.text,text:msg.lens});
  }
  for (const job of snapshots) tasks.set(job.id,job);
  const jobs = [...tasks.values()].sort((a,b)=>
    Number(b.status==='running')-Number(a.status==='running') || b.startTime-a.startTime);
  return {jobs,reports:reports.slice(-50).reverse()};
}

module.exports = {taskInfo,notice,toolReport,activityFeed};
