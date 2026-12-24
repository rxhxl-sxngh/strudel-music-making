import './style.css';
import { RhythmXray } from './xray/RhythmXray';
import * as core from '@strudel/core';
import * as draw from '@strudel/draw';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import * as webaudio from '@strudel/webaudio';
import { StrudelMirror, type ReplState } from '@strudel/codemirror';
import { getDrawContext } from '@strudel/draw';
import { transpiler } from '@strudel/transpiler';
import {
  getAudioContext,
  initAudioOnFirstClick,
  registerSynthSounds,
  samples,
  webaudioOutput,
} from '@strudel/webaudio';
import { registerSoundfonts } from '@strudel/soundfonts';
import { examples } from './examples';
import { ArrangePanel } from './arrange/ArrangePanel';
import { JamPanel } from './jam/JamPanel';
import { TakesPanel } from './takes/TakesPanel';
import {
  connectHarmony,
  connectStageLink,
  createDefaultPainter,
  hapColor,
  resetVisualState,
  stageHits,
  trackName,
  visualModes,
  type VisualMode,
} from './visuals';
import { CodeLink, StageHover, type LinkHap } from './codelink';
import { valueToMidi, midiToName } from './pianoroll/pitch';
import { LayerPanel } from './layers';
import { Harmony, bindHarmonyButton, harmonyLegend } from './harmony';
import { StageMode, previewHaps } from './stagemode';
import { StarterPicker } from './starters/StarterPicker';
import { isStarterCode } from './starters/starters';
import { templates as arrangeForms } from './arrange/model';

const STORAGE_CODE = 'smm:code';
const STORAGE_VISUAL = 'smm:visual';
const DRAW_TIME: [number, number] = [-2, 2];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const playBtn = $<HTMLButtonElement>('play');
const stopBtn = $<HTMLButtonElement>('stop');
const shareBtn = $<HTMLButtonElement>('share');
const exampleSelect = $<HTMLSelectElement>('example');
const visualSelect = $<HTMLSelectElement>('visual');
const statusEl = $<HTMLSpanElement>('status');
const hintEl = $<HTMLDivElement>('stage-hint');
const canvas = $<HTMLCanvasElement>('test-canvas');

// ---- code persistence: a #code= link wins, then the last session, then the first example

function encodeCode(code: string): string {
  const bytes = new TextEncoder().encode(code);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeCode(encoded: string): string | null {
  try {
    const bin = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

function initialCode(): string {
  const match = location.hash.match(/code=([^&]+)/);
  const fromLink = match && decodeCode(match[1]);
  if (fromLink) return fromLink;
  return localStorage.getItem(STORAGE_CODE) ?? examples[0].code;
}

// ---- canvas: keep the backing store matched to its on-screen size

// getDrawContext finds our canvas by its id, so code calling .pianoroll(),
// .scope() and friends draws into the visual pane instead of a fullscreen overlay.
const drawContext = getDrawContext('test-canvas');

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
}
new ResizeObserver(resizeCanvas).observe(canvas);
resizeCanvas();

// ---- visual mode

let visualMode = (localStorage.getItem(STORAGE_VISUAL) as VisualMode) || 'tracks';
if (!visualModes.some((m) => m.id === visualMode)) visualMode = 'tracks';
for (const mode of visualModes) visualSelect.add(new Option(mode.label, mode.id, false, mode.id === visualMode));
visualSelect.addEventListener('change', () => {
  visualMode = visualSelect.value as VisualMode;
  localStorage.setItem(STORAGE_VISUAL, visualMode);
});
const defaultPainter = createDefaultPainter(() => visualMode);

// ---- status

function setStatus(text: string, kind: 'idle' | 'playing' | 'error' = 'idle') {
  statusEl.textContent = text;
  statusEl.className = `status ${kind === 'idle' ? '' : kind}`;
}

let soundsReady = false;

function onUpdateState(state: ReplState) {
  playBtn.classList.toggle('playing', state.started);
  playBtn.textContent = state.started ? '↻ Update' : '▶ Play';
  hintEl.classList.toggle('hidden', state.started);
  if (state.error) {
    setStatus(String(state.error.message ?? state.error), 'error');
  } else if (state.started) {
    setStatus(state.isDirty ? 'Playing · code changed, press Ctrl+Enter to update' : 'Playing', 'playing');
  } else if (soundsReady) {
    setStatus('Stopped · Ctrl+Enter to play');
  }
}

// ---- the editor + REPL

let markScopeReady: () => void;
const scopeReady = new Promise<void>((resolve) => (markScopeReady = resolve));

const prebake = async () => {
  initAudioOnFirstClick();
  // Everything these modules export becomes available to code in the editor.
  const modules = core.evalScope(core, draw, mini, tonal, webaudio).then(() => markScopeReady());
  // GUESS: these sample packs are a sensible default set; swap or add more as the project grows.
  await Promise.all([
    modules,
    registerSynthSounds(),
    registerSoundfonts(),
    samples('github:tidalcycles/dirt-samples').catch((e) => console.warn('dirt-samples failed to load', e)),
  ]);
  soundsReady = true;
  setStatus('Ready · Ctrl+Enter to play');
};

// ---- layer panel: one row per $: block or stack() part, with mute/solo and activity

const layerPanel = new LayerPanel($('layers'), {
  getTime: () => (editor.repl.scheduler.started ? editor.repl.scheduler.now() : null),
  onSelectLayer: (layer) => {
    editor.editor.dispatch({ selection: { anchor: layer.start, head: layer.end }, scrollIntoView: true });
    editor.editor.focus();
  },
  // Without this, events of a part you just muted stay drawn for the next couple of cycles.
  onAudibilityChange: () => {
    if (editor.repl.scheduler.started) editor.drawer.invalidate(editor.repl.scheduler);
  },
});

// ---- harmony colours: pitched notes coloured by how they sit in the song's key

const harmony = new Harmony();
connectHarmony((hap, lightness) => harmony.colorOf(hap, lightness));
bindHarmonyButton($('harmony'), harmony);
canvas.parentElement!.after(harmonyLegend(harmony));

// ---- the workbench panels (built before the editor so their hooks exist)

// The editor is created below; the panels reach it lazily through this host.
let editorRef: StrudelMirror | undefined;
const host = {
  now: () => (editorRef?.repl.scheduler.started ? editorRef.repl.scheduler.now() : 0),
  cps: () => editorRef?.repl.scheduler.cps ?? 0.5,
  isPlaying: () => !!editorRef?.repl.scheduler.started,
  getCode: () => editorRef?.code ?? '',
  setCode: (code: string) => {
    editorRef?.setCode(code);
    localStorage.setItem(STORAGE_CODE, code);
  },
  evaluate: () => void editorRef?.evaluate(),
};
const arrange = new ArrangePanel(host);
const jam = new JamPanel(host);
const takes = new TakesPanel(host);

const editor = new StrudelMirror({
  root: $('editor'),
  initialCode: initialCode(),
  transpiler,
  prebake,
  getTime: () => getAudioContext().currentTime,
  onSchedule: webaudioOutput,
  drawTime: DRAW_TIME,
  drawContext,
  solo: false,
  // Patterns that don't draw anything themselves get the app's visual.
  editPattern: (pattern) => {
    const preview = previewHaps(pattern);
    // Mute/solo filters events but keeps painters, which travel in the query state.
    pattern = layerPanel.editPattern(pattern);
    resetVisualState();
    harmony.listen(preview);
    stageMode.assignRoles(preview);
    return pattern.getPainters().length ? pattern : pattern.onPaint(defaultPainter);
  },
  onDraw: (haps, time, painters) => {
    stageMode.feed(haps, time);
    if (stageMode.active) return;
    drawContext.clearRect(0, 0, canvas.width, canvas.height);
    for (const paint of painters) paint(drawContext, time, haps, DRAW_TIME);
  },
  onUpdateState,
  beforeEval: (bag) => {
    layerPanel.prepare(bag.code);
    arrange.beforeEval();
  },
  afterEval: (bag) => {
    codeLink.setLocations(bag.meta?.miniLocations);
    arrange.afterEval();
    takes.afterEval(bag);
  },
  onToggle: (started) => {
    if (!started) codeLink.clearPlaying();
    arrange.onToggle(started);
  },
});
editorRef = editor;

// ---- code-to-sound linking: sounding code glows, notes point back to their code

const codeLink: CodeLink = new CodeLink(editor.editor, {
  colorOf: (hap) => hapColor(hap as unknown as Hap),
  onFocusChange: (label) => {
    stageHover.showFocus(label);
    stageMode.showFocus(label);
  },
});
// Replace Strudel's own outline highlight with ours, which uses each sound's colour.
editor.highlight = (haps) => codeLink.highlight(haps as unknown as LinkHap[]);
connectStageLink(codeLink);

function hapLabel(hap: LinkHap): string {
  const name = trackName(hap as unknown as Hap);
  const midi = valueToMidi(hap.value);
  return midi === null ? name : `${name} · ${midiToName(Math.round(midi))}${harmony.describe(hap as unknown as Hap)}`;
}

const stageHover: StageHover = new StageHover({
  canvas,
  container: canvas.parentElement!,
  hits: stageHits,
  link: codeLink,
  labelOf: hapLabel,
  colorOf: (hap) => hapColor(hap as unknown as Hap),
});

// ---- stage mode: a fullscreen view where every layer plays its own visual

const stageMode: StageMode = new StageMode({
  layers: layerPanel,
  harmony,
  link: codeLink,
  cps: () => editor.repl.scheduler.cps,
  isPlaying: () => editor.repl.scheduler.started,
  play: () => void editor.evaluate(),
  stop: () => void editor.stop(),
  colorOf: (hap) => hapColor(hap),
  soundOf: trackName,
  labelOf: hapLabel,
  statusEl,
});
$('stage-mode').addEventListener('click', () => stageMode.enter());

// ---- dock tabs

const STORAGE_TAB = 'smm:tab';
const dockEl = $<HTMLDivElement>('dock');
const dockBody = $<HTMLDivElement>('dock-body');
const panels: Record<string, HTMLElement> = { arrange: arrange.root, jam: jam.root, takes: takes.root };
const tabs = [...dockEl.querySelectorAll<HTMLButtonElement>('[data-tab]')];
function showTab(name: string) {
  if (!panels[name]) name = 'arrange';
  localStorage.setItem(STORAGE_TAB, name);
  dockEl.classList.remove('collapsed');
  dockBody.replaceChildren(panels[name]);
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
}
tabs.forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab!)));
$('dock-collapse').addEventListener('click', () => {
  dockEl.classList.add('collapsed');
  for (const t of tabs) t.setAttribute('aria-selected', 'false');
});
showTab(localStorage.getItem(STORAGE_TAB) ?? 'arrange');

// ---- rhythm x-ray: how the "quoted pattern" at the cursor splits the loop

new RhythmXray($('xray'), {
  getView: () => editor.editor as any,
  now: () => editor.repl.scheduler.now(),
  cps: () => editor.repl.scheduler.cps,
  isPlaying: () => editor.repl.scheduler.started,
  onSelectRange: (from, to) => {
    editor.editor.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
    editor.editor.focus();
  },
});

// Save as you type, but not on every keystroke.
let saveTimer: number | undefined;
$('editor').addEventListener('keyup', () => {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => localStorage.setItem(STORAGE_CODE, editor.code), 400);
});

// ---- controls

playBtn.addEventListener('click', () => editor.evaluate());
stopBtn.addEventListener('click', () => editor.stop());

exampleSelect.add(new Option('Pick an example…', '', true, true));
examples.forEach((ex, i) => exampleSelect.add(new Option(ex.name, String(i))));
exampleSelect.addEventListener('change', () => {
  const ex = examples[Number(exampleSelect.value)];
  if (!ex) return;
  editor.setCode(ex.code);
  localStorage.setItem(STORAGE_CODE, ex.code);
  exampleSelect.value = '';
  if (editor.repl.scheduler.started) editor.evaluate();
});

shareBtn.addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#code=${encodeCode(editor.code)}`;
  history.replaceState(null, '', url);
  try {
    await navigator.clipboard.writeText(url);
    shareBtn.textContent = 'Link copied';
  } catch {
    shareBtn.textContent = 'Link in address bar';
  }
  setTimeout(() => (shareBtn.textContent = 'Share'), 1600);
});

// ---- starter songs: a genre skeleton instead of a blank page

const starterPicker = new StarterPicker({
  ...host,
  useForm: (id) => arrange.useForm(id),
  formName: (id) => arrangeForms.find((f) => f.id === id)?.name,
  ready: scopeReady,
  isKnownCode: (code) => isStarterCode(code) || examples.some((ex) => ex.code === code),
});
$('new-song').addEventListener('click', () => starterPicker.open());
// First visit (nothing saved, no shared link): offer a starter right away.
if (!localStorage.getItem(STORAGE_CODE) && !location.hash.includes('code=')) starterPicker.open();

// Escape hatch for debugging in the console.
Object.assign(window, { strudelEditor: editor, stageMode });
