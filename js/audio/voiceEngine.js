export class BragiVoiceEngine {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.micSource = null;
    this.loopbackSource = null;
    this.isLoopbackPlaying = false;

    this.workletReady = false;
    this.running = false;
    this.muted = false;
    this.bypassed = false; // Instant A/B: Bragi vs Original

    this.inputDeviceId = "default";
    this.mainOutputId = "default";
    this.monitorOutputId = "default";
    this.monitorVoice = false;

    this.mainAudioEl = document.getElementById("audio-out-main");
    this.monitorAudioEl = document.getElementById("audio-out-monitor");

    this.nodes = {};
    this.currentConfig = null;
    this.telemetry = {
      inputRmsDb: -60,
      outputRmsDb: -60,
      gateOpen: true
    };

    this.postTimeBuf = new Float32Array(2048);
    this.meterTimer = null;
  }

  linToDb(lin) {
    return 20 * Math.log10(Math.max(lin, 1e-6));
  }

  createImpulseResponse(ctx, seconds, decay) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  makeDistortionCurve(amount) {
    const k = Math.max(0, amount) * 1.9;
    const samples = 1024;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = k === 0 ? x : ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  async ensureContext(config) {
    if (config) this.currentConfig = config;
    if (this.ctx) {
      if (this.ctx.state === "suspended") await this.ctx.resume();
      return this.ctx;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx({ latencyHint: "interactive" });
    this.ctx = ctx;

    const entryBus = ctx.createGain();

    // Clean mono-centered bypass path (Original)
    const rawMono = ctx.createGain();
    rawMono.channelCount = 1;
    rawMono.channelCountMode = "explicit";
    rawMono.channelInterpretation = "speakers";

    const rawStereo = ctx.createGain();
    rawStereo.channelCount = 2;
    rawStereo.channelCountMode = "explicit";
    rawStereo.channelInterpretation = "speakers";
    rawMono.connect(rawStereo);

    const bypassGain = ctx.createGain();
    bypassGain.gain.value = 0;

    // Gentle high-pass (85 Hz) for noise reduction without boosting floor
    const hpNoise = ctx.createBiquadFilter();
    hpNoise.type = "highpass";
    hpNoise.frequency.value = 85;
    hpNoise.Q.value = 0.707;

    // AudioWorklet: Center normalizer + Noise Gate + Pitch Shifter + Bitcrusher
    let workletNode = null;
    if (ctx.audioWorklet) {
      try {
        await ctx.audioWorklet.addModule(new URL("./worklets/bragi-voice-processor.js", import.meta.url));
        workletNode = new AudioWorkletNode(ctx, "bragi-voice-processor", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2]
        });
        workletNode.port.onmessage = (e) => {
          if (!e.data) return;
          this.telemetry.inputRmsDb = e.data.inputRmsDb;
          this.telemetry.gateOpen = e.data.gateOpen;
        };
        this.workletReady = true;
      } catch {
        workletNode = ctx.createGain();
        this.workletReady = false;
      }
    } else {
      workletNode = ctx.createGain();
    }

    // Dry vs Wet blend after Noise Reduction
    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();

    // Tone / Character shaping (Warmth + Clarity)
    const toneLow = ctx.createBiquadFilter();
    toneLow.type = "lowshelf";
    toneLow.frequency.value = 210;

    const toneHigh = ctx.createBiquadFilter();
    toneHigh.type = "highshelf";
    toneHigh.frequency.value = 3200;

    // Ring Modulator (Robot / Alien / Demon)
    const ringOsc = ctx.createOscillator();
    ringOsc.type = "sine";
    ringOsc.frequency.value = 72;
    ringOsc.start();

    const ringDepth = ctx.createGain();
    ringDepth.gain.value = 0;
    ringOsc.connect(ringDepth);

    const ringVca = ctx.createGain();
    ringVca.gain.value = 1;
    ringDepth.connect(ringVca.gain);

    // Saturation / Distortion
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.makeDistortionCurve(0);
    shaper.oversample = "2x";

    // Bandpass Character Filters (Radio / Megaphone / Dark / Spectral)
    const bandHp = ctx.createBiquadFilter();
    bandHp.type = "highpass";
    bandHp.frequency.value = 60;

    const bandLp = ctx.createBiquadFilter();
    bandLp.type = "lowpass";
    bandLp.frequency.value = 18000;

    // Space: Feedback Echo + Procedural Reverb
    const echoDelay = ctx.createDelay(1.0);
    echoDelay.delayTime.value = 0.16;
    const echoFb = ctx.createGain();
    echoFb.gain.value = 0;
    echoDelay.connect(echoFb);
    echoFb.connect(echoDelay);

    const reverb = ctx.createConvolver();
    reverb.buffer = this.createImpulseResponse(ctx, 1.9, 2.7);

    const spaceSend = ctx.createGain();
    spaceSend.gain.value = 0;

    const processedGain = ctx.createGain();
    processedGain.gain.value = 1;

    // Output stage (strictly balanced stereo + safety limiter)
    const outputGain = ctx.createGain();
    outputGain.gain.value = 1;

    const safetyLimiter = ctx.createDynamicsCompressor();
    safetyLimiter.threshold.value = -1.2;
    safetyLimiter.knee.value = 2;
    safetyLimiter.ratio.value = 20;
    safetyLimiter.attack.value = 0.001;
    safetyLimiter.release.value = 0.06;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;

    const muteGain = ctx.createGain();
    const toMainGain = ctx.createGain();
    const toMonitorGain = ctx.createGain();

    const mainDest = ctx.createMediaStreamDestination();
    mainDest.channelCount = 2;
    const monitorDest = ctx.createMediaStreamDestination();
    monitorDest.channelCount = 2;

    // Wire graph
    entryBus.connect(rawMono);
    rawStereo.connect(bypassGain);
    bypassGain.connect(outputGain);

    // Processed Voice Changer path
    entryBus.connect(hpNoise);
    hpNoise.connect(workletNode);

    // Dry path (gated clean centered voice for parallel mix like Espectro/Demônio)
    rawStereo.connect(dryGain);
    dryGain.connect(processedGain);

    // Wet FX path
    workletNode.connect(toneLow);
    toneLow.connect(toneHigh);
    toneHigh.connect(ringVca);
    ringVca.connect(shaper);
    shaper.connect(bandHp);
    bandHp.connect(bandLp);
    bandLp.connect(wetGain);

    // Parallel Echo + Reverb space
    bandLp.connect(echoDelay);
    bandLp.connect(reverb);
    echoDelay.connect(spaceSend);
    reverb.connect(spaceSend);
    spaceSend.connect(wetGain);

    wetGain.connect(processedGain);
    processedGain.connect(outputGain);

    outputGain.connect(safetyLimiter);
    safetyLimiter.connect(analyser);
    safetyLimiter.connect(muteGain);
    muteGain.connect(toMainGain);
    muteGain.connect(toMonitorGain);

    toMainGain.connect(mainDest);
    toMonitorGain.connect(monitorDest);

    this.nodes = {
      entryBus,
      rawMono,
      rawStereo,
      bypassGain,
      hpNoise,
      workletNode,
      dryGain,
      wetGain,
      toneLow,
      toneHigh,
      ringOsc,
      ringDepth,
      ringVca,
      shaper,
      bandHp,
      bandLp,
      echoDelay,
      echoFb,
      reverb,
      spaceSend,
      processedGain,
      outputGain,
      safetyLimiter,
      analyser,
      muteGain,
      toMainGain,
      toMonitorGain,
      mainDest,
      monitorDest
    };

    if (this.mainAudioEl) {
      this.mainAudioEl.srcObject = mainDest.stream;
      this.mainAudioEl.play().catch(() => {});
    }
    if (this.monitorAudioEl) {
      this.monitorAudioEl.srcObject = monitorDest.stream;
      this.monitorAudioEl.play().catch(() => {});
    }

    await this.applyOutputSinks();
    if (this.currentConfig) this.applyConfig(this.currentConfig);
    this.startMeterLoop();
    return ctx;
  }

  startMeterLoop() {
    if (this.meterTimer) return;
    this.meterTimer = setInterval(() => {
      if (!this.ctx || !this.nodes.analyser) return;
      this.nodes.analyser.getFloatTimeDomainData(this.postTimeBuf);
      let sum = 0;
      for (let i = 0; i < this.postTimeBuf.length; i++) {
        sum += this.postTimeBuf[i] * this.postTimeBuf[i];
      }
      this.telemetry.outputRmsDb = this.linToDb(Math.sqrt(sum / this.postTimeBuf.length));
    }, 32);
  }

  async startMic(config) {
    if (config) this.currentConfig = config;
    const ctx = await this.ensureContext(config);

    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    const nsOn = Boolean(this.currentConfig && this.currentConfig.noise.webrtcNs);
    const constraints = {
      audio: {
        deviceId: this.inputDeviceId && this.inputDeviceId !== "default" ? { exact: this.inputDeviceId } : undefined,
        channelCount: { ideal: 1 },
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: nsOn
      }
    };

    this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    this.micSource = ctx.createMediaStreamSource(this.stream);
    if (!this.isLoopbackPlaying) {
      this.micSource.connect(this.nodes.entryBus);
    }
    this.running = true;
    this.applyConfig(this.currentConfig);
    return this.stream;
  }

  stopMic() {
    this.stopLoopbackPlayback();
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.running = false;
  }

  async playLoopbackBuffer(audioBuffer) {
    const ctx = await this.ensureContext(this.currentConfig);
    this.stopLoopbackPlayback();
    if (this.micSource) {
      try { this.micSource.disconnect(this.nodes.entryBus); } catch {}
    }

    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.loop = true;
    src.connect(this.nodes.entryBus);
    src.start();

    this.loopbackSource = src;
    this.isLoopbackPlaying = true;
    this.updateRoutingGains();
  }

  stopLoopbackPlayback() {
    if (this.loopbackSource) {
      try { this.loopbackSource.stop(); } catch {}
      try { this.loopbackSource.disconnect(); } catch {}
      this.loopbackSource = null;
    }
    this.isLoopbackPlaying = false;
    if (this.micSource && this.nodes.entryBus) {
      try { this.micSource.connect(this.nodes.entryBus); } catch {}
    }
    this.updateRoutingGains();
  }

  applyConfig(cfg) {
    if (!cfg) return;
    this.currentConfig = cfg;
    if (!this.ctx || !this.nodes.workletNode) return;

    const now = this.ctx.currentTime;
    const n = this.nodes;
    const fxOn = cfg.fxEnabled && !this.bypassed;

    // Instant A/B Bypass
    n.bypassGain.gain.setTargetAtTime(this.bypassed ? 1 : 0, now, 0.015);
    n.processedGain.gain.setTargetAtTime(this.bypassed ? 0 : 1, now, 0.015);

    // Subtle high-pass when Noise Reduction is active
    const nrActive = cfg.noise.webrtcNs || cfg.noise.gateEnabled;
    n.hpNoise.frequency.setTargetAtTime(nrActive ? 85 : 20, now, 0.02);

    // Worklet params: Gate + Pitch + Bitcrusher
    if (this.workletReady && n.workletNode.parameters) {
      const p = n.workletNode.parameters;
      p.get("gateEnabled").setValueAtTime(cfg.noise.gateEnabled ? 1 : 0, now);
      p.get("gateThresholdDb").setValueAtTime(cfg.noise.gateThresholdDb, now);
      p.get("pitchRatio").setValueAtTime(fxOn ? Math.pow(2, cfg.fx.pitchSt / 12) : 1, now);
      p.get("crushAmount").setValueAtTime(fxOn ? cfg.fx.crush / 100 : 0, now);
      p.get("bypassFx").setValueAtTime(fxOn ? 0 : 1, now);
    }

    // Dry / Wet blend
    const wetRatio = fxOn ? cfg.fx.mix / 100 : 1;
    const dryRatio = fxOn ? 1 - wetRatio : 0;
    n.wetGain.gain.setTargetAtTime(wetRatio, now, 0.02);
    n.dryGain.gain.setTargetAtTime(dryRatio, now, 0.02);

    // Tone shaping (-100 dark/warm to +100 bright)
    const toneNorm = fxOn ? cfg.fx.tone / 100 : 0;
    n.toneLow.gain.setTargetAtTime(-toneNorm * 6.5, now, 0.02);
    n.toneHigh.gain.setTargetAtTime(toneNorm * 6.5, now, 0.02);

    // Ring Modulator
    const rHz = fxOn ? cfg.fx.robotHz : 0;
    n.ringOsc.frequency.setTargetAtTime(Math.max(18, rHz || 60), now, 0.02);
    n.ringDepth.gain.setTargetAtTime(rHz > 0 ? 0.68 : 0, now, 0.02);

    // Saturation / Drive
    n.shaper.curve = this.makeDistortionCurve(fxOn ? cfg.fx.drive : 0);

    // Bandpass character
    let hpF = 55;
    let lpF = 18000;
    if (fxOn) {
      if (cfg.fx.band === "radio") { hpF = 490; lpF = 2500; }
      else if (cfg.fx.band === "megaphone") { hpF = 560; lpF = 3300; }
      else if (cfg.fx.band === "metal") { hpF = 170; lpF = 6800; }
      else if (cfg.fx.band === "dark") { hpF = 45; lpF = 5200; }
      else if (cfg.fx.band === "warm") { hpF = 50; lpF = 9000; }
      else if (cfg.fx.band === "spectral") { hpF = 130; lpF = 7600; }
    }
    n.bandHp.frequency.setTargetAtTime(hpF, now, 0.02);
    n.bandLp.frequency.setTargetAtTime(lpF, now, 0.02);

    // Echo & Reverb Space
    const spaceNorm = fxOn ? cfg.fx.space / 100 : 0;
    n.echoDelay.delayTime.setTargetAtTime((cfg.fx.echoMs || 150) / 1000, now, 0.03);
    n.echoFb.gain.setTargetAtTime(spaceNorm * (cfg.fx.echoFb || 0.3), now, 0.02);
    n.spaceSend.gain.setTargetAtTime(spaceNorm * 0.72, now, 0.02);

    // Output volume
    n.outputGain.gain.setTargetAtTime(cfg.outputGainPct / 100, now, 0.02);
    this.updateRoutingGains();
  }

  updateRoutingGains() {
    if (!this.ctx || !this.nodes.muteGain) return;
    const now = this.ctx.currentTime;
    const muteVal = this.muted && !this.isLoopbackPlaying ? 0 : 1;
    this.nodes.muteGain.gain.setTargetAtTime(muteVal, now, 0.015);
    // Keep 5s test playback private on headphones so VB-Cable stays silent during testing
    this.nodes.toMainGain.gain.setTargetAtTime(this.isLoopbackPlaying ? 0 : 1, now, 0.015);
    this.nodes.toMonitorGain.gain.setTargetAtTime(this.monitorVoice || this.isLoopbackPlaying ? 1 : 0, now, 0.015);
  }

  async applyOutputSinks() {
    if (typeof HTMLMediaElement.prototype.setSinkId !== "function") {
      return { ok: false, reason: "unsupported" };
    }
    try {
      if (this.mainAudioEl && this.mainOutputId) {
        await this.mainAudioEl.setSinkId(this.mainOutputId);
      }
      if (this.monitorAudioEl && this.monitorOutputId) {
        await this.monitorAudioEl.setSinkId(this.monitorOutputId);
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "error" };
    }
  }
}
