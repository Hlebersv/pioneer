'use strict';

const VERSION = 1;
const CAPABILITIES = ['questions.v1','fleet-changed.v1','stream.v1','review.v1','review-push.v1','review-display.v1','queue.v1'];
const MAX_REQUEST = 512*1024;
const MAX_FRAME = 1024*1024;
const FRAME_MS = 12;
const FLEET_EVENTS = ['subagent:jobs-changed','subagent:async-started','subagent:child-status',
  'subagent:async-complete','subagent:process-terminal'];
export = {VERSION,CAPABILITIES,MAX_REQUEST,MAX_FRAME,FRAME_MS,FLEET_EVENTS};
