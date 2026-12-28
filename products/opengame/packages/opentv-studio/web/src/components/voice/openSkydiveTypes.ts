export interface VoiceAction {
  type:
    | 'agent.open'
    | 'agent.close'
    | 'agent.send'
    | 'agent.stop'
    | 'agent.stopAndSend'
    | 'canvas.zoomIn'
    | 'canvas.zoomOut'
    | 'canvas.fitView'
    | 'canvas.addNode'
    | 'canvas.focusNode'
    | 'canvas.updateNodePrompt'
    | 'canvas.runNode'
    | 'canvas.runWorkflow'
    | 'canvas.undo'
    | 'canvas.redo'
    | 'app.navigate'
    | 'app.openProject'
    | 'ui.clickText'
    | 'os.openApp'
    | 'os.openUrl';
  prompt?: string;
  autoRun?: boolean;
  nodeType?: 'text' | 'image' | 'video' | 'audio' | 'script';
  nodeId?: string;
  nodeIndex?: number;
  projectId?: string;
  projectIndex?: number;
  projectName?: string;
  text?: string;
  target?: 'home' | 'projects' | 'canvas' | 'remake' | 'settings' | 'export';
  appName?: string;
  url?: string;
  label?: string;
}

export interface RecoverResponse {
  canAutoHeal: boolean;
  reply: string;
  actions: VoiceAction[];
  latencyMs: number;
}

export interface TurnPlanResponse {
  turnComplete: boolean;
  consumed?: string;
  waiting?: boolean;
  eouProbability?: number;
  eouMs?: number;
  reason?: string;
  reply: string;
  actions: VoiceAction[];
  latencyMs: number;
  source: 'emergency-stop' | 'fast-rule' | 'livekit-eou' | 'local-mlx' | 'llm' | 'fallback';
}

export type ControlMode = 'bridge' | 'dexter';

export interface FeedItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: VoiceAction[];
  latencyMs?: number;
}

export interface CursorVisual {
  visible: boolean;
  x: number;
  y: number;
  label: string;
  isOs: boolean;
}

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;
export type CompanionPhase = 'idle' | 'listening' | 'waiting_eou' | 'acting';
export type SttEngine = 'duplex' | 'stream' | 'local' | 'browser';
