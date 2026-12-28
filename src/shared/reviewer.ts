'use strict';

// The existing session reviewer is the only authority. Never infer "off"
// from a missing status, and never use the permission system's auto-approve.
const statusKey = 'pi-permission-auto-review';
const eventName = 'pi-dashboard:reviewer:v1';

function parseReview(text) {
  return typeof text==='string' && /^review: (off|ready|running|unavailable|remote|error)$/.exec(text.trim())?.[1] || 'unavailable';
}

module.exports = {eventName,parseReview,statusKey};
