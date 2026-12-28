// The same wire types are compiled against browser UI and host handlers.
interface QueueRow {
  kind: 'steer' | 'followUp';
  text: string;
  clipped: boolean;
}
interface QueueSnapshot {
  rows: QueueRow[];
  count: number;
  pending?: boolean;
  observed?: boolean;
}
interface ReviewId {
  nonce: string;
  requestId: string;
}
interface Review extends ReviewId {
  tool: string;
  agent: string;
  body: string;
  surface?: string;
  ruleFloor?: string;
  waiting?: number;
}
interface Decision extends ReviewId {
  verdict: 'allow' | 'deny' | 'defer';
}
interface AskQuestion {
  header: string;
  question: string;
  multiSelect?: boolean;
  options: {label: string; description: string; hasPreview?: boolean}[];
}
interface Questionnaire {
  nonce: string;
  toolCallId: string;
  questions: AskQuestion[];
}
interface Reply {
  nonce: string;
  toolCallId: string;
  answers: {questionIndex: number; optionIndexes: number[]; text?: string}[];
}
interface InteractionState {
  queue?: QueueSnapshot;
  questions?: Questionnaire[];
  permission?: Review;
}
interface InteractionMessages {
  answer: Reply;
  reviewShown: ReviewId;
  reviewDecision: Decision;
}
