/**
 * Procedural Spatial WebAudio Dreamscape (`DreamAudio.js`)
 * Activated cleanly on first user interaction.
 * - Soft reverbed suspended architectural glass/pad chord (Fmaj9 / Lydian shimmer)
 * - Spatial proximity zones:
 *   1. Folded-corner café `(-19, 1.5, 18)`: warm acoustic murmur, soft espresso steam hiss & delicate ice-glass clinks
 *   2. Side escalators `(-17, 4, 0)` & `(17, 4, 0)`: subtle rhythmic low mechanical glide hum
 *   3. Central botanical garden & glass elevator `(0, 1.5, 0)`: tranquil airy botanical breeze & crystalline harmonic shimmer
 * - Mute toggle via `M` key or corner audio glyph.
 */

function createReverbImpulse(ctx, duration = 3.6, decay = 2.5) {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, decay) * (0.85 + 0.15 * Math.sin(t * 24));
      data[i] = (Math.random() * 2 - 1) * env * 0.45;
    }
  }
  return impulse;
}

function createNoiseBuffer(ctx, seconds = 3) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    // Soft pink-ish filtering
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.96300 * b1 + white * 0.2965164;
    b2 = 0.57000 * b2 + white * 1.0526913;
    data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.12;
  }
  return buf;
}

function proximityGain(listenerPos, zoneX, zoneY, zoneZ, innerRadius, outerRadius) {
  const dx = listenerPos.x - zoneX;
  const dy = (listenerPos.y - zoneY) * 0.75;
  const dz = listenerPos.z - zoneZ;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist <= innerRadius) return 1;
  if (dist >= outerRadius) return 0;
  const t = 1 - (dist - innerRadius) / (outerRadius - innerRadius);
  return t * t * (3 - 2 * t);
}

export function createDreamAudio({ onMuteChange = null } = {}) {
  let ctx = null;
  let masterGain = null;
  let reverbNode = null;
  let noiseBuf = null;

  let isInitialized = false;
  let isMuted = false;
  let isDucked = false;
  let duckSuspendTimer = null;

  // Dynamic zone gain nodes
  let cafeZoneGain = null;
  let escalatorWestGain = null;
  let escalatorEastGain = null;
  let gardenZoneGain = null;
  let padVoices = [];

  let clinkTimer = 0;
  let steamTimer = 1.8;

  function initAudioGraph() {
    if (isInitialized) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }

    isInitialized = true;
    noiseBuf = createNoiseBuffer(ctx, 4);

    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    masterGain.connect(ctx.destination);

    // Master gentle fade-in
    if (!isMuted && !isDucked) {
      masterGain.gain.exponentialRampToValueAtTime(0.42, ctx.currentTime + 2.4);
    }

    // Lush architectural atrium convolution reverb
    reverbNode = ctx.createConvolver();
    reverbNode.buffer = createReverbImpulse(ctx, 3.8, 2.4);
    const reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.55;
    reverbNode.connect(reverbWet);
    reverbWet.connect(masterGain);

    // 1. Warm suspended dream chord pad (Fmaj9(#11): F2, C3, G3, A3, E4, B4 very soft)
    const padBus = ctx.createGain();
    padBus.gain.value = 0.11;

    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 780;
    padFilter.Q.value = 0.6;

    padBus.connect(padFilter);
    padFilter.connect(masterGain);
    padFilter.connect(reverbNode);

    const chordFreqs = [87.31, 130.81, 196.0, 220.0, 329.63, 493.88];
    padVoices = chordFreqs.map((freq, idx) => {
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      oscA.type = idx < 2 ? 'sine' : 'triangle';
      oscB.type = 'sine';
      oscA.frequency.value = freq;
      oscB.frequency.value = freq * (1 + (idx % 2 === 0 ? 0.0022 : -0.0022));

      const voiceGain = ctx.createGain();
      voiceGain.gain.value = idx >= 4 ? 0.09 : 0.18;

      // Slow LFO breathing per harmonic voice
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.06 + idx * 0.019;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = voiceGain.gain.value * 0.35;
      lfo.connect(lfoDepth);
      lfoDepth.connect(voiceGain.gain);

      oscA.connect(voiceGain);
      oscB.connect(voiceGain);
      voiceGain.connect(padBus);

      oscA.start();
      oscB.start();
      lfo.start();
      return { oscA, oscB, lfo, voiceGain };
    });

    // 2. Spatial Zone: Central Botanical Garden & Elevator Breeze (0, 1.5, 0)
    gardenZoneGain = ctx.createGain();
    gardenZoneGain.gain.value = 0.0;

    const breezeSrc = ctx.createBufferSource();
    breezeSrc.buffer = noiseBuf;
    breezeSrc.loop = true;

    const breezeFilter = ctx.createBiquadFilter();
    breezeFilter.type = 'bandpass';
    breezeFilter.frequency.value = 620;
    breezeFilter.Q.value = 1.4;

    const breezeLfo = ctx.createOscillator();
    breezeLfo.frequency.value = 0.14;
    const breezeLfoGain = ctx.createGain();
    breezeLfoGain.gain.value = 220;
    breezeLfo.connect(breezeLfoGain);
    breezeLfoGain.connect(breezeFilter.frequency);

    breezeSrc.connect(breezeFilter);
    breezeFilter.connect(gardenZoneGain);
    gardenZoneGain.connect(masterGain);
    gardenZoneGain.connect(reverbNode);
    breezeSrc.start();
    breezeLfo.start();

    // 3. Spatial Zones: West & East Escalator Mechanical Hum (-17, 4, 0) and (17, 4, 0)
    function createEscalatorLoop() {
      const zoneGain = ctx.createGain();
      zoneGain.gain.value = 0.0;

      const humOsc = ctx.createOscillator();
      humOsc.type = 'sine';
      humOsc.frequency.value = 58.0;

      const overtoneOsc = ctx.createOscillator();
      overtoneOsc.type = 'triangle';
      overtoneOsc.frequency.value = 116.5;

      const mechNoise = ctx.createBufferSource();
      mechNoise.buffer = noiseBuf;
      mechNoise.loop = true;

      const mechFilter = ctx.createBiquadFilter();
      mechFilter.type = 'bandpass';
      mechFilter.frequency.value = 240;
      mechFilter.Q.value = 2.6;

      // Subtle step-comb rhythmic pulse (~1.35 Hz)
      const pulseLfo = ctx.createOscillator();
      pulseLfo.frequency.value = 1.35;
      const pulseDepth = ctx.createGain();
      pulseDepth.gain.value = 45;
      pulseLfo.connect(pulseDepth);
      pulseDepth.connect(mechFilter.frequency);

      const humMix = ctx.createGain();
      humMix.gain.value = 0.12;
      const overtoneMix = ctx.createGain();
      overtoneMix.gain.value = 0.035;
      const noiseMix = ctx.createGain();
      noiseMix.gain.value = 0.16;

      humOsc.connect(humMix);
      overtoneOsc.connect(overtoneMix);
      mechNoise.connect(mechFilter);
      mechFilter.connect(noiseMix);

      humMix.connect(zoneGain);
      overtoneMix.connect(zoneGain);
      noiseMix.connect(zoneGain);
      zoneGain.connect(masterGain);

      humOsc.start();
      overtoneOsc.start();
      mechNoise.start();
      pulseLfo.start();
      return zoneGain;
    }

    escalatorWestGain = createEscalatorLoop();
    escalatorEastGain = createEscalatorLoop();

    // 4. Spatial Zone: Folded-Corner Café Warm Murmur (-19, 1.5, 18)
    cafeZoneGain = ctx.createGain();
    cafeZoneGain.gain.value = 0.0;

    const murmurSrc = ctx.createBufferSource();
    murmurSrc.buffer = noiseBuf;
    murmurSrc.loop = true;

    const formantA = ctx.createBiquadFilter();
    formantA.type = 'bandpass';
    formantA.frequency.value = 360;
    formantA.Q.value = 1.8;

    const murmurMod = ctx.createOscillator();
    murmurMod.frequency.value = 0.31;
    const murmurModGain = ctx.createGain();
    murmurModGain.gain.value = 95;
    murmurMod.connect(murmurModGain);
    murmurModGain.connect(formantA.frequency);

    const murmurLevel = ctx.createGain();
    murmurLevel.gain.value = 0.22;

    murmurSrc.connect(formantA);
    formantA.connect(murmurLevel);
    murmurLevel.connect(cafeZoneGain);

    cafeZoneGain.connect(masterGain);
    cafeZoneGain.connect(reverbNode);

    murmurSrc.start();
    murmurMod.start();
  }

  // Delicate crystalline ice-in-glass clink triggered softly when near the café bar
  function triggerIceClink(proximity) {
    if (!ctx || isMuted || isDucked || proximity < 0.08) return;
    const now = ctx.currentTime;
    const baseFreq = 2150 + Math.random() * 950;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.frequency.setValueAtTime(baseFreq * 1.53, now);

    const env = ctx.createGain();
    const amp = 0.022 * proximity;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(amp, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    osc1.connect(env);
    osc2.connect(env);
    env.connect(cafeZoneGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.22);
    osc2.stop(now + 0.22);
  }

  // Soft espresso milk-steam whisper near the folded bar
  function triggerEspressoSteam(proximity) {
    if (!ctx || !noiseBuf || isMuted || isDucked || proximity < 0.12) return;
    const now = ctx.currentTime;
    const dur = 0.85 + Math.random() * 0.7;

    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;

    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2600 + Math.random() * 600, now);
    hp.Q.value = 1.9;

    const env = ctx.createGain();
    const peak = 0.035 * proximity;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.18);
    env.gain.setValueAtTime(peak * 0.85, now + dur * 0.65);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(hp);
    hp.connect(env);
    env.connect(cafeZoneGain);

    src.start(now);
    src.stop(now + dur + 0.05);
  }

  function unlock() {
    if (!isInitialized) {
      initAudioGraph();
    }
    if (ctx && ctx.state === 'suspended' && !isDucked) {
      ctx.resume().catch(() => {});
    }
  }

  function applyEffectiveMasterGain(timeConstant = 0.18) {
    if (!ctx || !masterGain) return;
    const shouldSilence = isMuted || isDucked;
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(shouldSilence ? 0.0001 : 0.42, now, timeConstant);
  }

  function setMuted(nextMuted) {
    isMuted = Boolean(nextMuted);
    clearTimeout(duckSuspendTimer);
    if (!isMuted && !isDucked && ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    applyEffectiveMasterGain(0.18);
    if (typeof onMuteChange === 'function') {
      onMuteChange(isMuted);
    }
  }

  function setDucked(nextDucked) {
    const targetDucked = Boolean(nextDucked);
    if (isDucked === targetDucked) return;
    isDucked = targetDucked;
    clearTimeout(duckSuspendTimer);

    if (!isInitialized || !ctx) return;

    if (isDucked) {
      applyEffectiveMasterGain(0.08);
      duckSuspendTimer = setTimeout(() => {
        if (isDucked && ctx && ctx.state === 'running') {
          ctx.suspend().catch(() => {});
        }
      }, 320);
    } else {
      if (ctx.state === 'suspended' && !isMuted) {
        ctx.resume().then(() => {
          applyEffectiveMasterGain(0.22);
        }).catch(() => {});
      } else {
        applyEffectiveMasterGain(0.22);
      }
    }
  }

  function toggleMute() {
    unlock();
    setMuted(!isMuted);
    return isMuted;
  }

  function update(dt, listenerPos) {
    if (!isInitialized || !ctx || !listenerPos || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    const cafeProx = proximityGain(listenerPos, -20.2, 1.5, 20.5, 4.5, 22.0);
    const escWestProx = proximityGain(listenerPos, -16.5, 4.5, 0.0, 3.5, 18.5);
    const escEastProx = proximityGain(listenerPos, 16.5, 4.5, 0.0, 3.5, 18.5);
    const gardenProx = proximityGain(listenerPos, 0.0, 1.8, 0.0, 3.5, 17.5);

    cafeZoneGain.gain.setTargetAtTime(cafeProx * 0.52, now, 0.15);
    escalatorWestGain.gain.setTargetAtTime(escWestProx * 0.34, now, 0.15);
    escalatorEastGain.gain.setTargetAtTime(escEastProx * 0.34, now, 0.15);
    gardenZoneGain.gain.setTargetAtTime(gardenProx * 0.24, now, 0.15);

    if (cafeProx > 0.08 && !isMuted && !isDucked) {
      clinkTimer -= dt;
      if (clinkTimer <= 0) {
        triggerIceClink(cafeProx);
        clinkTimer = 2.6 + Math.random() * 4.2;
      }

      steamTimer -= dt;
      if (steamTimer <= 0) {
        triggerEspressoSteam(cafeProx);
        steamTimer = 5.5 + Math.random() * 6.5;
      }
    }
  }

  // Auto-unlock on first user gesture
  const gestureEvents = ['pointerdown', 'keydown'];
  function handleFirstGesture(e) {
    if (e.type === 'keydown' && e.code === 'KeyM') return; // handled by key listener
    unlock();
  }
  for (const ev of gestureEvents) {
    window.addEventListener(ev, handleFirstGesture, { passive: true });
  }

  function dispose() {
    clearTimeout(duckSuspendTimer);
    for (const ev of gestureEvents) {
      window.removeEventListener(ev, handleFirstGesture);
    }
    if (ctx) {
      ctx.close().catch(() => {});
    }
  }

  return {
    unlock,
    update,
    toggleMute,
    setMuted,
    setDucked,
    isMuted: () => isMuted,
    isDucked: () => isDucked,
    dispose
  };
}
