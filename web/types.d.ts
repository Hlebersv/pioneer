type DeskButton = HTMLButtonElement & {stamp?: string};
type DeskElement = HTMLElement & {stamp?: string; measurePreview?():void};
type DeskById = {
  key: HTMLInputElement; filter: HTMLInputElement; 'access-key': HTMLInputElement;
  draft: HTMLTextAreaElement; input: HTMLTextAreaElement; sessions: HTMLSelectElement;
  board: HTMLIFrameElement; modal: HTMLDialogElement; document: HTMLDialogElement;
  'new-session': HTMLDialogElement; preview:HTMLDialogElement; 'access-form': HTMLFormElement;
  send:DeskButton; connect:DeskButton; stop:DeskButton; model:DeskButton;
  new:DeskButton; reviewer:DeskButton; thinking:DeskButton; map:SVGSVGElement;
};
type DeskLookup = <K extends string>(id: K) => K extends keyof DeskById ? DeskById[K] : DeskElement;
type DeskMessage = {type:string; id?:string; [key:string]:unknown};
type ViewFrame = {teamReply?:boolean; id?:string; request?:number; [key:string]:unknown};
type ExplorerFile = {key:string; name:string; owner?:string; title?:string; revision?:string|number; onDisk?:boolean; type:string};
type LiveResearch = {label:string; text:string}[];
type LivePreview = {
  research?:LiveResearch;
  id:string; text:string; summary:string; thinking:boolean;
  tools:{name:string;preparing:boolean;input:string;output:string}[];
};
interface DeskTransport {
  preview?(frame:LivePreview):void;
  send(message:DeskMessage):void;
  listen(receive:(data:ViewFrame)=>void):void;
}
type AgentCard = {agent?:string;turns?:number;toolCount?:number;progress?:string;attention?:boolean;childId?:string;revision?:number;id:string;key:string;title:string;model?:string;status:string;task?:string;started?:number;active?:boolean;tool?:string;single?:boolean;inspectId?:string;displayOnly?:boolean};
interface SessionCard {
  id:string; title:string; managed:boolean; model?:string; waiting?:boolean; questionCount?:number;
  agents:{id:string;title:string;model?:string;runId?:string;task?:string;tool?:string}[];
  tasks:{id:string;parent?:string;title:string}[];busy?:boolean;
}
type WorkspaceSession = SessionCard & {
  cwd:string; tools:string[]; canFork?:boolean; bridge:boolean; terminal?:boolean;
  queued?:boolean; shell?:boolean; compacting?:boolean; closed?:string; thinking?:string;
  readOnly?:boolean; transferring?:boolean; bgRunning?:number;
};
type WorkspaceJob = {id:string;title:string;status:string};
type WorkspaceChat = {
  role:string; text?:string; title?:string; status?:string; streaming?:boolean; callId?:string;
  preparing?:boolean; running?:boolean; source?:string; output?:string; excluded?:boolean; job?:WorkspaceJob; outputs?:{key:string;title:string}[];
};
type WorkspaceState = ViewFrame & {
  selected:string; sessions:WorkspaceSession[]; fleet?:AgentCard[]; starting?:boolean; attaching?:string;
  watching?:boolean; research?:LiveResearch;
  issue?:string; chat:WorkspaceChat[]; activity?:WorkspaceChat[]; partial?:string;
  jobs?:WorkspaceJob[]; reports?:{id?:string;title:string;text:string}[]; lensStatus?:string; bgStatus?:string;
  links:number; more?:boolean; offset?:number; resourceVersion?:number; hasFiles?:boolean;
  commands?:{name:string;source:string;description?:string}[]; reviewer?:{state?:string;pending?:boolean;enabled?:boolean};
  mcp?:Record<string,{name:string;status:string;toolCount?:number}[]>;
  queue?:QueueSnapshot; questions?:Questionnaire[]; permission?:Review;
};
interface Window {
  piDesk:DeskTransport;
  piChildChat:typeof createChildChatComponent;
  piExperiments:typeof createExperiments;
  piLibrary:typeof createLibraryComponent;
  piExplorer:{create:(options:{ $: DeskLookup; el: typeof el; ask: typeof ask }) => ReturnType<typeof createExplorer>; open:(item:ExplorerFile)=>Promise<void>};
  piCanvas:typeof createCanvasComponent;
  piMarkdown:typeof createMarkdownComponent;
  piLinks:typeof createLinksComponent;
  piFleet:typeof createFleetComponent;
  piTeam:typeof createTeam;
  piProfile:typeof createProfile;
  piWidgets:typeof createWidgetsComponent;
  piComposer:typeof createComposerComponent;
  piToolCard:typeof createToolCardComponent;
  piQuestions:typeof createPrompts;
  piNewSession:typeof createSessionForm;
  piPending:typeof createPending;
  demoRequest(message:ViewFrame):Promise<BoardResponse>;
  markdownit(options:Record<string,boolean>):{linkify:{set(opts:Record<string,boolean>):void;match(text:string):{schema:string;index:number;lastIndex:number;url:string;raw:string;text:string}[]};parse(text:string,env:Record<string,unknown>):unknown[]};
}
interface BoardResponse {
  notice?:string; code?:string; description?:string; text?:string; clipped?:boolean;
}
declare function acquireVsCodeApi():{postMessage(message:ViewFrame):void};
