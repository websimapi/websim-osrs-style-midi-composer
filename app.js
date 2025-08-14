import * as Tone from "tone";
import Soundfont from "soundfont-player";

/* Minimal state */
const ui = {
  playPause: document.getElementById("playPause"),
  tempo: document.getElementById("tempo"),
  tempoVal: document.getElementById("tempoVal"),
  volume: document.getElementById("volume"),
  themeSelect: document.getElementById("themeSelect"),
  mutes: [...document.querySelectorAll(".mute")]
};

const ac = Tone.getContext().rawContext;
const master = new Tone.Gain().toDestination();
const masterVol = new Tone.Volume(-6).connect(master);

/* GM instrument configs per role */
const GM = {
  // Program numbers in comments
  melody: { town: { name: "flute", program: 73 }, wilderness: { name: "oboe", program: 68 }, comedic: { name: "clarinet", program: 71 } },
  counter: { town: { name: "pizzicato_strings", program: 45 }, wilderness: { name: "harp", program: 46 }, comedic: { name: "pizzicato_strings", program: 45 } },
  pad: { town: { name: "string_ensemble_1", program: 48 }, wilderness: { name: "church_organ", program: 19 }, comedic: { name: "string_ensemble_2", program: 49 } },
  bass: { town: { name: "cello", program: 42 }, wilderness: { name: "contrabass", program: 43 }, comedic: { name: "bassoon", program: 70 } },
  perc: { kit: "fluidR3_GM" } // Channel 10 drums from the soundfont kit
};

const instruments = {
  melody: null, counter: null, pad: null, bass: null, perc: null
};

const state = {
  theme: "town",
  tempo: 100,
  volume: -6,
  muted: { melody: false, counter: false, pad: false, bass: false, perc: false },
  loaded: false,
  loopBars: 32 // 32 bars ~ 2–3 minutes at 100 BPM with sparse rhythms
};

/* Utility */
const wait = ms => new Promise(res => setTimeout(res, ms));
const rand = (min, max) => Math.random() * (max - min) + min;

/* Humanization settings */
const HUMANIZE_SEC = 0.01; // ±10ms
const VEL = (base, d = 10) => Math.max(30, Math.min(127, Math.round(base + rand(-d, d))));

/* Note conversion helpers */
const NOTE_TO_MIDI = (note) => {
  // e.g., "C4", "D#3"
  const map = { C:0, "C#":1, Db:1, D:2, "D#":3, Eb:3, E:4, F:5, "F#":6, Gb:6, G:7, "G#":8, Ab:8, A:9, "A#":10, Bb:10, B:11 };
  const m = note.match(/^([A-G][b#]?)(-?\d)$/);
  if (!m) throw new Error("Bad note: " + note);
  return 12 + (parseInt(m[2]) + 1) * 12 + map[m[1]];
};

/* Themes: Each returns an array of track events with time in Bars:Beats:Sixteenths */
function buildTownTheme() {
  // D Mixolydian (D E F# G A B C)
  const scale = ["D4","E4","F#4","G4","A4","B4","C5","D5","E5","F#5","G5","A5"];
  const bassScale = ["D2","A1","G1","C2","B1"];
  const melodyPhrases = [
    ["D5","E5","F#5","G5","A5","G5","F#5","E5"],
    ["F#5","G5","A5","B5","A5","G5","F#5","E5"],
    ["G5","A5","B5","A5","G5","F#5","E5","D5"],
    ["A5","B5","C5","B5","A5","G5","F#5","E5"]
  ];
  const bars = state.loopBars;
  const events = { melody: [], counter: [], pad: [], bass: [], perc: [] };

  // Melody (flute): mostly eighths, rests between phrases
  let bar = 0;
  for (let p = 0; bar < bars; p++) {
    const phrase = melodyPhrases[p % melodyPhrases.length];
    for (let i = 0; i < phrase.length && bar < bars; i++) {
      const time = `${bar}:${i%4>=0? (i%8<4? (i%4) : (i%4)) : 0}:${(i*2)%8>=0? (i*2)%8 : 0}`;
      events.melody.push({ note: phrase[i], time, dur: "0:2", vel: VEL(98) });
    }
    bar += 2; // leave space between phrases
  }

  // Countermelody (pizz): offbeats and fills
  for (let b = 0; b < bars; b++) {
    const pattern = (b % 4 === 2) ? ["A4","C5","B4","G4"] : ["F#4","A4","G4","E4"];
    for (let s = 0; s < 4; s++) {
      const note = pattern[s % pattern.length];
      events.counter.push({ note, time: `${b}:${s}:2`, dur: "0:1", vel: VEL(70,8) });
    }
  }

  // Pad (strings): sustained whole notes following I-bVII-IV-bVII
  const padProg = [["D4","A3","D3"], ["C4","G3","C3"], ["G3","D3","G2"], ["C4","G3","C3"]];
  for (let b = 0; b < bars; b++) {
    const chord = padProg[Math.floor(b/2) % padProg.length];
    chord.forEach(n => events.pad.push({ note: n, time: `${b}:0:0`, dur: "1:0", vel: VEL(58,6) }));
  }

  // Bass: stepwise and arpeggio mix
  for (let b = 0; b < bars; b++) {
    const root = ["D2","C2","G1","C2"][Math.floor(b/2) % 4];
    const arp = [root, "A1", root, "F#1"];
    for (let s = 0; s < 4; s++) {
      events.bass.push({ note: arp[s], time: `${b}:${s}:0`, dur: "0:2", vel: VEL(80,10) });
    }
  }

  // Perc: light woodblock on 2 & 4, triangle shimmer occasionally
  for (let b = 0; b < bars; b++) {
    events.perc.push({ midi: 76, time: `${b}:1:0`, dur: "0:1", vel: VEL(50,6) }); // Woodblock
    events.perc.push({ midi: 76, time: `${b}:3:0`, dur: "0:1", vel: VEL(50,6) });
    if (b % 8 === 4) {
      events.perc.push({ midi: 81, time: `${b}:0:3`, dur: "0:1", vel: VEL(60,8) }); // Open triangle
    }
  }

  return events;
}

function buildWildernessTheme() {
  // A Dorian (A B C D E F# G)
  const bars = state.loopBars;
  const events = { melody: [], counter: [], pad: [], bass: [], perc: [] };

  // Melody (oboe): more sparse, minor/haunting
  const cell = ["A4","C5","D5","E5","F#5","E5","D5","C5"];
  for (let b = 0; b < bars; b += 4) {
    for (let i = 0; i < cell.length; i++) {
      const tBar = b + Math.floor(i/4);
      const beat = i % 4;
      events.melody.push({ note: cell[i], time: `${tBar}:${beat}:0`, dur: "0:3", vel: VEL(92,9) });
    }
  }

  // Counter (harp): arpeggios filling spaces
  const arpRoots = ["A3","G3","D3","E3"];
  for (let b = 0; b < bars; b++) {
    const root = arpRoots[Math.floor(b/2) % arpRoots.length];
    const arp = [root, "C4", "E4", "A4"];
    for (let s = 0; s < 4; s++) {
      events.counter.push({ note: arp[s], time: `${b}:${s}:2`, dur: "0:2", vel: VEL(66,8) });
    }
  }

  // Pad (organ): long sustains
  const padProg = [["A3","E3","A2"], ["G3","D3","G2"], ["D3","A2","D2"], ["E3","B2","E2"]];
  for (let b = 0; b < bars; b++) {
    const chord = padProg[Math.floor(b/4) % padProg.length];
    chord.forEach(n => events.pad.push({ note: n, time: `${b}:0:0`, dur: "2:0", vel: VEL(54,6) }));
  }

  // Bass (contrabass): steady steps and occasional octave dips
  const bassLine = ["A2","G2","F#2","E2","D2","E2","G2","A2"];
  for (let b = 0; b < bars; b++) {
    const n = bassLine[b % bassLine.length];
    for (let s = 0; s < 2; s++) {
      events.bass.push({ note: n, time: `${b}:${s*2}:0`, dur: "0:3", vel: VEL(78,10) });
    }
  }

  // Perc: very sparse — timpani roll at starts, triangle taps
  for (let b = 0; b < bars; b++) {
    if (b % 8 === 0) events.perc.push({ midi: 47, time: `${b}:0:0`, dur: "0:3", vel: VEL(70,8) }); // Low tom as proxy for timpani
    if (b % 4 === 2) events.perc.push({ midi: 81, time: `${b}:3:0`, dur: "0:1", vel: VEL(52,6) }); // Triangle
  }

  return events;
}

function buildComedicTheme() {
  // C Mixolydian (C D E F G A Bb)
  const bars = state.loopBars;
  const events = { melody: [], counter: [], pad: [], bass: [], perc: [] };

  // Melody (clarinet): cheeky leaps with chromatic neighbors
  const phrase = ["E5","F5","G5","Gb5","G5","Bb5","A5","G5","E5","F5","G5","E5"];
  for (let b = 0; b < bars; b += 4) {
    for (let i = 0; i < phrase.length; i++) {
      const tBar = b + Math.floor((i%8)/4);
      const beat = (i % 4);
      events.melody.push({ note: phrase[i], time: `${tBar}:${beat}:2`, dur: "0:2", vel: VEL(100,12) });
    }
  }

  // Counter (pizz): bouncy offbeats, grace fills
  for (let b = 0; b < bars; b++) {
    const pat = ["C5","E5","D5","F5"];
    for (let s = 0; s < 4; s++) {
      events.counter.push({ note: pat[s], time: `${b}:${s}:2`, dur: "0:1", vel: VEL(72,10) });
    }
  }

  // Pad (strings2): light sustains
  const padProg = [["C4","G3"],["Bb3","F3"],["F3","C3"],["G3","D3"]];
  for (let b = 0; b < bars; b++) {
    const chord = padProg[Math.floor(b/2) % padProg.length];
    chord.forEach(n => events.pad.push({ note: n, time: `${b}:0:0`, dur: "1:0", vel: VEL(56,6) }));
  }

  // Bass (bassoon): walking with chromatic touches
  const walk = ["C2","E2","G2","A2","Bb1","A1","G1","E1"];
  for (let b = 0; b < bars; b++) {
    const n = walk[b % walk.length];
    events.bass.push({ note: n, time: `${b}:0:0`, dur: "0:3", vel: VEL(82,10) });
    events.bass.push({ note: n, time: `${b}:2:0`, dur: "0:3", vel: VEL(78,10) });
  }

  // Perc: woodblock clicks on offbeats, light snare brush proxy
  for (let b = 0; b < bars; b++) {
    events.perc.push({ midi: 76, time: `${b}:1:0`, dur: "0:1", vel: VEL(56,6) });
    events.perc.push({ midi: 76, time: `${b}:3:0`, dur: "0:1", vel: VEL(56,6) });
    if (b % 8 === 4) events.perc.push({ midi: 38, time: `${b}:2:2`, dur: "0:1", vel: VEL(48,6) }); // Acoustic Snare as light tap
  }

  return events;
}

/* Build events for selected theme */
const buildTheme = (name) => {
  if (name === "wilderness") return buildWildernessTheme();
  if (name === "comedic") return buildComedicTheme();
  return buildTownTheme();
};

/* Time utilities using Tone to seconds */
const timeToSec = (time) => Tone.Time(time).toSeconds();

/* Load GM instruments */
async function loadInstruments(theme) {
  const base = `https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM`;
  const melConf = GM.melody[theme];
  const ctrConf = GM.counter[theme];
  const padConf = GM.pad[theme];
  const basConf = GM.bass[theme];

  const opts = { gain: 0.9, soundfont: "FluidR3_GM", nameToUrl: (name, sf, format) => `${base}/${name}-${format}.js` };

  const [mel, ctr, pad, bas, kit] = await Promise.all([
    Soundfont.instrument(ac, melConf.name, opts),
    Soundfont.instrument(ac, ctrConf.name, opts),
    Soundfont.instrument(ac, padConf.name, opts),
    Soundfont.instrument(ac, basConf.name, opts),
    Soundfont.instrument(ac, "synth_drum", opts) // dummy to warm cache
  ]);

  instruments.melody = mel;
  instruments.counter = ctr;
  instruments.pad = pad;
  instruments.bass = bas;

  // Perc uses drum notes directly; we can use the "percussion" bank indirectly by mapping to GM drum pitches via "room_kit"
  instruments.perc = await Soundfont.instrument(ac, "room_kit", opts);
}

/* Scheduling */
let currentEvents = null;
const parts = {};
const partNames = ["melody", "counter", "pad", "bass", "perc"];

function clearParts() {
  partNames.forEach(name => {
    const p = parts[name];
    if (p) { p.dispose?.(); parts[name] = null; }
  });
}

function scheduleTheme(events) {
  clearParts();

  // Create parts and schedule with Tone.Transport
  partNames.forEach(name => {
    const evs = events[name];
    const p = new Tone.Part((time, ev) => {
      if (state.muted[name]) return;
      const when = time + rand(-HUMANIZE_SEC, HUMANIZE_SEC);
      if (name === "perc") {
        instruments.perc?.play(ev.midi, when, { gain: (ev.vel || 60) / 127, duration: timeToSec(ev.dur) });
      } else {
        instruments[name]?.play(ev.note, when, { gain: (ev.vel || 80) / 127, duration: timeToSec(ev.dur) });
      }
    }, evs.map(e => [e.time, e]));
    p.start(0);
    parts[name] = p;
  });

  Tone.Transport.loop = true;
  Tone.Transport.loopStart = 0;
  Tone.Transport.loopEnd = timeToSec(`${state.loopBars}:0:0`);
}

/* UI handlers */
ui.playPause.addEventListener("click", async () => {
  if (!state.loaded) {
    await Tone.start();
    await ac.resume();
    ui.playPause.disabled = true;
    ui.playPause.textContent = "Loading...";
    Tone.Destination.chain(masterVol, master);
    await loadInstruments(state.theme);
    currentEvents = buildTheme(state.theme);
    scheduleTheme(currentEvents);
    Tone.Transport.bpm.value = state.tempo;
    Tone.Transport.start("+0.05");
    state.loaded = true;
    ui.playPause.textContent = "Pause";
    ui.playPause.disabled = false;
    return;
  }
  if (Tone.Transport.state === "started") {
    Tone.Transport.pause();
    ui.playPause.textContent = "Play";
  } else {
    Tone.Transport.start("+0.02");
    ui.playPause.textContent = "Pause";
  }
});

ui.tempo.addEventListener("input", (e) => {
  state.tempo = parseInt(e.target.value, 10);
  ui.tempoVal.textContent = `${state.tempo} BPM`;
  Tone.Transport.bpm.rampTo(state.tempo, 0.1);
});

ui.volume.addEventListener("input", (e) => {
  state.volume = parseInt(e.target.value, 10);
  masterVol.volume.rampTo(state.volume, 0.1);
});

ui.themeSelect.addEventListener("change", async (e) => {
  const nextTheme = e.target.value;
  state.theme = nextTheme;
  const wasRunning = Tone.Transport.state === "started";
  const nextStart = Math.ceil(Tone.Transport.seconds / Tone.Time("1:0").toSeconds()) * Tone.Time("1:0").toSeconds() + 0.05;

  if (wasRunning) {
    Tone.Transport.pause(nextStart - 0.02);
  }
  ui.playPause.disabled = true;
  ui.playPause.textContent = "Loading...";

  await loadInstruments(state.theme);
  currentEvents = buildTheme(state.theme);
  scheduleTheme(currentEvents);

  Tone.Transport.bpm.value = state.tempo;
  if (wasRunning) {
    Tone.Transport.start(nextStart);
    ui.playPause.textContent = "Pause";
  } else {
    ui.playPause.textContent = "Play";
  }
  ui.playPause.disabled = false;
});

ui.mutes.forEach(btn => {
  btn.addEventListener("click", () => {
    const track = btn.getAttribute("data-track");
    state.muted[track] = !state.muted[track];
    btn.classList.toggle("active", state.muted[track]);
  });
});

/* Initial UI text */
ui.tempoVal.textContent = `${state.tempo} BPM`;