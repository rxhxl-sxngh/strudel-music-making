import './style.css';
import { RhythmXray } from './xray/RhythmXray';
import { SoundColors } from './xray/soundColors';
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
  initAudio,
  registerSynthSounds,
  samples,
  soundMap,
  superdough,
  webaudioOutput,
} from '@strudel/webaudio';
import './touch.css';
import './access/access.css';
import './access/announce';
import { calm } from './access/motion';
import { describeEditor } from './access/editor';
import { arrowTabs } from './access/tabs';
import { ensureMaster, setOrbitLevel, unlockAudioOnGesture } from './audio/output';
import { preloadCode, preloadHaps, soundsIn } from './audio/preload';
import { GapFiller } from './drawGaps';
import { focusUnlessTouch, isTouch, phoneLayout, playKey } from './touch';
import { fitAboveKeyboard, MoreMenu, SymbolKeys } from './phone';
import { examples } from './examples';
import { Shelf } from './shelf/shelf';
import { JamPanel } from './jam/JamPanel';
import { TakesPanel } from './takes/TakesPanel';
import {
  connectHarmony,
  connectStageLink,
  connectTracks,
  createDefaultPainter,
  hapColor,
  labelColumn,
  layerColor,
  placeOf,
  resetVisualState,
  soundColor,
  soundLabel,
  stageHits,
  trackName,
  visualModes,
  type VisualMode,
} from './visuals';
import { CodeLink, StageHover, type LinkHap } from './codelink';
import { valueToMidi, midiToName } from './pianoroll/pitch';
import { LayerPanel, shortName, trackColor } from './layers';
import { QuestPanel } from './quests/QuestPanel';
import { Harmony, bindHarmonyButton, drawToneMarks, harmonyLegend } from './harmony';
import type { StageMode } from './stagemode';
import { previewHaps } from './stagemode/preview';
import { loadLater } from './loadLater';
import { SongMap, seekTo } from './songmap';
import { rescueArrangement, switchedOff } from './songmap/oldArrange';
import { Splitter } from './layout/Splitter';
import { NumberScrub } from './scrub';
import { loadSoundPacks, machineMap } from './sounds/packs';
import type { Plan } from './sounds/insert';
import type { ChordPanel } from './chords';
import type { ShaperPanel } from './shaper';
import { KeyStore } from './key';
import { Guide } from './guide';
import { StarterPicker } from './starters/StarterPicker';
import { isStarterCode } from './starters/starters';
import { EditDiff } from './diff/EditDiff';
import { Share, setAside, takeSharedSong } from './share';
import { Recorder } from './record/Recorder';
import type { Mistakes, Run } from './mistakes';
import { AppNotes } from './offline/AppNotes';
import { offerInstall } from './offline/install';
import { installSoundFetch, missingFiles, onMissingChange } from './offline/soundFetch';
import { startVersions } from './offline/versions';
import { isUsedIn, missingText } from './offline/words';

const STORAGE_CODE = 'smm:code';
const STORAGE_VISUAL = 'smm:visual';
const DRAW_TIME: [number, number] = [-2, 2];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const playBtn = $<HTMLButtonElement>('play');
const stopBtn = $<HTMLButtonElement>('stop');
const visualSelect = $<HTMLSelectElement>('visual');
const statusEl = $<HTMLSpanElement>('status');
const hintEl = $<HTMLDivElement>('stage-hint');
const canvas = $<HTMLCanvasElement>('test-canvas');

installSoundFetch();

// ---- code persistence: a shared link wins, then the last session, then the first example

/** Somebody who was here before, and may know their way around. */
const returning = localStorage.getItem(STORAGE_CODE) !== null;
const opened = await takeSharedSong();

function initialCode(): string {
  const saved = localStorage.getItem(STORAGE_CODE);
  if (opened && 'song' in opened) {
    setAside(saved, opened.song.code);
    if (saved !== opened.song.code) shelf.keep(saved);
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

// In Orbit the notes stand still and only the hand moves, for people who asked their device for less motion.
const firstVisual: VisualMode = calm.matches ? 'orbit' : 'tracks';
let visualMode = (localStorage.getItem(STORAGE_VISUAL) as VisualMode) || firstVisual;
if (!visualModes.some((m) => m.id === visualMode)) visualMode = firstVisual;
for (const mode of visualModes) visualSelect.add(new Option(mode.label, mode.id, false, mode.id === visualMode));
visualSelect.addEventListener('change', () => {
  visualMode = visualSelect.value as VisualMode;
  localStorage.setItem(STORAGE_VISUAL, visualMode);
});

// ---- status

function setStatus(text: string, kind: 'idle' | 'playing' | 'error' = 'idle') {
  // Writing the same text again would make screen readers say it again.
  if (statusEl.textContent !== text) statusEl.textContent = text;
  statusEl.className = `status ${kind === 'idle' ? '' : kind}`;
}

let soundsReady = false;
let packsLoaded = false;
let scrub: NumberScrub | undefined;
/** Set once the dock exists; the quests can change before that, when a shared link opens. */
let updateQuestState = () => {};

function onUpdateState(state: ReplState) {
  playBtn.classList.toggle('playing', state.started);
  playBtn.textContent = state.started ? '↻ Update' : '▶ Play';
  hintEl.classList.toggle('hidden', state.started);
  if (state.error) quests.onError();
  if (state.error && state.error !== lastError) {
    lastError = state.error;
    checkRun({ code: (state as ReplState & { code: string }).code, error: state.error });
  } else if (!state.error) lastError = undefined;
  showState(state);
}

let lastError: Error | undefined;

function showState(state: ReplState) {
  // While its cause is being repaired, an old error has nothing left to say.
  const stopped = state.error && (mistakes ? mistakes.stopped : "This code can't run yet.");
  const hint = mistakes?.hint;
  if (stopped) {
    setStatus(state.started ? `${stopped} The version before keeps playing.` : stopped, 'error');
  } else if (state.started) {
    setStatus((state.isDirty || state.error) && !scrub?.active ? `Playing · code changed, ${playKey} to update` : hint ? `Playing · ${hint}` : 'Playing', 'playing');
  } else if (soundsReady) {
    setStatus(`Stopped · ${playKey} to play`);
  }
  statusEl.classList.toggle('has-note', !!stopped || !!hint);
}

// ---- mistakes: what is wrong with the code that just ran, in words, at the right line

let mistakes: Mistakes | undefined;
let lastRun: Run | undefined;
const loadMistakes = loadLater(async () => {
  const { Mistakes, knownFrom } = await import('./mistakes');
  const known = knownFrom([core, draw, mini, tonal, webaudio], {
    sounds: () => soundMap.get(),
    banks: () => [...new Set(Object.keys(machineMap).map((s) => s.slice(0, s.lastIndexOf('_'))))],
    loaded: () => packsLoaded,
  });
  return (mistakes = new Mistakes(editor.editor, {
    known,
    onSounds: (fn) => void soundMap.listen(fn),
    onFixed: (wasStopped) => {
      localStorage.setItem(STORAGE_CODE, editor.code);
      if (mayRerun()) host.evaluate();
      // It was run before, so this is the rest of that; silently if only a check was asked for.
      else if (wasStopped) void editor.evaluate(wantedPlay);
    },
    onChange: () => showState((editor.repl as unknown as { state: ReplState }).state),
  }));
});

function checkRun(run: Run) {
  lastRun = run;
  loadMistakes()
    .then((m) => void (lastRun === run && m.check(run)))
    .catch((e) => {
      console.warn('the mistake checker failed', e);
      if ('error' in run) setStatus(String((run.error as Error)?.message ?? run.error), 'error');
    });
}

statusEl.addEventListener('click', () => mistakes?.reveal());

// ---- the editor + REPL

let markScopeReady: () => void;
const scopeReady = new Promise<void>((resolve) => (markScopeReady = resolve));

unlockAudioOnGesture();

/** How long playing may wait for the lists of sample sounds. Synths work without them. */
const PACKS_WAIT = 8000;

/** The lists of recorded sounds. If they can't be had now, they are fetched once there is a connection. */
async function loadPacks(): Promise<boolean> {
  try {
    await Promise.all([samples('github:tidalcycles/dirt-samples'), loadSoundPacks()]);
    return (packsLoaded = true);
  } catch (e) {
    console.warn('sample sounds failed to load', e);
    const again = async () => {
      if (!(await loadPacks())) return;
      preloadCode(host.getCode());
      showState((editor.repl as unknown as { state: ReplState }).state);
    };
    addEventListener('online', again, { once: true });
    return false;
  }
}

const prebake = async () => {
  // Everything these modules export becomes available to code in the editor.
  const modules = core.evalScope(core, draw, mini, tonal, webaudio).then(() => markScopeReady());
  // GUESS: these sample packs are a sensible default set; swap or add more as the project grows.
  // index.html starts these downloads early; keep the addresses there in step.
  const packs = loadPacks();
  const [havePacks] = await Promise.all([
    // A sample site that never answers must not keep the whole app from playing.
    Promise.race([packs, new Promise<boolean>((resolve) => setTimeout(resolve, PACKS_WAIT, false))]),
    modules,
    registerSynthSounds(),
    import('@strudel/soundfonts')
      .then((m) => m.registerSoundfonts())
      .catch((e) => console.warn('instruments failed to load', e)),
  ]);
  soundsReady = true;
  setStatus(havePacks ? `Ready · ${playKey} to play` : `Ready · ${playKey} to play · sampled sounds didn't load, synths still work`);
  loadExtras();
  preloadCode(host.getCode() || initialCode());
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

// Every view takes its lanes and colours from the layers.
connectTracks((hap) => layerPanel.trackOf(hap));

// ---- harmony colours: pitched notes coloured by how they sit in the song's key

const harmony = new Harmony();
// The one key the song is in: Chords, Jam, Sounds and the harmony colours all use it.
const songKey = new KeyStore();
songKey.onChange(() => harmony.prefer(songKey.picked));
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

const isKnownCode = (code: string) => isStarterCode(code) || examples.some((ex) => ex.code === code);
const shelf = new Shelf(localStorage, isKnownCode);

/** Arrangements used to be kept outside the code. Moves one that is still there into its song. */
function rescueOldArrangement(): string {
  const read = (key: string) => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null') ?? {};
    } catch {
      return {};
    }
  };
  const code = localStorage.getItem(STORAGE_CODE) ?? examples[0].code;
  const [quest, shared] = [read('smm:quests'), read('smm:shared')];
  // The song in the editor may be a quest's or somebody else's, with the visitor's own waiting behind it.
  const own = !quest.active && shared.shared !== code;
  const waiting = [quest.stash, shared.own, ...shelf.songs().map((s) => s.code)].filter((c) => typeof c === 'string');
  const stored = localStorage.getItem('smm:arrange');
  const found = rescueArrangement(stored, own ? code : null, waiting);
  if (!found) {
    const later = switchedOff(stored);
    if (later) localStorage.setItem('smm:arrange', later);
    return '';
  }
  shelf.keep(found.keep);
  if (found.code !== null) localStorage.setItem(STORAGE_CODE, found.code);
  localStorage.removeItem('smm:arrange');
  if (found.keep === null) return '';
  return found.code === null
    ? 'The arrangement you made earlier is saved with its song, under ✦ New song, Earlier songs.'
    : 'Your arrangement is part of the code now: each part has a .mask() that says when it plays. Change it here or there.';
}
const rescued = rescueOldArrangement();

/** Put a different song in the editor. The one that was there goes on the shelf, so it can't be lost. */
function openSong(code: string, shared = false) {
  const old = host.getCode();
  if (old !== code) shelf.keep(old);
  host.setCode(code);
  $('editor').scrollTo(0, 0);
  if (soundsReady) preloadCode(code);
  showMissing();
  share?.songReplaced();
  quests.songReplaced(shared);
  guide.songReplaced();
  songKey.songReplaced();
  songKey.refresh(code);
  chordPanel?.songReplaced();
  lastRun = undefined;
  mistakes?.clear();
  shaper?.songReplaced();
}
const songHost = { ...host, setCode: (code: string) => openSong(code) };

/**
 * Re-run after an edit made for the user (a dragged number, an inserted sound).
 * Something can be playing while the editor holds a shared song nobody has
 * agreed to run yet, a quest's target for one, so being audible isn't enough.
 */
const mayRerun = () => host.isPlaying() && !share?.isUnplayed;
const rerun = () => {
  if (mayRerun()) host.evaluate();
};
const editHost = { ...host, evaluate: rerun };

const jam = new JamPanel(editHost, songKey);
const takes = new TakesPanel({ ...songHost, look: (hap) => ({ row: placeOf(hap).row, color: layerColor(hap) }) });
const guide = new Guide(
  {
    getCode: host.getCode,
    apply: (plan) => insertHost.apply(plan),
    openTab: (tab) => showTab(tab),
    openTimeline: () => songMap.begin(),
    show: (from, to) => {
      const view = editorRef?.editor;
      view?.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      if (view) focusUnlessTouch(view);
    },
    newSong: () => starterPicker.open(),
    share: () => $('share').click(),
    record: () => $('record').click(),
    onNews: (news) => $('guide-tab').classList.toggle('has-news', news),
  },
  songKey,
);
const quests = new QuestPanel({
  ...host,
  guide: guide.root,
  onMadeMine: () => {
    guide.songReplaced();
    rerun();
    showTab('quests');
    dockBody.scrollTo(0, 0);
  },
  openSong: (code) => openSong(code),
  keep: (code) => shelf.keep(code),
  isKnownCode,
  stop: () => void editorRef?.stop(),
  ready: scopeReady,
  check: () => void editorRef?.evaluate(false),
  playPattern: (pattern, cps) => {
    const repl = editorRef?.repl as any;
    repl?.setCps(cps);
    void repl?.setPattern(pattern, true);
  },
  onOpenChange: () => {
    guide.setActive(!quests.isOpen);
    updateQuestState();
  },
  focusAt: (offset) => {
    const view = editorRef?.editor;
    if (!view) return;
    view.dispatch({ selection: { anchor: offset }, scrollIntoView: !phoneLayout?.matches });
    focusUnlessTouch(view);
    // CodeMirror doesn't know that a phone's open tool covers the lower half of the page.
    if (phoneLayout?.matches) {
      workspace.scrollTo(0, 0);
      requestAnimationFrame(() => $('editor').scrollTo(0, view.lineBlockAt(offset).bottom - $('editor').clientHeight + 24));
    }
  },
});
let share: Share | undefined;

// ---- edit diff: after a re-run, ghosts of removed notes and marks on new ones, for one loop

const editDiff = new EditDiff({
  host,
  container: canvas.parentElement!,
  hits: stageHits,
  identify: (hap) => {
    const midi = valueToMidi(hap.value);
    const { row, track } = placeOf(hap);
    if (!track) return { name: trackName(hap), midi };
    // A layer that swaps its synth still plays the same notes, so there the sound is a setting.
    return midi === null ? { name: soundLabel(hap), lane: row, midi } : { name: shortName(track), lane: row, midi, sound: trackName(hap) };
  },
  labelsWidth: () => labelColumn.width,
  pitchName: midiToName,
  onGhostsGone: () => resetVisualState(),
});
const paintSong = createDefaultPainter(() => visualMode);
const defaultPainter = editDiff.wrap((ctx, time, haps, drawTime) => {
  paintSong(ctx, time, haps, drawTime);
  if (harmony.enabled) drawToneMarks(ctx, stageHits.shapes(), (hap) => harmony.toneOf(hap)?.tone, labelColumn.width * (window.devicePixelRatio || 1));
});

/** For panels that write into the code at the cursor. */
const insertHost = {
  ...host,
  getCaret: () => editorRef?.editor.state.selection.main.head ?? 0,
  apply: ({ changes, select }: Plan) => {
    editorRef?.editor.dispatch({ changes, selection: { anchor: select.from, head: select.to }, scrollIntoView: true, userEvent: 'input.sound' });
    localStorage.setItem(STORAGE_CODE, host.getCode());
    rerun();
  },
};

/** For playing snippets outside the song. */
const snippetHost = {
  run: async (code: string) => {
    await scopeReady;
    return (await core.evaluate(code, transpiler)).pattern;
  },
  audioTime: () => getAudioContext().currentTime,
  startAudio: async () => {
    ensureMaster();
    await Promise.all([initAudio(), getAudioContext().resume()]);
  },
  playHap: (hap: any, at: number, cps: number) => {
    // superdough writes to the value it is given, and previews replay their events.
    superdough({ ...hap.value }, at, hap.duration / cps, cps, hap.whole.begin.valueOf()).catch((e) => console.warn('snippet preview', e));
  },
};

const sounds = loadLater(
  async () => new (await import('./sounds')).SoundBrowser({ ...insertHost, getKey: () => songKey.picked ?? undefined }),
);

let chordPanel: ChordPanel | undefined;
const chords = loadLater(async () => {
  const [{ ChordPanel }, { loadSoundsOf }] = await Promise.all([import('./chords'), import('./sounds/preview')]);
  return (chordPanel = new ChordPanel(
    {
      ...insertHost,
      ...snippetHost,
      load: loadSoundsOf,
      setLevel: setOrbitLevel,
      quiet: (keys) => layerPanel.hush(keys),
    },
    songKey,
  ));
});

// ---- the shaper: one layer's envelope, filter and effects as pictures to drag

let shaper: ShaperPanel | undefined;
const shape = loadLater(async () => {
  const [{ ShaperPanel }, { loadSoundsOf }] = await Promise.all([import('./shaper'), import('./sounds/preview')]);
  return (shaper = new ShaperPanel({
    ...insertHost,
    ...snippetHost,
    // The tab can only be opened once the editor and its number dragging exist.
    live: scrub!.live,
    mark: (pos) => scrub!.mark(pos),
    select: (from, to) => {
      editor.editor.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      focusUnlessTouch(editor.editor);
    },
    mayPlay: () => !share?.isUnplayed,
    colorAt: (code, offset) => {
      const track = layerPanel.trackAt(code, offset);
      return track ? trackColor(track) : undefined;
    },
    soundType: (name) => soundMap.get()[name.toLowerCase()]?.data?.type,
    events: () => lastPreview,
    layerKeyOf: (hap) => layerPanel.trackOf(hap)?.key,
    load: loadSoundsOf,
    setLevel: setOrbitLevel,
    quiet: (keys) => layerPanel.hush(keys),
  }));
});

let lastPreview: Hap[] = [];
/** The song as written, before mute, solo and the visuals. */
let lastPattern: any;
const drawGaps = new GapFiller(DRAW_TIME[1]);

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
    const preview = (lastPreview = previewHaps(pattern));
    preloadHaps(preview);
    // Mute/solo filters events but keeps painters, which travel in the query state.
    const unmuted = (lastPattern = pattern);
    pattern = layerPanel.editPattern(pattern, preview);
    // After the layer panel, which gives new layers the colours the map asks for.
    songMap.setPattern(unmuted);
    resetVisualState(preview);
    harmony.listen(preview);
    stageMode?.assignRoles(preview);
    return pattern.getPainters().length ? pattern : pattern.onPaint(defaultPainter);
  },
  onDraw: (haps, time, painters) => {
    if (editor.repl.scheduler.started) drawGaps.fill(haps, time, (editor.repl.scheduler as any).pattern);
    stageMode?.feed(haps, time);
    shaper?.feed(haps, time);
    if (stageMode?.active) return;
    drawContext.clearRect(0, 0, canvas.width, canvas.height);
    for (const paint of painters) paint(drawContext, time, haps, DRAW_TIME);
  },
  onUpdateState,
  beforeEval: (bag) => {
    ensureMaster();
    layerPanel.prepare(bag.code);
    songMap.prepare(bag.code);
    layerPanel.tagLabels(core.Pattern.prototype);
    quests.beforeEval();
  },
  afterEval: (bag) => {
    codeLink.setLocations(bag.meta?.miniLocations);
    soundColors.setPattern(bag.code, bag.pattern);
    // Mid-drag values aren't takes; the value you let go on is.
    if (!scrub?.active) takes.afterEval(bag);
    void quests.afterEval(bag);
    editDiff.afterEval(bag);
    share?.afterEval();
    showMissing();
    if (!scrub?.active) checkRun({ code: bag.code, pattern: lastPattern });
  },
  onToggle: (started) => {
    if (!started) codeLink.clearPlaying();
    recorder.onToggle(started);
    quests.onToggle(started);
  },
});
editorRef = editor;

/** Whether the last run was meant to be heard, or only checked. */
let wantedPlay = true;
const evaluate = editor.evaluate.bind(editor);
editor.evaluate = async (autostart = true) => {
  wantedPlay = autostart;
  if (editor.code) return evaluate(autostart);
  await editor.stop();
  setStatus('There is no code to play. Write some, or pick ✦ New song.');
};
songKey.refresh(editor.code);
setInterval(() => songKey.refresh(editor.code), 300);
if (opened && 'song' in opened) {
  quests.songReplaced(true);
  songKey.songReplaced();
}
// Narrow screens, and pages zoomed in to read them: wrap long lines instead of making people scroll sideways.
const wrapLines = () => editor.changeSetting('isLineWrappingEnabled', isTouch || !!phoneLayout?.matches);
wrapLines();
phoneLayout?.addEventListener('change', wrapLines);
describeEditor(editor.editor);
if (isTouch) {
  editor.changeSetting('fontSize', 16);
  $('stage-hint-text').textContent = 'Tap ▶ Play to start';
}

// ---- code-to-sound linking: sounding code glows, notes point back to their code

const codeLink: CodeLink = new CodeLink(editor.editor, {
  colorOf: (hap) => hapColor(hap as unknown as Hap),
  onFocusChange: (label) => {
    stageHover.showFocus(label);
    stageMode?.showFocus(label);
  },
});
// Replace Strudel's own outline highlight with ours, which uses each sound's colour.
editor.highlight = (haps) => codeLink.highlight(haps as unknown as LinkHap[]);
connectStageLink({
  emphasis: (hap) => (editDiff.isGhost(hap) ? 'dim' : codeLink.emphasis(hap)),
  focusAge: () => codeLink.focusAge(),
});

function hapLabel(hap: LinkHap): string {
  const name = soundLabel(hap as unknown as Hap);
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

// ---- timeline: the sections written in the code, to see and to change

let timelineRun: number | undefined;
const songMap: SongMap = new SongMap(editor.editor, {
  now: host.now,
  cps: host.cps,
  isPlaying: host.isPlaying,
  getCode: () => editor.editor.state.doc.toString(),
  colorOf: (hap) => hapColor(hap),
  nameOf: trackName,
  colorAt: (code, offset) => {
    const track = layerPanel.trackAt(code, offset);
    return track && trackColor(track);
  },
  apply: (changes) => {
    editor.editor.dispatch({ changes, userEvent: 'input.timeline' });
    localStorage.setItem(STORAGE_CODE, host.getCode());
    // Several cells are often switched in a row; play them together, as one take.
    clearTimeout(timelineRun);
    timelineRun = window.setTimeout(rerun, 400);
  },
  playFrom: (bar) => {
    const { scheduler } = editor.repl as any;
    const started = scheduler.started;
    if (!started && share?.isUnplayed) return;
    seekTo(scheduler, editor.drawer as any, bar);
    if (started) return;
    void editor.evaluate().finally(() => {
      // Code that doesn't run must not leave the next Play starting mid-song.
      if (!scheduler.started) seekTo(scheduler, editor.drawer as any, 0);
    });
  },
});
$('layers').before(songMap.root);
if (rescued) songMap.say(rescued);

// ---- stage mode: a fullscreen view where every layer plays its own visual

let stageMode: StageMode | undefined;
const loadStageMode = loadLater(async () => {
  const { StageMode } = await import('./stagemode');
  stageMode = new StageMode({
    layers: layerPanel,
    harmony,
    link: codeLink,
    cps: () => editor.repl.scheduler.cps,
    isPlaying: () => editor.repl.scheduler.started,
    play: () => void editor.evaluate(),
    mustWaitForPlay: () => !!share?.isUnplayed,
    stop: () => void editor.stop(),
    colorOf: (hap) => hapColor(hap),
    soundOf: trackName,
    labelOf: hapLabel,
    view: editor.editor,
    recordButton: recorder.buttonForStage(() => stageMode!),
    onExit: () => recorder.stageLeft(),
    section: (time) => songMap.sectionAt(time),
    statusEl,
  });
  // The song that is already running was read before stage mode existed.
  stageMode.assignRoles(lastPreview);
  return stageMode;
});
$('stage-mode').addEventListener('click', () => loadStageMode().then((stage) => stage.enter(), loadFailed));

// ---- number scrubbing: drag a number in the code to hear it change

scrub = new NumberScrub(editor.editor, {
  isPlaying: mayRerun,
  preview: () => editor.repl.evaluate(editor.code),
  commit: () => {
    localStorage.setItem(STORAGE_CODE, editor.code);
    rerun();
  },
  onLayer: (key) => layerPanel.setTweaked(key),
});

// ---- dock tabs: one tool at a time, or none, which leaves the space to the visuals

/** The open tool, or '' when the user closed it. */
const STORAGE_TAB = 'smm:tool';
const dockEl = $<HTMLDivElement>('dock');
const dockBody = $<HTMLDivElement>('dock-body');
/** What to do when the tab of a part that loads later is opened. */
const fillPanel = new Map<HTMLElement, () => void>();
function later(load: () => Promise<{ root: HTMLElement }>): HTMLElement {
  const slot = document.createElement('div');
  slot.style.display = 'contents';
  fillPanel.set(slot, () => void load().then((part) => slot.replaceChildren(part.root), loadFailed));
  return slot;
}
const panels: Record<string, HTMLElement> = {
  quests: quests.root,
  chords: later(chords),
  shape: later(shape),
  jam: jam.root,
  takes: takes.root,
  sounds: later(sounds),
};
const tabs = [...dockEl.querySelectorAll<HTMLButtonElement>('[data-tab]')];
const workspace = document.querySelector<HTMLElement>('.workspace')!;
let openTab = '';

/** The extra tools that have a tab. Newcomers start without any; opening one from the guide or a link adds it. */
const STORAGE_TOOLS = 'smm:tools';
const allTools = $<HTMLButtonElement>('all-tools');
const extraTabs = tabs.filter((t) => 'extra' in t.dataset);
const extraTools = extraTabs.map((t) => t.dataset.tab!);
const savedTools = localStorage.getItem(STORAGE_TOOLS)?.split(' ') ?? (returning ? extraTools : []);
const tabsChanged = arrowTabs(tabs);
function showTools(names: string[]) {
  for (const t of extraTabs) t.hidden = !names.includes(t.dataset.tab!);
  const all = extraTabs.every((t) => !t.hidden);
  allTools.textContent = all ? 'Fewer' : 'All tools';
  allTools.title = all ? 'Keep only the tools you need to begin with' : 'Show every tool this app has';
  localStorage.setItem(STORAGE_TOOLS, names.join(' '));
  tabsChanged();
}
const shownTools = () => extraTabs.filter((t) => !t.hidden).map((t) => t.dataset.tab!);
allTools.addEventListener('click', () => {
  const all = shownTools().length === extraTools.length;
  // The open tool keeps its tab.
  showTools(extraTools.filter((name) => !all || name === openTab));
});
showTools(savedTools);

const questHint = $('stage-hint-quests');
/** An open quest gets more room. Beginners find the quests on the empty stage, until they have done one or have them open. */
updateQuestState = () => {
  dockEl.classList.toggle('in-quest', openTab === 'quests' && quests.isOpen);
  questHint.hidden = openTab === 'quests' || quests.isOpen || quests.progress.done > 0;
};
questHint.querySelector('button')!.addEventListener('click', () => {
  showTab('quests');
  quests.start();
});
function collapseDock() {
  dockEl.classList.add('collapsed');
  dockBody.replaceChildren();
  for (const t of tabs) t.setAttribute('aria-selected', 'false');
  tabsChanged();
  updateQuestState();
}
function closeTool() {
  openTab = '';
  localStorage.setItem(STORAGE_TAB, '');
  collapseDock();
}
function showTab(name: string) {
  if (!panels[name]) name = 'quests';
  openTab = name;
  localStorage.setItem(STORAGE_TAB, name);
  if (extraTools.includes(name) && !shownTools().includes(name)) showTools([...shownTools(), name]);
  dockEl.classList.remove('collapsed');
  dockBody.replaceChildren(panels[name]);
  fillPanel.get(panels[name])?.();
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  dockBody.setAttribute('aria-labelledby', tabs.find((t) => t.dataset.tab === name)!.id);
  tabsChanged();
  updateQuestState();
}
for (const t of tabs) {
  t.addEventListener('click', () => {
    // A second click gives the visuals their space back.
    if (t.dataset.tab === openTab) closeTool();
    else showTab(t.dataset.tab!);
  });
}
$('dock-collapse').addEventListener('click', () => {
  const tab = tabs.find((t) => t.dataset.tab === openTab);
  closeTool();
  tab?.focus();
});
const lastTool = localStorage.getItem(STORAGE_TAB) ?? (quests.isOpen ? 'quests' : '');
if (panels[lastTool]) showTab(lastTool);
else collapseDock();

// ---- dividers: how much room the code and the open tool get

workspace.append(
  new Splitter({
    area: workspace,
    axis: 'x',
    variable: '--code-width',
    storageKey: 'smm:code-width',
    label: 'Width of the code',
    range: { min: 28, max: 70 },
  }).root,
);
dockEl.prepend(
  new Splitter({
    area: document.querySelector<HTMLElement>('.stage-pane')!,
    axis: 'y',
    variable: '--tool-height',
    storageKey: 'smm:tool-height',
    label: 'Height of the open tool',
    range: { min: 25, max: 70 },
  }).root,
);

guide.setActive(!quests.isOpen);

// ---- rhythm x-ray: how the "quoted pattern" at the cursor splits the loop

const soundColors = new SoundColors({
  colorOf: (hap) => hapColor(hap as Hap),
  guessColor: (guess, code, at) => {
    const track = layerPanel.trackAt(code, at);
    if (!guess) return track && trackColor(track);
    return hapColor({ value: guess } as Hap, 62, track);
  },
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

const conceptCards = loadLater(async () => new (await import('./concepts')).ConceptCards(editor.editor, {
  ...snippetHost,
  apply: insertHost.apply,
  ready: scopeReady,
  isPlaying: () => editor.repl.scheduler.started,
  // Its examples aren't part of the song, so they have no layer.
  colorOf: (hap) => soundColor(hap),
  nameOf: trackName,
  midiOf: (hap) => valueToMidi(hap.value),
}));

// Any part of the app can link to a function's card with data-card="lpf" on a button.
document.addEventListener('click', (e) => {
  const link = (e.target as Element).closest?.<HTMLElement>('[data-card]');
  if (link) void conceptCards().then((c) => c.show(link.dataset.card!, link), loadFailed);
});

// ---- phones: the More menu, and a row of pattern symbols while the keyboard is up

new MoreMenu($<HTMLButtonElement>('more'), $('more-menu'));
if (isTouch) {
  new SymbolKeys($('symbols'), editor.editor);
  fitAboveKeyboard(editor.editor);
}

// Save as you type, but not on every keystroke.
let saveTimer: number | undefined;
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  localStorage.setItem(STORAGE_CODE, editor.code);
};
const saveSoon = () => {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(save, 400);
};
// A phone may close an app it has put in the background without another word.
document.addEventListener('visibilitychange', () => document.hidden && saveTimer !== undefined && save());
$('editor').addEventListener('keyup', saveSoon);
// Phone keyboards don't reliably send keyup, and the symbol row never does.
if (isTouch) $('editor').addEventListener('input', saveSoon);
$('symbols').addEventListener('click', saveSoon);

// ---- controls

playBtn.addEventListener('click', () => {
  if (isTouch) editor.editor.contentDOM.blur(); // puts the keyboard away, so the result can be seen
  void editor.evaluate();
});
stopBtn.addEventListener('click', () => editor.stop());

// ---- share links and recording

share = new Share(
  {
    ...songHost,
    setSharedCode: (code) => openSong(code, true),
    stop: () => void editor.stop(),
    getView: () => visualMode,
    setView: (view) => {
      if (!visualModes.some((m) => m.id === view)) return;
      visualSelect.value = view;
      visualSelect.dispatchEvent(new Event('change'));
    },
  },
  $<HTMLButtonElement>('share'),
  document.querySelector<HTMLElement>('.editor-pane')!,
  opened,
);
const recorder = new Recorder(
  {
    isPlaying: host.isPlaying,
    play: () => editor.evaluate(),
    mustWaitForPlay: () => !!share?.isUnplayed,
    songName: () => share?.songName ?? '',
  },
  $<HTMLButtonElement>('record'),
);

// ---- offline: sounds that can't be loaded, new versions, installing

const appNotes = new AppNotes({
  blocked: () => (recorder.holdsWork ? 'Finish or download your recording first, then switch.' : undefined),
  save,
});

function showMissing() {
  const machines = Object.keys(machineMap);
  const names = soundsIn(missingFiles())
    .filter((name) => isUsedIn(host.getCode(), name))
    .map((name) => (machines.find((m) => m.toLowerCase() === name) ?? name).replace(/^([A-Z]\w*)_/, '$1 '));
  appNotes.showMissing(names.length ? missingText(names, navigator.onLine) : null);
}
onMissingChange(showMissing);
addEventListener('online', showMissing);
addEventListener('offline', showMissing);

offerInstall($<HTMLButtonElement>('install'));

// ---- starter songs: a genre skeleton instead of a blank page

const starterPicker = new StarterPicker({
  ...songHost,
  ready: scopeReady,
  startQuests: () => {
    showTab('quests');
    if (quests.progress.done < quests.progress.total) quests.start();
  },
  questProgress: () => quests.progress,
  earlierSongs: () => shelf.songs(),
});
$('new-song').addEventListener('click', () => starterPicker.open());
// First visit (nothing saved; a shared link was saved above): offer a starter right away.
if (!localStorage.getItem(STORAGE_CODE) && !opened) starterPicker.open(true);

// ---- parts that load after the app is usable, so they don't hold it up

/** Fetch what isn't needed to start playing, once there is a quiet moment. */
function loadExtras() {
  const idle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200));
  for (const load of [loadMistakes, conceptCards, loadStageMode, chords, shape, sounds]) {
    idle(() => void load().catch((e) => console.warn('a part of the app failed to load', e)));
  }
  // Last, because storing the app for offline use downloads all of it.
  idle(
    () =>
      void startVersions({
        // A shared song nobody has played yet comes with a banner that a reload would lose.
        mayReload: () => !host.isPlaying() && !share?.isUnplayed && !recorder.holdsWork,
        onReady: () => appNotes.showNewVersion(),
      }).catch((e) => console.warn('offline support failed to start', e)),
  );
}

/** Something was opened that couldn't be fetched, e.g. offline or right after a new release. */
function loadFailed(e: unknown) {
  console.warn(e);
  setStatus('That part of the app could not load. Reload the page to try again.', 'error');
}

// Escape hatch for debugging in the console.
Object.assign(window, { strudelEditor: editor });
Object.defineProperty(window, 'stageMode', { get: () => stageMode });
