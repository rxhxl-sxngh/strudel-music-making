import './style.css';
import { RhythmXray } from './xray/RhythmXray';
import { SoundColors } from './xray/soundColors';
import { ConceptCards } from './concepts';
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
  registerSynthSounds,
  samples,
  superdough,
  webaudioOutput,
} from '@strudel/webaudio';
import { registerSoundfonts } from '@strudel/soundfonts';
import { ensureMaster, unlockAudioOnGesture } from './audio/output';
import { focusUnlessTouch, isTouch, playKey } from './touch';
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
import { QuestPanel } from './quests/QuestPanel';
import { Harmony, bindHarmonyButton, harmonyLegend } from './harmony';
import { StageMode, previewHaps } from './stagemode';
import { StarterPicker } from './starters/StarterPicker';
import { isStarterCode } from './starters/starters';
import { templates as arrangeForms } from './arrange/model';
import { EditDiff } from './diff/EditDiff';
import { Share, setAside, takeSharedSong } from './share';
import { Recorder } from './record/Recorder';

const STORAGE_CODE = 'smm:code';
const STORAGE_VISUAL = 'smm:visual';
const DRAW_TIME: [number, number] = [-2, 2];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const playBtn = $<HTMLButtonElement>('play');
const stopBtn = $<HTMLButtonElement>('stop');
const exampleSelect = $<HTMLSelectElement>('example');
const visualSelect = $<HTMLSelectElement>('visual');
const statusEl = $<HTMLSpanElement>('status');
const hintEl = $<HTMLDivElement>('stage-hint');
const canvas = $<HTMLCanvasElement>('test-canvas');

// ---- code persistence: a shared link wins, then the last session, then the first example

const opened = await takeSharedSong();

function initialCode(): string {
  const saved = localStorage.getItem(STORAGE_CODE);
  if (opened && 'song' in opened) {
    setAside(saved, opened.song.code);
    localStorage.setItem(STORAGE_CODE, opened.song.code);
    return opened.song.code;
  }
  return saved ?? examples[0].code;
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
    quests.onError();
    setStatus(String(state.error.message ?? state.error), 'error');
  } else if (state.started) {
    setStatus(state.isDirty ? `Playing · code changed, ${playKey} to update` : 'Playing', 'playing');
  } else if (soundsReady) {
    setStatus(`Stopped · ${playKey} to play`);
  }
}

// ---- the editor + REPL

let markScopeReady: () => void;
const scopeReady = new Promise<void>((resolve) => (markScopeReady = resolve));

unlockAudioOnGesture();

const prebake = async () => {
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
  setStatus(`Ready · ${playKey} to play`);
};

// ---- layer panel: one row per $: block or stack() part, with mute/solo and activity

const layerPanel = new LayerPanel($('layers'), {
  getTime: () => (editor.repl.scheduler.started ? editor.repl.scheduler.now() : null),
  onSelectLayer: (layer) => {
    editor.editor.dispatch({ selection: { anchor: layer.start, head: layer.end }, scrollIntoView: true });
    focusUnlessTouch(editor.editor);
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
const quests = new QuestPanel({
  ...host,
  ready: scopeReady,
  check: () => void editorRef?.evaluate(false),
  playPattern: (pattern, cps) => {
    const repl = editorRef?.repl as any;
    repl?.setCps(cps);
    void repl?.setPattern(pattern, true);
  },
  focusAt: (offset) => {
    editorRef?.editor.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
    editorRef?.editor.focus();
  },
});

// ---- edit diff: after a re-run, ghosts of removed notes and marks on new ones, for one loop

const editDiff = new EditDiff({
  host,
  container: canvas.parentElement!,
  hits: stageHits,
  identify: (hap) => ({ name: trackName(hap), midi: valueToMidi(hap.value) }),
  pitchName: midiToName,
  onGhostsGone: resetVisualState,
});
const defaultPainter = editDiff.wrap(createDefaultPainter(() => visualMode));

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
    editDiff.beforeSwap();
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
    ensureMaster();
    layerPanel.prepare(bag.code);
    arrange.beforeEval();
    quests.beforeEval();
  },
  afterEval: (bag) => {
    codeLink.setLocations(bag.meta?.miniLocations);
    soundColors.setPattern(bag.code, bag.pattern);
    arrange.afterEval();
    takes.afterEval(bag);
    void quests.afterEval(bag);
    editDiff.afterEval(bag);
    share.afterEval();
  },
  onToggle: (started) => {
    if (!started) codeLink.clearPlaying();
    arrange.onToggle(started);
    recorder.onToggle(started);
  },
});
editorRef = editor;
if (isTouch) {
  // Phone screens are narrow: wrap long lines instead of making people scroll sideways.
  editor.changeSetting('isLineWrappingEnabled', true);
  editor.changeSetting('fontSize', 16);
  hintEl.textContent = 'Tap ▶ Play to start';
}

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
connectStageLink({
  emphasis: (hap) => (editDiff.isGhost(hap) ? 'dim' : codeLink.emphasis(hap)),
  focusAge: () => codeLink.focusAge(),
});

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
const panels: Record<string, HTMLElement> = { quests: quests.root, arrange: arrange.root, jam: jam.root, takes: takes.root };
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

const soundColors = new SoundColors({
  colorOf: (hap) => hapColor(hap as Hap),
  idAt: (from, to) => codeLink.idAt(from, to),
});

new RhythmXray($('xray'), {
  colorAt: (...at) => soundColors.colorAt(...at),
  getView: () => editor.editor as any,
  now: () => editor.repl.scheduler.now(),
  cps: () => editor.repl.scheduler.cps,
  isPlaying: () => editor.repl.scheduler.started,
  onSelectRange: (from, to) => {
    editor.editor.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
    focusUnlessTouch(editor.editor);
  },
});

// ---- concept cards: hover or tap a function to see it as code you know

new ConceptCards(editor.editor, {
  run: async (code) => (await core.evaluate(code, transpiler)).pattern,
  ready: scopeReady,
  isPlaying: () => editor.repl.scheduler.started,
  colorOf: (hap) => hapColor(hap),
  nameOf: trackName,
  midiOf: (hap) => valueToMidi(hap.value),
  audioTime: () => getAudioContext().currentTime,
  startAudio: async () => {
    await initAudioOnFirstClick();
    await getAudioContext().resume();
  },
  playHap: (hap, at, cps) => {
    // superdough writes to the value it is given, and previews replay their events.
    superdough({ ...hap.value }, at, hap.duration / cps, cps, hap.whole.begin.valueOf()).catch((e) =>
      console.warn('concept card preview', e),
    );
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

// ---- share links and recording

const share = new Share(
  {
    ...host,
    stop: () => void editor.stop(),
    getView: () => visualMode,
    setView: (view) => {
      if (!visualModes.some((m) => m.id === view)) return;
      visualSelect.value = view;
      visualSelect.dispatchEvent(new Event('change'));
    },
    isSongMode: () => arrange.isOn,
    leaveSongMode: () => arrange.turnOff(),
  },
  $<HTMLButtonElement>('share'),
  document.querySelector<HTMLElement>('.editor-pane')!,
  opened,
);
const recorder = new Recorder(
  {
    isPlaying: host.isPlaying,
    play: () => editor.evaluate(),
    mustWaitForPlay: () => share.isUnplayed,
    songName: () => share.songName,
  },
  $<HTMLButtonElement>('record'),
);

// ---- starter songs: a genre skeleton instead of a blank page

const starterPicker = new StarterPicker({
  ...host,
  useForm: (id) => arrange.useForm(id),
  formName: (id) => arrangeForms.find((f) => f.id === id)?.name,
  ready: scopeReady,
  openQuests: () => showTab('quests'),
  isKnownCode: (code) => isStarterCode(code) || examples.some((ex) => ex.code === code),
});
$('new-song').addEventListener('click', () => starterPicker.open());
// First visit (nothing saved; a shared link was saved above): offer a starter right away.
if (!localStorage.getItem(STORAGE_CODE) && !opened) starterPicker.open();

// Escape hatch for debugging in the console.
Object.assign(window, { strudelEditor: editor, stageMode });
