'use strict';

const {stat} = require('node:fs/promises');
const {isAbsolute,resolve,basename} = require('node:path');
const {homedir} = require('node:os');
const {fileURLToPath} = require('node:url');

// Match Pi's local pi-session-links rules, without importing a global extension.
function extractLinks(text) {
  const links = [];
  const pattern = /(?:(?<label>!?\[[^\]\n]*\])\(\s*)?(?<angle><)?(?<url>https?:\/\/[^\s<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069"`]+)/giu;
  for (const match of text.matchAll(pattern)) {
    const { label, angle, url: candidate } = match.groups ?? {};
    if (!candidate || label?.startsWith("!")) continue;
    let url = candidate;
    if (!angle) {
      let parens = 0;
      let brackets = 0;
      let ended = false;
      for (let i = 0; i < url.length; i++) {
        switch (url[i]) {
          case "(": parens++; break;
          case ")": ended = --parens < 0; break;
          case "[": brackets++; break;
          case "]": ended = --brackets < 0; break;
          default: break;
        }
        if (ended) {
          url = url.slice(0, i);
          break;
        }
      }
      if (!label) url = url.replace(/[.,!?;:'…。，！？；}]+$/u, "");
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      const title = label && label.slice(1,-1).trim();
      links.push(title && title !== url ? { url, label: title } : { url });
    } catch { /* Not a valid URL. */ }
  }
  return links;
}

function localPath(value,cwd) {
  if (!isAbsolute(cwd || "") || typeof value !== "string" || !value || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)) return;
  if (value.startsWith("file://")) {
    try { value = fileURLToPath(value); } catch { return; }
  }
  // Reject other URI schemes and host:path references.
  if (/^[\w.@-]+:/u.test(value) || value.startsWith("//")) return;
  return value.startsWith("~/") ? resolve(homedir(), value.slice(2)) : resolve(cwd, value);
}

function mentionedPaths(text) {
  const paths = [];
  // Code spans and Markdown destinations can carry relative paths. Plain text
  // must be unambiguously path-shaped to avoid treating regular prose as files.
  for (const match of text.matchAll(/`([^`\r\n]+)`|\]\(\s*(?:<([^>\r\n]+)>|([^\s)]+))|(?:^|[\s(])((?:file:\/\/|~\/|\.\.?\/|\/(?!\/))[^\s<>`"')\]]+)/gm)) {
    const path = match[1] ?? match[2] ?? match[3] ?? match[4]?.replace(/[.,;:!?]+$/u, "");
    if (path && (/[/]/u.test(path) || /\.[\w-]+$/u.test(path))) paths.push(path);
  }
  return paths;
}


function safeUrl(raw) {
  try {
    const url = new URL(raw);
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password) return;
    return url.href;
  } catch { return; }
}

function collect(messages,cwd) {
  const links = new Map(), files = new Map();
  function add(raw) {
    const file = localPath(raw,cwd);
    if (!file || file.length > 4096) return;
    files.delete(file);
    files.set(file,{label:basename(file),file,raw});
  }
  for (const msg of messages) {
    if (['thinking','background','lens'].includes(msg.role)) continue;
    if (msg.role === 'tool') {
      for (const file of msg.files || []) add(file);
      continue;
    }
    for (const link of extractLinks(msg.text)) {
      const url = safeUrl(link.url);
      if (!url) continue;
      const label = link.label || links.get(url)?.label || url;
      links.delete(url);
      links.set(url,{label,url,host:new URL(url).hostname});
    }
    if (msg.role !== 'user') for (const raw of mentionedPaths(msg.text)) add(raw);
  }
  return {links:[...links.values()].reverse(),candidates:[...files.values()].reverse()};
}

async function existing(candidates) {
  const files = [];
  for (let i=0; i<candidates.length; i+=16) {
    const batch = candidates.slice(i,i+16);
    const results = await Promise.allSettled(batch.map(item => stat(item.file)));
    for (const [j,result] of results.entries()) {
      if (result.status === 'fulfilled' && result.value.isFile()) files.push(batch[j]);
    }
  }
  return files;
}

module.exports = {safeUrl,localPath,collect,existing};
