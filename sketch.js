// Upload a GIF or MP4 to replace webcam as source
// Converted from RGB → HSB with toggleable Hue, Saturation, Brightness

let ANALYZE_W = 260, ANALYZE_H = 220;
let srcMedia;
let scaleSelect;
let isPaused = false;
let pauseButton;

// Frame queue
let frameQ = [];
const MAX_QUEUE_MS = 1200;

// UI
let thresholdSlider;
let toggleH, toggleS, toggleB;

// Scale dictionaries: degrees relative to the octave base (0–11)
const SCALES = {
  "Major":            [0, 2, 4, 5, 7, 9, 11],
  "Minor":            [0, 2, 3, 5, 7, 8, 10],
  "Major Pentatonic": [0, 2, 4, 7, 9],
  "Minor Pentatonic": [0, 3, 5, 7, 10],
  "Blues":            [0, 3, 5, 6, 7, 10],
  "Pentatonic":       [0, 2, 4, 7, 9], // legacy alias
};

let currentScale = "Major Pentatonic";

// Audio
const voices = { H: null, S: null, B: null };
let masterLimiter, masterGain, masterReverb;

// Buffers
let afterH, afterS, afterB;
let motionMaskH, motionMaskS, motionMaskB;

// Display note names
let lastNoteNames = { H: "—", S: "—", B: "—" };

// Channel enable flags
let channelEnabled = { H: true, S: true, B: true };

function setup() {
  const c = createCanvas(600, 400);
  c.position(0, 0);          // force absolute top-left
  c.style("display", "block");
  c.style("margin", "0");
  c.style("padding", "0");

  colorMode(HSB, 360, 100, 100);
  textFont("ui-sans-serif, system-ui");

  // Default: webcam
  srcMedia = createCapture(VIDEO);
  srcMedia.size(ANALYZE_W, ANALYZE_H);
  srcMedia.hide();

  // Buffers
  afterH = createImage(ANALYZE_W, ANALYZE_H);
  afterS = createImage(ANALYZE_W, ANALYZE_H);
  afterB = createImage(ANALYZE_W, ANALYZE_H);
  motionMaskH = createImage(ANALYZE_W, ANALYZE_H);
  motionMaskS = createImage(ANALYZE_W, ANALYZE_H);
  motionMaskB = createImage(ANALYZE_W, ANALYZE_H);

  // Audio setup
  masterLimiter = new Tone.Limiter(-1).toDestination();
  masterGain = new Tone.Gain(0.85).connect(masterLimiter);
  masterReverb = new Tone.Reverb({ decay: 2.8, wet: 0.18 }).connect(masterGain);

  voices.H = makeChannelVoice("sine");
  voices.S = makeChannelVoice("sine");
  voices.B = makeChannelVoice("sine");

  setupUI();
}

function setupUI() {
  createSpan("Threshold").style("color", "white").position(5, height + 15);
  thresholdSlider = createSlider(0, 0.5, 0.08, 0.005);
  thresholdSlider.position(80, height + 18);

  toggleH = createButton("🌈 Hue");
  toggleS = createButton("🫟 Sat");
  toggleB = createButton("✨ Bri");

  toggleH.position(230, height + 15);
  toggleS.position(300, height + 15);
  toggleB.position(365, height + 15);

  toggleH.mousePressed(() => toggleChannel("H", toggleH));
  toggleS.mousePressed(() => toggleChannel("S", toggleS));
  toggleB.mousePressed(() => toggleChannel("B", toggleB));

  // Scale selector
  scaleSelect = createSelect();
  scaleSelect.position(460, height + 18);

  Object.keys(SCALES).forEach(name => {
    if (name === "Pentatonic") return; // hide alias if you want
    scaleSelect.option(name);
  });

  scaleSelect.selected(currentScale);
  scaleSelect.changed(() => {
    currentScale = scaleSelect.value();
  });

  // Pause button
  pauseButton = createButton("Pause");
  pauseButton.position(540, height - 30);
  pauseButton.mousePressed(togglePause);
}

// NEW: toggleChannel implementation
function toggleChannel(ch, btn) {
  channelEnabled[ch] = !channelEnabled[ch];

  const label =
    ch === "H" ? "🌈 Hue" :
    ch === "S" ? "🫟 Sat" :
                 "✨ Bri";

  btn.html(label);
  btn.style("opacity", channelEnabled[ch] ? "1.0" : "0.3");

  // Optionally stop voice immediately when disabling
  if (!channelEnabled[ch] && voices[ch] && voices[ch].active) {
    stopVoice(ch);
  }
}

function draw() {
  background(0);

  // Always draw current video frame (or last frame if paused)
  image(srcMedia, 0, 0, width, height);

  if (isPaused) {
    push();
    fill(0, 180);
    noStroke();
    rect(0, 0, width, height);
    fill(255);
    textAlign(CENTER, CENTER);
    textSize(24);
    text("PAUSED", width / 2, height / 2);
    pop();
    return;
  }

  // Only process pixels if not paused
  srcMedia.loadPixels();
  if (srcMedia.pixels.length < 4) return;

  const now = millis();
  frameQ.push({ pixels: new Uint8ClampedArray(srcMedia.pixels), t: now });
  while (frameQ.length && now - frameQ[0].t > MAX_QUEUE_MS) frameQ.shift();
  if (!frameQ.length) return;

  const delayed = frameQ[0].pixels;

  buildChannel("H", delayed, afterH, motionMaskH);
  buildChannel("S", delayed, afterS, motionMaskS);
  buildChannel("B", delayed, afterB, motionMaskB);

  // Overlay layers
  image(afterH, 0, 0, width, height);
  blend(afterS, 0, 0, ANALYZE_W, ANALYZE_H, 0, 0, width, height, ADD);
  blend(afterB, 0, 0, ANALYZE_W, ANALYZE_H, 0, 0, width, height, ADD);
  blend(motionMaskH, 0, 0, ANALYZE_W, ANALYZE_H, 0, 0, width, height, ADD);
  blend(motionMaskS, 0, 0, ANALYZE_W, ANALYZE_H, 0, 0, width, height, ADD);
  blend(motionMaskB, 0, 0, ANALYZE_W, ANALYZE_H, 0, 0, width, height, ADD);

  if (channelEnabled.H) driveChannel("H", motionMaskH, 36, 60);
  else if (voices.H.active) stopVoice("H");

  if (channelEnabled.S) driveChannel("S", motionMaskS, 60, 72);
  else if (voices.S.active) stopVoice("S");

  if (channelEnabled.B) driveChannel("B", motionMaskB, 72, 96);
  else if (voices.B.active) stopVoice("B");

  drawHUD();
}

function stopVoice(ch) {
  const st = voices[ch];
  st.synth.triggerRelease();
  st.active = false;
  lastNoteNames[ch] = "—";
}

function buildChannel(ch, delayedPixels, outImg, motionImg) {
  outImg.loadPixels();
  motionImg.loadPixels();
  const thr = thresholdSlider.value() * 510;

  for (let i = 0; i < srcMedia.pixels.length; i += 4) {
    const r = srcMedia.pixels[i];
    const g = srcMedia.pixels[i + 1];
    const b = srcMedia.pixels[i + 2];

    const hsbNow = rgbToHSB(r, g, b);
    const hsbPrev = rgbToHSB(
      delayedPixels[i],
      delayedPixels[i + 1],
      delayedPixels[i + 2]
    );

    const diff =
      ch === "H"
        ? Math.abs(hsbNow.h - hsbPrev.h)
        : ch === "S"
        ? Math.abs(hsbNow.s - hsbPrev.s)
        : Math.abs(hsbNow.b - hsbPrev.b);

    // Afterimage tint
    if (ch === "H") {
      outImg.pixels[i] = map(hsbNow.h, 0, 360, 0, 255);
      outImg.pixels[i + 1] = 0;
      outImg.pixels[i + 2] = 0;
    } else if (ch === "S") {
      outImg.pixels[i] = 0;
      outImg.pixels[i + 1] = map(hsbNow.s, 0, 100, 0, 255);
      outImg.pixels[i + 2] = 0;
    } else {
      outImg.pixels[i] = 0;
      outImg.pixels[i + 1] = 0;
      outImg.pixels[i + 2] = map(hsbNow.b, 0, 100, 0, 255);
    }
    outImg.pixels[i + 3] = 40;

    // Motion highlight
    if (diff > thr) {
      motionImg.pixels[i]   = ch === "H" ? 255 : 80;
      motionImg.pixels[i+1] = ch === "S" ? 255 : 80;
      motionImg.pixels[i+2] = ch === "B" ? 255 : 80;
      motionImg.pixels[i+3] = 255;
    } else {
      motionImg.pixels[i+3] = 0;
    }
  }

  outImg.updatePixels();
  motionImg.updatePixels();
}

function rgbToHSB(r, g, b) {
  let c = color(r, g, b);
  return { h: hue(c), s: saturation(c), b: brightness(c) };
}

function channelStats(motionImg) {
  motionImg.loadPixels();
  let sumA = 0, sumX = 0, sumY = 0, maxA = 0;
  for (let y = 0; y < ANALYZE_H; y++) {
    for (let x = 0; x < ANALYZE_W; x++) {
      const idx = 4 * (y * ANALYZE_W + x) + 3;
      const a = motionImg.pixels[idx] || 0;
      if (a > 0) {
        sumA += a;
        sumX += x * a;
        sumY += y * a;
        if (a > maxA) maxA = a;
      }
    }
  }
  if (!sumA) return { active: false };
  return { active: true, cx: sumX / sumA, cy: sumY / sumA, strength: maxA / 255 };
}

function driveChannel(ch, motionImg, minMidi, maxMidi) {
  const st = voices[ch];
  const stats = channelStats(motionImg);
  if (!stats.active) {
    if (st.active) stopVoice(ch);
    return;
  }

  const targetMidi = quantizeToScale(
    map(stats.cy, 0, ANALYZE_H - 1, maxMidi, minMidi),
    currentScale
  );
  const freq = Tone.Frequency(targetMidi, "midi").toFrequency();
  const vel = constrain(map(stats.strength, 0.05, 0.9, 0.2, 1), 0.2, 1);

  st.synth.triggerAttack(freq, undefined, vel);
  st.active = true;
  lastNoteNames[ch] = midiToName(targetMidi);
}

function drawHUD() {
  fill(255);
  textSize(14);
  text(
    `Notes → H: ${lastNoteNames.H} | S: ${lastNoteNames.S} | B: ${lastNoteNames.B}`,
    10,
    height - 20
  );
}

// ---- Audio helpers ----
function makeChannelVoice(oscType) {
  const filter = new Tone.Filter(1200, "lowpass");
  const revSend = new Tone.Gain(0.0).connect(masterReverb);
  const synth = new Tone.Synth({
    oscillator: { type: oscType },
    envelope: { attack: 0.02, decay: 0.25, sustain: 0.5, release: 0.35 },
  });
  synth.connect(filter).connect(masterGain);
  synth.connect(revSend);
  return { synth, filter, revSend, active: false };
}

function quantizeToScale(midi, scaleName) {
  const scale = SCALES[scaleName] || SCALES.Pentatonic;
  const base = Math.floor(midi / 12) * 12;
  let best = base + scale[0],
      bestDist = 1e9;
  for (let o = -1; o <= 1; o++) {
    for (const deg of scale) {
      const cand = base + deg + 12 * o;
      const d = Math.abs(cand - midi);
      if (d < bestDist) {
        best = cand;
        bestDist = d;
      }
    }
  }
  return best;
}

function midiToName(m) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return names[(m + 1200) % 12] + (Math.floor(m / 12) - 1);
}

function togglePause() {
  isPaused = !isPaused;

  if (isPaused) {
    pauseButton.html("Resume");

    if (srcMedia && srcMedia.pause) {
      srcMedia.pause();
    }

    ["H", "S", "B"].forEach(ch => {
      if (voices[ch] && voices[ch].active) {
        stopVoice(ch);
      }
    });
  } else {
    pauseButton.html("Pause");

    if (srcMedia && srcMedia.play) {
      srcMedia.play();
    }
  }
}
