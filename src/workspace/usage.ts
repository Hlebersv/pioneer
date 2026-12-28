'use strict';

const usageEvent = 'pi-dashboard:usage:v1';
const fields = ['input','output','cacheRead','cacheWrite'];
const count = n=>Number.isSafeInteger(n) && n>=0 ? n : 0;
const percent = n=>Number.isFinite(n) && n>=0 && n<=100;

// Like weekly-footer, totals cover every entry, including other branches.
// CH is the last assistant prompt's hit rate, not the cumulative ratio.
function addUsage(totals,entry) {
  const assistant = entry.type==='message' && entry.message?.role==='assistant';
  let usage;
  if (entry.type==='message') usage = entry.message?.usage;
  else if (['usage','compaction','branch_summary'].includes(entry.type)) usage = entry.usage;
  if (!usage) return;
  for (const key of fields) totals[key] = count(totals[key])+count(usage[key]);
  if (assistant) {
    const prompt = count(usage.input)+count(usage.cacheRead)+count(usage.cacheWrite);
    totals.hit = prompt ? 100*count(usage.cacheRead)/prompt : undefined;
  }
}

// Only numeric measurements and a provider flag may cross the bridge.
// Never relay the event itself, headers, model objects or account details.
function measurements(data,now=Date.now()) {
  const result:Metrics = {};
  if (!data) return result;
  for (const key of fields) if (Number.isSafeInteger(data[key]) && data[key]>=0) result[key]=data[key];
  if (percent(data.hit)) result.hit = data.hit;
  if (count(data.contextWindow)) {
    result.contextWindow = data.contextWindow;
    if (Number.isFinite(data.contextPercent) && data.contextPercent>=0) result.contextPercent = data.contextPercent;
  }
  if (data.codex===true) {
    result.codex = true;
    if (percent(data.remaining) && count(data.expires)>now) {
      result.remaining = data.remaining;
      result.expires = data.expires;
    }
  }
  return result;
}

function selectedUsage(row,pi) {
  const recorded = row?.usage || {};
  if (!pi || pi.closed) return measurements(recorded);
  return measurements({...recorded,...pi.usage});
}

module.exports = {usageEvent,addUsage,measurements,selectedUsage};
