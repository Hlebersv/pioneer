// Values from Pi and third-party extensions are projected before reaching a view.
type Wire = Record<string, unknown>;
type SessionClient = import('./src/workspace/rpc').Pi & {
  leaf?:string; capabilities?:Set<string>;
  reviewShown?(message:Wire):Promise<Wire>; answer(message:Wire):Promise<void>; decide(message:Wire):Promise<Wire>;
};
interface WorkspaceContext {
  cwd:string; locks:string; active():boolean; viewerOnline?():boolean; ui:import('./src/workspace/ui').WorkspaceUI;
  plans: {get(key:string,fallback:LocalPlan):LocalPlan;update(key:string,value:LocalPlan):Promise<void>};
}
interface LocalPlan {tasks:TaskRow[];bindings:Record<string,string>}
interface FileIndex {row?:SessionRow; nodes:Map<string,BranchEntry>; leaf:string; selected?:{leaf:string;row:SessionRow;view:SessionRow}}
interface RunEntry {id:string;dir:string;nodes:Wire[];entry:{run:Wire};started:number;updated?:number}
interface CommandInfo {name:string;source:string;description?:string;sourceInfo?:{source?:string;path?:string}}
interface ToolBody {calls?:Wire[]; source?:string; elapsedMs?:number; output?:string; fullOutputPath?:string}
type TaskRow = {id:string; title:string; parent?:string; status:string; count?:number};
type AgentRow = {id:string; title:string; source:string; runId?:string; task?:string; model?:string; tool?:string};
type SessionRow = {id:string; cwd:string; file:string; title?:string; size:number; ino:number; mtime:number; tasks:TaskRow[]; chat:ChatRow[]; usage?:Metrics};
interface ChatRow {
  role:string; text:string; callId?:string; files?:string[]; tool?:string; target?:string; failed?:boolean;
  durationMs?:number; started?:number; running?:boolean; preparing?:boolean; unconfirmed?:boolean;
  timestamp?:number; level?:string; tokens?:number; lens?:string; [key:symbol]:Wire;
}
interface Metrics {
  input?:number; output?:number; cacheRead?:number; cacheWrite?:number;
  hit?:number; codex?:boolean; contextWindow?:number; contextPercent?:number; remaining?:number; expires?:number;
}
interface ChildEvent {
  type:string; subagentRunId:string; subagentSource:string; subagentStepIndex:number;
  observedAt?:number; timestamp?:number; ts?:number; toolCallId?:string; toolName?:string;
  assistantMessageEvent?:{type:string;delta?:string;redacted?:boolean;data?:Wire};
  result?:Wire;partialResult?:Wire;isError?:boolean;
  args?:{path?:string; message?:string; content?:string;command?:string}; message?:{role:string;redacted?:boolean;display?:boolean;timestamp?:number;content?:string | Wire[];toolCallId?:string;isError?:boolean;stopReason?:string};
}
type Owner = {pid:number; file:string};
type LaunchOptions = {cwd:string; source?:SessionRow; resume?:boolean; owner?:Owner; forkEntry?:string; name?:string};
type ViewChannel = {postMessage(message:Wire):void | boolean};
interface QueueSnapshot {count:number;rows:{kind:string;text:string;clipped:boolean}[];pending?:boolean}
type RpcData = {sessionId?:string;sessionFile?:string;model?:{id:string};thinkingLevel?:string;sessionName?:string;
  isStreaming?:boolean;isCompacting?:boolean;pendingMessageCount?:number;commands?:CommandInfo[];tokens?:Metrics;
  contextUsage?:{contextWindow:number;percent:number};disposition?:string;exitCode?:number;output?:string};
type RpcCall = {timer:NodeJS.Timeout; resolve:(value:RpcData)=>void; reject:(reason:Error)=>void};
type CacheEntry = {mtime:number;size:number;value:Wire};
type SessionActivity = {workers:AgentRow[]; jobs:Wire[]; nodes?:(Wire & {key:string;id:string})[]};
interface BranchEntry {
  id:string;parent:string|null; name?:string; chat?:ChatRow; thinking?:ChatRow;
  toolId?:string; success?:string; tool?:ChatRow; calls?:Wire[]; invocations?:Wire[];
}
interface DialogOptions {detail?:string;access?:boolean;modal?:boolean}
type Folder={scheme:string;fsPath:string};
