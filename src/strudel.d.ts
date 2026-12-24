// The Strudel packages ship plain JavaScript without type declarations.
// These are the small slices of their APIs that this app touches.

declare module '@strudel/core' {
  export function evalScope(...modules: unknown[]): Promise<unknown>;
  export function evaluate(code: string, transpiler?: unknown): Promise<{ pattern: any }>;
  export const Pattern: any;
  export function reify(value: unknown): any;
}

declare module '@strudel/codemirror' {
  export interface StrudelMirrorOptions {
    root: HTMLElement;
    initialCode?: string;
    transpiler: unknown;
    prebake: () => Promise<unknown>;
    getTime: () => number;
    onSchedule?: (...args: any[]) => unknown;
    drawTime?: [number, number];
    drawContext?: CanvasRenderingContext2D;
    onDraw?: (haps: Hap[], time: number, painters: Painter[]) => void;
    editPattern?: (pattern: any) => any;
    beforeEval?: (bag: { code: string }) => unknown;
    afterEval?: (bag: { code: string; pattern: any; meta?: any }) => void;
    onToggle?: (started: boolean) => void;
    onUpdateState?: (state: ReplState) => void;
    solo?: boolean;
    bgFill?: boolean;
    id?: string;
  }
  export interface ReplState {
    started: boolean;
    pending: boolean;
    isDirty: boolean;
    error?: Error;
    evalError?: Error;
    schedulerError?: Error;
  }
  export class StrudelMirror {
    constructor(options: StrudelMirrorOptions);
    code: string;
    /** The underlying CodeMirror view. */
    editor: import('@codemirror/view').EditorView;
    /** Called by the drawer every frame with the events sounding now; lights up their code. */
    highlight(haps: Hap[], time: number): void;
    /** Collects the events the visuals draw; invalidate() re-queries upcoming ones. */
    drawer: { invalidate(scheduler?: unknown, t?: number): void };
    repl: { scheduler: { started: boolean; cps: number; now(): number }; evaluate(code: string, autostart?: boolean): Promise<unknown>; stop(): void };
    evaluate(autostart?: boolean): Promise<void>;
    stop(): Promise<void>;
    toggle(): Promise<void>;
    setCode(code: string): void;
    changeSetting(key: string, value: unknown): void;
  }
}

declare module '@strudel/draw' {
  export function getDrawContext(id?: string, options?: object): CanvasRenderingContext2D;
  export function drawPianoroll(options: Record<string, unknown>): void;
}

declare module '@strudel/webaudio' {
  export function getAudioContext(): AudioContext;
  export const webaudioOutput: (...args: any[]) => unknown;
  export function initAudio(): Promise<void>;
  export function getSuperdoughAudioController(): { output: { destinationGain: GainNode } };
  export function registerSynthSounds(): Promise<void>;
  export function samples(source: string | object, base?: string): Promise<void>;
  /** Which file, at which speed, plays this event. */
  export function getSampleInfo(value: Record<string, any>, samples: any): { url: string };
  /** Fetches and decodes a file once; later calls get the same buffer. */
  export function loadBuffer(url: string, ac: BaseAudioContext, name?: string): Promise<AudioBuffer>;
}

declare module '@strudel/soundfonts' {
  export function registerSoundfonts(): Promise<void>;
  export function getFontBufferSource(font: string, value: Record<string, any>, ac: BaseAudioContext): Promise<AudioBufferSourceNode>;
}

declare module '@strudel/transpiler' {
  export const transpiler: unknown;
  export function registerTranspilerPlugin(plugin: unknown): void;
}

declare module '@strudel/mini';
declare module '@strudel/tonal';

interface Fractionish {
  valueOf(): number;
}

interface Hap {
  whole?: { begin: Fractionish; end: Fractionish };
  part: { begin: Fractionish; end: Fractionish };
  value: any;
  endClipped: number;
  duration: number;
  isActive(time: number): boolean;
  hasOnset(): boolean;
}

type Painter = (ctx: CanvasRenderingContext2D, time: number, haps: Hap[], drawTime: [number, number]) => void;

declare module '@strudel/webaudio' {
  export function superdough(value: Record<string, unknown>, t: number, hapDuration: number, cps?: number, cycle?: number): Promise<void>;
}
