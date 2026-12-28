#!/usr/bin/env node
/**
 * Silver Atrium Dream — Procedural Stereo 48kHz Ambient Cinema Score Synthesizer
 * Pure Node.js DSP (zero external dependencies).
 *
 * Composes and masters a 43.5-second stereo 48kHz WAV architectural dream score
 * tailored to the 5 choreographed shots of Silver Atrium Dream:
 *   0–9s   : High soul-glide through 60° pale-yellow sunbeams (Dbmaj9#11 bowed glass pad)
 *   9–18s  : Sun-split escalators & moving commuters (Abadd9/C + subtle felt kinetic pulse)
 *   18–27s : Mirror-polished vintage train & engraved names (Gbmaj9#11 deep heritage swell)
 *   27–35s : Folded-corner origami coffee bar & conversing patrons (Ebm9 warm lounge Rhodes/glass)
 *   35–43.5s: Intimate glide to the couple & two signature layered drinks (Db6/9 tender resolution)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE_RATE = 48000;

// Deterministic PRNG for repeatable lush unison phases and velvet room air
function createRng(seed = 20261219) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function midiToHz(midi) {
  // Slightly warm cinema concert pitch A4 = 438 Hz
  return 438.0 * Math.pow(2, (midi - 69) / 12);
}

function smoothEnvelope(t, start, attack, sustainEnd, release) {
  if (t <= start || t >= sustainEnd + release) return 0;
  if (t < start + attack) {
    const u = (t - start) / Math.max(1e-5, attack);
    return 0.5 - 0.5 * Math.cos(Math.PI * u);
  }
  if (t <= sustainEnd) return 1.0;
  const u = (t - sustainEnd) / Math.max(1e-5, release);
  return 0.5 + 0.5 * Math.cos(Math.PI * u);
}

/**
 * 8-line Householder Feedback Delay Network (FDN) Stereo Cathedral/Atrium Reverb
 */
class AtriumFDNReverb {
  constructor(sampleRate) {
    // Co-prime delay lengths in samples (~31ms to ~109ms)
    const lengthsMs = [31.7, 39.3, 47.9, 58.7, 71.3, 83.9, 96.7, 109.1];
    this.N = 8;
    this.buffers = lengthsMs.map((ms) => new Float64Array(Math.ceil((ms * sampleRate) / 1000) + 64));
    this.baseDelays = lengthsMs.map((ms) => (ms * sampleRate) / 1000);
    this.writeIdx = new Int32Array(this.N);
    this.lpState = new Float64Array(this.N);
    this.lfoPhase = lengthsMs.map((_, i) => (i * Math.PI * 2) / this.N);
    this.lfoInc = lengthsMs.map((_, i) => (2 * Math.PI * (0.17 + i * 0.043)) / sampleRate);
    // RT60 ~ 4.8 seconds architectural atrium decay
    this.feedback = 0.895;
    this.damp = 0.28; // warm HF absorption inside atrium
  }

  process(inL, inR, outPair) {
    const reads = new Float64Array(this.N);
    let sum = 0;

    for (let i = 0; i < this.N; i++) {
      const buf = this.buffers[i];
      const len = buf.length;
      this.lfoPhase[i] += this.lfoInc[i];
      const mod = Math.sin(this.lfoPhase[i]) * 7.5;
      const delay = this.baseDelays[i] + mod;

      let rPos = this.writeIdx[i] - delay;
      if (rPos < 0) rPos += len;
      const rIdx0 = rPos | 0;
      const frac = rPos - rIdx0;
      const rIdx1 = (rIdx0 + 1) % len;
      const delayed = buf[rIdx0] * (1 - frac) + buf[rIdx1] * frac;

      // One-pole warm damping filter
      this.lpState[i] = delayed * (1 - this.damp) + this.lpState[i] * this.damp;
      reads[i] = this.lpState[i];
      sum += reads[i];
    }

    // Householder matrix reflection: y_i = x_i - (2/N) * sum(x)
    const scale = (2.0 / this.N) * sum;
    let wetL = 0;
    let wetR = 0;

    for (let i = 0; i < this.N; i++) {
      const reflected = (reads[i] - scale) * this.feedback;
      const inputSig = (i & 1) === 0 ? inL : inR;
      const sign = i < 4 ? 1 : -1;
      const buf = this.buffers[i];
      buf[this.writeIdx[i]] = reflected + inputSig * 0.24 * sign;
      this.writeIdx[i] = (this.writeIdx[i] + 1) % buf.length;

      if ((i & 1) === 0) wetL += reads[i];
      else wetR += reads[i];
    }

    outPair[0] = wetL * 0.36;
    outPair[1] = wetR * 0.36;
  }
}

/**
 * Simple warm 2-pole State Variable Lowpass Filter (per channel)
 */
class WarmSVF {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.ic1eq = 0;
    this.ic2eq = 0;
  }
  process(v0, cutoffHz, res = 0.65) {
    const g = Math.tan((Math.PI * Math.min(cutoffHz, this.sr * 0.42)) / this.sr);
    const k = 2 - 2 * Math.min(0.92, Math.max(0.0, res * 0.5));
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = v0 - this.ic2eq;
    const v1 = a1 * this.ic1eq + a2 * v3;
    const v2 = this.ic2eq + a2 * this.ic1eq + a3 * v3;
    this.ic1eq = 2 * v1 - this.ic1eq;
    this.ic2eq = 2 * v2 - this.ic2eq;
    return v2;
  }
}

export function synthesizeDreamScore({
  durationSec = 43.5,
  outPath = null
} = {}) {
  const totalSamples = Math.floor(durationSec * SAMPLE_RATE);
  const dryL = new Float64Array(totalSamples);
  const dryR = new Float64Array(totalSamples);
  const sendL = new Float64Array(totalSamples);
  const sendR = new Float64Array(totalSamples);

  const rng = createRng(2049060);

  // -------------------------------------------------------------------------
  // 1. ARCHITECTURAL BOWED GLASS / CS-80 CHORD PROGRESSION (5 Cinema Shots)
  // -------------------------------------------------------------------------
  // Db = 61 (C#4), Eb = 63, F = 65, Gb = 66, G = 67, Ab = 68, Bb = 70, C = 72
  const chords = [
    {
      // Shot 1 (0–9.5s): Dbmaj9(#11) — High sunlit silver atrium descent
      start: 0.0,
      attack: 3.4,
      sustainEnd: 8.2,
      release: 3.6,
      notes: [37, 44, 53, 56, 60, 63, 67, 73],
      gain: 0.165,
      brightness: 1.05
    },
    {
      // Shot 2 (8.2–18.5s): Abadd9/C -> Bbm11 — 60° sun-split escalators
      start: 7.6,
      attack: 3.2,
      sustainEnd: 17.2,
      release: 3.5,
      notes: [36, 48, 55, 56, 60, 63, 68, 70],
      gain: 0.16,
      brightness: 1.0
    },
    {
      // Shot 3 (17.2–27.5s): Gbmaj9(#11) — Mirror-polished vintage train exhibit
      start: 16.6,
      attack: 3.2,
      sustainEnd: 26.2,
      release: 3.5,
      notes: [30, 42, 49, 54, 58, 60, 65, 68],
      gain: 0.17,
      brightness: 0.92
    },
    {
      // Shot 4 (26.2–35.2s): Ebm11 — Folded-corner origami coffee bar & patrons
      start: 25.6,
      attack: 3.0,
      sustainEnd: 34.4,
      release: 3.4,
      notes: [39, 46, 54, 58, 61, 65, 68],
      gain: 0.16,
      brightness: 0.98
    },
    {
      // Shot 5 (34.2–43.5s): Dbmaj9 / Db6/9 — The Dreamer, Boyfriend & Two Drinks
      start: 33.6,
      attack: 3.0,
      sustainEnd: durationSec - 3.6,
      release: 3.6,
      notes: [37, 44, 53, 58, 60, 63, 68, 75],
      gain: 0.175,
      brightness: 1.08
    }
  ];

  for (const chord of chords) {
    const startIdx = Math.max(0, Math.floor(chord.start * SAMPLE_RATE));
    const endIdx = Math.min(
      totalSamples,
      Math.ceil((chord.sustainEnd + chord.release) * SAMPLE_RATE)
    );

    for (let nIdx = 0; nIdx < chord.notes.length; nIdx++) {
      const midi = chord.notes[nIdx];
      const baseHz = midiToHz(midi);
      const isBass = midi < 46;
      const unisonCount = isBass ? 2 : 4;
      const noteWeight = isBass ? 1.18 : 0.72 / Math.sqrt(1 + nIdx * 0.35);

      for (let u = 0; u < unisonCount; u++) {
        const detuneCents = isBass
          ? (u === 0 ? -3.5 : 3.5)
          : (u - (unisonCount - 1) * 0.5) * 5.2 + (rng() - 0.5) * 1.6;
        const freq = baseHz * Math.pow(2, detuneCents / 1200);
        const pan = isBass
          ? (u === 0 ? -0.15 : 0.15)
          : Math.max(-0.88, Math.min(0.88, ((u / (unisonCount - 1)) * 2 - 1) * 0.78 + (rng() - 0.5) * 0.15));
        const gainL = Math.cos(((pan + 1) * Math.PI) / 4);
        const gainR = Math.sin(((pan + 1) * Math.PI) / 4);

        let phase1 = rng() * Math.PI * 2;
        let phase2 = rng() * Math.PI * 2;
        let phase3 = rng() * Math.PI * 2;
        let driftPhase = rng() * Math.PI * 2;
        const driftRate = (2 * Math.PI * (0.12 + rng() * 0.19)) / SAMPLE_RATE;
        const breathPhase0 = rng() * Math.PI * 2;
        const breathRate = (2 * Math.PI * (0.07 + rng() * 0.08)) / SAMPLE_RATE;

        // Harmonic balance: pure warm glass-pad (sine + soft octave + gentle fifth/3rd harmonic)
        const h2Amp = isBass ? 0.28 : 0.22 * chord.brightness;
        const h3Amp = isBass ? 0.10 : 0.085 * chord.brightness;
        const h4Amp = isBass ? 0.03 : 0.035 * chord.brightness;

        for (let i = startIdx; i < endIdx; i++) {
          const t = i / SAMPLE_RATE;
          const env = smoothEnvelope(t, chord.start, chord.attack, chord.sustainEnd, chord.release);
          if (env <= 0) continue;

          driftPhase += driftRate;
          const instFreq = freq * (1 + Math.sin(driftPhase) * 0.00085);
          const inc = (2 * Math.PI * instFreq) / SAMPLE_RATE;

          phase1 += inc;
          phase2 += inc * 2.0006;
          phase3 += inc * 3.0012;

          const breath = 0.78 + 0.22 * Math.sin(breathPhase0 + i * breathRate);
          const sig =
            (Math.sin(phase1) +
              h2Amp * breath * Math.sin(phase2) +
              h3Amp * env * Math.sin(phase3) +
              h4Amp * env * Math.sin(phase1 * 4.002)) *
            env *
            noteWeight *
            (chord.gain / unisonCount);

          dryL[i] += sig * gainL * 0.62;
          dryR[i] += sig * gainR * 0.62;
          sendL[i] += sig * gainL * 0.85;
          sendR[i] += sig * gainR * 0.85;
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. POETIC FELT-PIANO & GLASS HARMONIC MOTIFS (Across All 5 Dream Beats)
  // -------------------------------------------------------------------------
  // Sparse, luminous architectural melody notes (Ryuichi Sakamoto / Arrival aesthetic)
  const chimeEvents = [
    // Shot 1: Sunbeams & Central Glass Elevator
    { t: 1.8, midi: 68, amp: 0.085, dur: 5.2, pan: -0.32 }, // Ab4
    { t: 3.4, midi: 72, amp: 0.080, dur: 5.0, pan: 0.28 },  // C5
    { t: 5.3, midi: 75, amp: 0.075, dur: 5.4, pan: -0.18 }, // Eb5
    { t: 7.2, midi: 73, amp: 0.078, dur: 5.0, pan: 0.35 },  // Db5

    // Shot 2: Sun-Split Escalators
    { t: 9.8, midi: 68, amp: 0.078, dur: 4.8, pan: -0.42 }, // Ab4
    { t: 11.4, midi: 70, amp: 0.075, dur: 4.8, pan: 0.38 }, // Bb4
    { t: 13.5, midi: 75, amp: 0.072, dur: 5.2, pan: -0.22 },// Eb5
    { t: 15.8, midi: 72, amp: 0.074, dur: 4.8, pan: 0.26 }, // C5

    // Shot 3: Mirror-Polished Vintage Train & Engraved Names
    { t: 18.6, midi: 65, amp: 0.082, dur: 5.6, pan: -0.35 },// F4
    { t: 20.6, midi: 68, amp: 0.078, dur: 5.4, pan: 0.30 }, // Ab4
    { t: 22.8, midi: 73, amp: 0.080, dur: 5.6, pan: -0.15 },// Db5
    { t: 25.0, midi: 72, amp: 0.072, dur: 5.0, pan: 0.40 }, // C5

    // Shot 4: Folded-Corner Origami Coffee Bar
    { t: 27.6, midi: 66, amp: 0.082, dur: 5.0, pan: -0.28 },// Gb4
    { t: 29.4, midi: 70, amp: 0.078, dur: 5.0, pan: 0.32 }, // Bb4
    { t: 31.3, midi: 73, amp: 0.080, dur: 5.2, pan: -0.20 },// Db5
    { t: 33.2, midi: 77, amp: 0.068, dur: 5.2, pan: 0.25 }, // F5

    // Shot 5: Dreamer, Boyfriend & Two Signature Layered Drinks
    { t: 35.4, midi: 68, amp: 0.084, dur: 5.5, pan: -0.30 },// Ab4
    { t: 36.9, midi: 72, amp: 0.082, dur: 5.5, pan: 0.26 }, // C5
    { t: 38.5, midi: 75, amp: 0.078, dur: 5.2, pan: -0.14 },// Eb5
    { t: 40.0, midi: 73, amp: 0.086, dur: 3.4, pan: 0.08 }  // Db5 resolution
  ];

  // Add gentle effervescent glass-sparkle droplets during Shot 5 (layered sparkling drinks!)
  const sparkleNotes = [80, 84, 85, 87, 92]; // Ab5, C6, Db6, Eb6, Ab6
  for (let st = 34.8; st < durationSec - 3.2; st += 0.62) {
    const sMidi = sparkleNotes[Math.floor(rng() * sparkleNotes.length)];
    chimeEvents.push({
      t: st + (rng() - 0.5) * 0.18,
      midi: sMidi,
      amp: 0.022 + rng() * 0.012,
      dur: 2.4,
      pan: (rng() * 2 - 1) * 0.65,
      isSparkle: true
    });
  }

  for (const ev of chimeEvents) {
    const s0 = Math.max(0, Math.floor(ev.t * SAMPLE_RATE));
    const s1 = Math.min(totalSamples, Math.ceil((ev.t + ev.dur) * SAMPLE_RATE));
    const f0 = midiToHz(ev.midi);
    const gL = Math.cos(((ev.pan + 1) * Math.PI) / 4);
    const gR = Math.sin(((ev.pan + 1) * Math.PI) / 4);

    for (let i = s0; i < s1; i++) {
      const dt = (i - s0) / SAMPLE_RATE;
      // Soft felt hammer attack (18ms) + dual exponential glass resonance decay
      const attack = dt < 0.018 ? 0.5 - 0.5 * Math.cos((Math.PI * dt) / 0.018) : 1.0;
      const bodyDecay = Math.exp(-dt * (ev.isSparkle ? 2.4 : 0.92));
      const overtoneDecay = Math.exp(-dt * (ev.isSparkle ? 5.5 : 3.1));
      const tailFade = dt > ev.dur - 0.25 ? Math.max(0, (ev.dur - dt) / 0.25) : 1.0;

      // Slight warm modal glass ratios (1.0, 2.001, 2.998, 4.015)
      const w = 2 * Math.PI * f0 * dt;
      const tone =
        Math.sin(w) * bodyDecay +
        0.26 * Math.sin(w * 2.0008 + 0.4) * overtoneDecay +
        0.09 * Math.sin(w * 3.002 + 1.1) * overtoneDecay * overtoneDecay +
        (ev.isSparkle ? 0.14 * Math.sin(w * 4.012) * overtoneDecay : 0.035 * Math.sin(w * 5.41) * Math.exp(-dt * 9.0));

      const sample = tone * attack * tailFade * ev.amp;
      dryL[i] += sample * gL * 0.55;
      dryR[i] += sample * gR * 0.55;
      sendL[i] += sample * gL * 0.95;
      sendR[i] += sample * gR * 0.95;
    }
  }

  // -------------------------------------------------------------------------
  // 3. SUBTLE KINETIC ESCALATOR PULSE (8.5s – 18.8s, Felt Marimba/Sub-Pulse)
  // -------------------------------------------------------------------------
  const pulseStep = 60 / 108 / 2; // gentle 108 BPM 8th-note architectural pulse
  const pulseScale = [56, 60, 63, 68, 60, 63, 70, 68]; // Ab3, C4, Eb4, Ab4...
  let pCount = 0;
  for (let pt = 8.8; pt < 18.4; pt += pulseStep) {
    const windowEnv = smoothEnvelope(pt, 8.5, 2.2, 16.2, 2.4);
    if (windowEnv > 0.01) {
      const midi = pulseScale[pCount % pulseScale.length];
      const f = midiToHz(midi);
      const pan = ((pCount % 2 === 0 ? -1 : 1) * 0.38);
      const gL = Math.cos(((pan + 1) * Math.PI) / 4);
      const gR = Math.sin(((pan + 1) * Math.PI) / 4);
      const s0 = Math.floor(pt * SAMPLE_RATE);
      const s1 = Math.min(totalSamples, s0 + Math.floor(0.65 * SAMPLE_RATE));

      for (let i = s0; i < s1; i++) {
        const dt = (i - s0) / SAMPLE_RATE;
        const att = dt < 0.009 ? dt / 0.009 : 1.0;
        const dec = Math.exp(-dt * 7.8);
        const val =
          (Math.sin(2 * Math.PI * f * dt) + 0.18 * Math.sin(4 * Math.PI * f * dt) * Math.exp(-dt * 16)) *
          att *
          dec *
          0.032 *
          windowEnv;
        dryL[i] += val * gL * 0.45;
        dryR[i] += val * gR * 0.45;
        sendL[i] += val * gL * 0.9;
        sendR[i] += val * gR * 0.9;
      }
    }
    pCount++;
  }

  // -------------------------------------------------------------------------
  // 4. MONUMENTAL SUNLIT ATRIUM AIR & ROOM SHIMMER (Filtered Stereo Pink Air)
  // -------------------------------------------------------------------------
  let b0L = 0, b1L = 0, b2L = 0;
  let b0R = 0, b1R = 0, b2R = 0;
  const airFilterL = new WarmSVF(SAMPLE_RATE);
  const airFilterR = new WarmSVF(SAMPLE_RATE);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const wL = rng() * 2 - 1;
    const wR = rng() * 2 - 1;
    // Kellet 3-stage pinking filter
    b0L = 0.99765 * b0L + wL * 0.099046;
    b1L = 0.96300 * b1L + wL * 0.2965164;
    b2L = 0.57000 * b2L + wL * 1.0526913;
    const pinkL = (b0L + b1L + b2L + wL * 0.1848) * 0.08;

    b0R = 0.99765 * b0R + wR * 0.099046;
    b1R = 0.96300 * b1R + wR * 0.2965164;
    b2R = 0.57000 * b2R + wR * 1.0526913;
    const pinkR = (b0R + b1R + b2R + wR * 0.1848) * 0.08;

    const cutoffL = 620 + 260 * Math.sin(2 * Math.PI * 0.045 * t);
    const cutoffR = 660 + 260 * Math.cos(2 * Math.PI * 0.039 * t);
    const airL = airFilterL.process(pinkL, cutoffL, 0.72) * 0.022;
    const airR = airFilterR.process(pinkR, cutoffR, 0.72) * 0.022;

    sendL[i] += airL;
    sendR[i] += airR;
    dryL[i] += airL * 0.35;
    dryR[i] += airR * 0.35;
  }

  // -------------------------------------------------------------------------
  // 5. WARM ANALOG LOWPASS + 8-LINE ATRIUM FDN REVERB + MASTERING
  // -------------------------------------------------------------------------
  const padFilterL = new WarmSVF(SAMPLE_RATE);
  const padFilterR = new WarmSVF(SAMPLE_RATE);
  const reverb = new AtriumFDNReverb(SAMPLE_RATE);
  const wetPair = [0, 0];

  const mixL = new Float64Array(totalSamples);
  const mixR = new Float64Array(totalSamples);
  let peak = 1e-6;

  const fadeInSec = 2.2;
  const fadeOutSec = 3.6;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    // Gentle dynamic filter opening across the dream journey (1.9kHz -> 3.4kHz)
    const masterCutoff = 2350 + 850 * Math.sin((Math.PI * t) / durationSec);

    const dL = padFilterL.process(dryL[i], masterCutoff, 0.35);
    const dR = padFilterR.process(dryR[i], masterCutoff, 0.35);

    reverb.process(sendL[i], sendR[i], wetPair);

    // Soft analog tape warmth
    let outL = Math.tanh((dL + wetPair[0]) * 1.12);
    let outR = Math.tanh((dR + wetPair[1]) * 1.12);

    // Master raised-cosine fade-in & fade-out
    let masterFade = 1.0;
    if (t < fadeInSec) {
      masterFade = 0.5 - 0.5 * Math.cos((Math.PI * t) / fadeInSec);
    } else if (t > durationSec - fadeOutSec) {
      const u = Math.min(1, (t - (durationSec - fadeOutSec)) / fadeOutSec);
      masterFade = 0.5 + 0.5 * Math.cos(Math.PI * u);
    }

    outL *= masterFade;
    outR *= masterFade;

    mixL[i] = outL;
    mixR[i] = outR;

    const absL = Math.abs(outL);
    const absR = Math.abs(outR);
    if (absL > peak) peak = absL;
    if (absR > peak) peak = absR;
  }

  // Normalize cleanly to -1.8 dBFS (target linear peak ~ 0.813)
  const targetPeak = 0.813;
  const normGain = targetPeak / peak;

  // Encode stereo 16-bit PCM WAV with triangular TPDF dither
  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = SAMPLE_RATE * blockAlign;
  const dataSize = totalSamples * blockAlign;
  const wavBuffer = Buffer.alloc(44 + dataSize);

  wavBuffer.write('RIFF', 0);
  wavBuffer.writeUInt32LE(36 + dataSize, 4);
  wavBuffer.write('WAVE', 8);
  wavBuffer.write('fmt ', 12);
  wavBuffer.writeUInt32LE(16, 16); // PCM chunk size
  wavBuffer.writeUInt16LE(1, 20);  // AudioFormat = 1 (PCM)
  wavBuffer.writeUInt16LE(numChannels, 22);
  wavBuffer.writeUInt32LE(SAMPLE_RATE, 24);
  wavBuffer.writeUInt32LE(byteRate, 28);
  wavBuffer.writeUInt16LE(blockAlign, 32);
  wavBuffer.writeUInt16LE(bitsPerSample, 34);
  wavBuffer.write('data', 36);
  wavBuffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    const ditherL = (rng() - rng()) * (1 / 32768);
    const ditherR = (rng() - rng()) * (1 / 32768);
    const sL = Math.max(-1, Math.min(1, mixL[i] * normGain + ditherL));
    const sR = Math.max(-1, Math.min(1, mixR[i] * normGain + ditherR));
    wavBuffer.writeInt16LE(Math.round(sL * 32767), offset);
    wavBuffer.writeInt16LE(Math.round(sR * 32767), offset + 2);
    offset += 4;
  }

  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, wavBuffer);
  }

  return {
    sampleRate: SAMPLE_RATE,
    durationSec,
    totalSamples,
    byteLength: wavBuffer.length,
    outPath
  };
}

// CLI entry point
const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const args = process.argv.slice(2);
  let durationSec = 43.5;
  let outPath = null;

  for (const arg of args) {
    if (arg.startsWith('--duration=')) {
      durationSec = parseFloat(arg.split('=')[1]);
    } else if (arg.startsWith('--out=')) {
      outPath = arg.slice('--out='.length);
    } else if (!arg.startsWith('--')) {
      outPath = arg;
    }
  }

  if (!outPath) {
    outPath = path.resolve(process.cwd(), 'dream-score.wav');
  }

  const t0 = performance.now();
  const info = synthesizeDreamScore({ durationSec, outPath });
  const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
  console.log(
    `[synth-audio] Synthesized ${info.durationSec}s stereo ${info.sampleRate}Hz score (${(info.byteLength / 1024 / 1024).toFixed(2)} MB) -> ${info.outPath} in ${elapsed}s`
  );
}
