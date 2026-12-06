export class BragiVoiceEngine {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.micSource = null;
    this.loopbackSource = null;
    this.isLoopbackPlaying = false;

    this.workletReady = false;
    this.overloadWorkletReady = false;
    this.running = false;
    this.muted = false;
    this.bypassed = false;
    this.pushToClip = false;

    this.inputDeviceId = "default";
    this.mainOutputId = "default";
    this.monitorOutputId = "default";
    this.monitorVoice = false;

    this.mainAudioEl = document.getElementById("audio-out-main");
    this.monitorAudioEl = document.getElementById("audio-out-monitor");

    this.nodes = {};
    this.currentConfig = null;
    this.currentOverload = null;
    this.telemetry = {
      inputRmsDb: -60,
      outputRmsDb: -60,
      leftRms: 0,
      rightRms: 0,
      effectivePan: 0,
      gateOpen: true,
      overloadClipPct: 0,
      overloadRmsDb: -60
    };

    this.postTimeBuf = new Float32Array(2048);
    this.leftBuf = new Float32Array(512);
    this.rightBuf = new Float32Array(512);
    this.autoPanPhase = 0;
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

    // Gentle high-pass (85 Hz) for noise reduction
    const hpNoise = ctx.createBiquadFilter();
    hpNoise.type = "highpass";
    hpNoise.frequency.value = 85;
    hpNoise.Q.value = 0.707;

    // AudioWorklet: Center normalizer + Gate + Pitch + Bitcrusher + Tremolo + Lag Glitch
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

    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();

    // 3-Band Vocal Formant / Tract Sculptor (Feminina / Trailer / Anônimo / Gigante)
    const formantChest = ctx.createBiquadFilter();
    formantChest.type = "peaking";
    formantChest.frequency.value = 175;
    formantChest.Q.value = 1.0;

    const formantBody = ctx.createBiquadFilter();
    formantBody.type = "peaking";
    formantBody.frequency.value = 1150;
    formantBody.Q.value = 1.25;

    const formantBright = ctx.createBiquadFilter();
    formantBright.type = "peaking";
    formantBright.frequency.value = 3350;
    formantBright.Q.value = 1.2;

    const formantAir = ctx.createBiquadFilter();
    formantAir.type = "highshelf";
    formantAir.frequency.value = 8800;

    // General Tone Shelves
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

    // LFO Flanger / Chorus Delay (Alienígena / Anônimo / Espectro / Astronauta)
    const modDelay = ctx.createDelay(0.08);
    modDelay.delayTime.value = 0.008;
    const modFeedback = ctx.createGain();
    modFeedback.gain.value = 0;
    const modWetGain = ctx.createGain();
    modWetGain.gain.value = 0;

    const modLfo = ctx.createOscillator();
    modLfo.type = "sine";
    modLfo.frequency.value = 1.5;
    modLfo.start();
    const modLfoDepth = ctx.createGain();
    modLfoDepth.gain.value = 0;
    modLfo.connect(modLfoDepth);
    modLfoDepth.connect(modDelay.delayTime);

    modDelay.connect(modFeedback);
    modFeedback.connect(modDelay);

    // Saturation / Drive
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.makeDistortionCurve(0);
    shaper.oversample = "2x";

    // Character Bandpass + Underwater LFO Modulation
    const bandHp = ctx.createBiquadFilter();
    bandHp.type = "highpass";
    bandHp.frequency.value = 55;

    const bandLp = ctx.createBiquadFilter();
    bandLp.type = "lowpass";
    bandLp.frequency.value = 18000;
    bandLp.Q.value = 0.707;

    const uwLfo = ctx.createOscillator();
    uwLfo.type = "sine";
    uwLfo.frequency.value = 0.65;
    uwLfo.start();
    const uwLfoDepth = ctx.createGain();
    uwLfoDepth.gain.value = 0;
    uwLfo.connect(uwLfoDepth);
    uwLfoDepth.connect(bandLp.frequency);

    // Optional Trailer Punch Compressor (only engaged on Trailer preset)
    const trailerComp = ctx.createDynamicsCompressor();
    trailerComp.threshold.value = -20;
    trailerComp.ratio.value = 1;
    trailerComp.attack.value = 0.005;
    trailerComp.release.value = 0.12;

    // Echo + Dual Reverbs (Room vs Giant 4.2s Cathedral)
    const echoDelay = ctx.createDelay(1.0);
    echoDelay.delayTime.value = 0.16;
    const echoFb = ctx.createGain();
    echoFb.gain.value = 0;
    echoDelay.connect(echoFb);
    echoFb.connect(echoDelay);

    const reverbRoom = ctx.createConvolver();
    reverbRoom.buffer = this.createImpulseResponse(ctx, 1.85, 2.7);

    const reverbCathedral = ctx.createConvolver();
    reverbCathedral.buffer = this.createImpulseResponse(ctx, 4.2, 1.9);

    const roomSend = ctx.createGain();
    roomSend.gain.value = 0;
    const cathedralSend = ctx.createGain();
    cathedralSend.gain.value = 0;
    const echoSend = ctx.createGain();
    echoSend.gain.value = 0;

    const processedGain = ctx.createGain();
    processedGain.gain.value = 1;

    const outputGain = ctx.createGain();
    outputGain.gain.value = 1;

    const safetyLimiter = ctx.createDynamicsCompressor();
    safetyLimiter.threshold.value = -1.2;
    safetyLimiter.knee.value = 2;
    safetyLimiter.ratio.value = 20;
    safetyLimiter.attack.value = 0.001;
    safetyLimiter.release.value = 0.06;

    // Independent Post-FX Overload / Estourar Mic Stage
    const overloadCleanGain = ctx.createGain();
    overloadCleanGain.gain.value = 1;

    const overloadWetGain = ctx.createGain();
    overloadWetGain.gain.value = 0;

    const overloadHp = ctx.createBiquadFilter();
    overloadHp.type = "highpass";
    overloadHp.frequency.value = 145;
    overloadHp.Q.value = 0.707;

    const overloadWallComp1 = ctx.createDynamicsCompressor();
    overloadWallComp1.threshold.value = -36;
    overloadWallComp1.knee.value = 6;
    overloadWallComp1.ratio.value = 16;
    overloadWallComp1.attack.value = 0.002;
    overloadWallComp1.release.value = 0.07;

    const overloadWallPush = ctx.createGain();
    overloadWallPush.gain.value = 1;

    const overloadWallComp2 = ctx.createDynamicsCompressor();
    overloadWallComp2.threshold.value = -12;
    overloadWallComp2.knee.value = 4;
    overloadWallComp2.ratio.value = 20;
    overloadWallComp2.attack.value = 0.001;
    overloadWallComp2.release.value = 0.05;

    const overloadBass = ctx.createBiquadFilter();
    overloadBass.type = "lowshelf";
    overloadBass.frequency.value = 95;

    const overloadMidHigh = ctx.createBiquadFilter();
    overloadMidHigh.type = "peaking";
    overloadMidHigh.frequency.value = 2800;
    overloadMidHigh.Q.value = 1.1;

    const overloadTreble = ctx.createBiquadFilter();
    overloadTreble.type = "highshelf";
    overloadTreble.frequency.value = 6500;

    // Experimental Anti-AGC (Discord / Roblox psychoacoustic loudness concentrator)
    const antiAgcHp = ctx.createBiquadFilter();
    antiAgcHp.type = "highpass";
    antiAgcHp.frequency.value = 20;
    antiAgcHp.Q.value = 0.707;

    const antiAgcLp = ctx.createBiquadFilter();
    antiAgcLp.type = "lowpass";
    antiAgcLp.frequency.value = 20000;
    antiAgcLp.Q.value = 0.707;

    const antiAgcMid = ctx.createBiquadFilter();
    antiAgcMid.type = "peaking";
    antiAgcMid.frequency.value = 1450;
    antiAgcMid.Q.value = 1.0;
    antiAgcMid.gain.value = 0;

    const antiAgcEarPeak = ctx.createBiquadFilter();
    antiAgcEarPeak.type = "peaking";
    antiAgcEarPeak.frequency.value = 3100;
    antiAgcEarPeak.Q.value = 1.15;
    antiAgcEarPeak.gain.value = 0;

    let overloadWorklet = null;
    if (ctx.audioWorklet) {
      try {
        await ctx.audioWorklet.addModule(new URL("./worklets/bragi-overload-processor.js", import.meta.url));
        overloadWorklet = new AudioWorkletNode(ctx, "bragi-overload-processor", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2]
        });
        overloadWorklet.port.onmessage = (e) => {
          if (!e.data) return;
          this.telemetry.overloadClipPct = e.data.clipPct;
          this.telemetry.overloadRmsDb = e.data.rmsDb;
        };
        this.overloadWorkletReady = true;
      } catch {
        overloadWorklet = ctx.createGain();
        this.overloadWorkletReady = false;
      }
    } else {
      overloadWorklet = ctx.createGain();
    }

    const finalOutBus = ctx.createGain();
    finalOutBus.gain.value = 1;

    // True L/R Stereo Balance Stage (Left / Center / Right / 8D Auto-Pan)
    const panSplitter = ctx.createChannelSplitter(2);
    const panGainL = ctx.createGain();
    panGainL.gain.value = 1;
    const panGainR = ctx.createGain();
    panGainR.gain.value = 1;
    const panMerger = ctx.createChannelMerger(2);

    const analyserL = ctx.createAnalyser();
    analyserL.fftSize = 512;
    const analyserR = ctx.createAnalyser();
    analyserR.fftSize = 512;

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

    // Wire Bypass Path
    entryBus.connect(rawMono);
    rawStereo.connect(bypassGain);
    bypassGain.connect(outputGain);

    // Wire Processed Voice Changer Path
    entryBus.connect(hpNoise);
    hpNoise.connect(workletNode);

    // Dry mix branch (clean voice for parallel blend like Espectro / Catedral / Anônimo)
    rawStereo.connect(dryGain);
    dryGain.connect(processedGain);

    // Wet FX chain
    workletNode.connect(formantChest);
    formantChest.connect(formantBody);
    formantBody.connect(formantBright);
    formantBright.connect(formantAir);
    formantAir.connect(toneLow);
    toneLow.connect(toneHigh);
    toneHigh.connect(ringVca);

    // Parallel Flanger/Chorus branch mixed right before shaper
    ringVca.connect(shaper);
    ringVca.connect(modDelay);
    modDelay.connect(modWetGain);
    modWetGain.connect(shaper);

    shaper.connect(bandHp);
    bandHp.connect(bandLp);
    bandLp.connect(trailerComp);
    trailerComp.connect(wetGain);

    // Parallel Space (Echo + Room + Cathedral)
    trailerComp.connect(echoDelay);
    echoDelay.connect(echoSend);
    echoSend.connect(wetGain);

    trailerComp.connect(reverbRoom);
    reverbRoom.connect(roomSend);
    roomSend.connect(wetGain);

    trailerComp.connect(reverbCathedral);
    reverbCathedral.connect(cathedralSend);
    cathedralSend.connect(wetGain);

    wetGain.connect(processedGain);
    processedGain.connect(outputGain);

    // Split outputGain into Clean Safety Path vs Independent Post-FX Overload Path
    outputGain.connect(safetyLimiter);
    safetyLimiter.connect(overloadCleanGain);
    overloadCleanGain.connect(finalOutBus);

    outputGain.connect(overloadHp);
    overloadHp.connect(overloadWallComp1);
    overloadWallComp1.connect(overloadWallPush);
    overloadWallPush.connect(overloadWallComp2);
    overloadWallComp2.connect(overloadBass);
    overloadBass.connect(overloadMidHigh);
    overloadMidHigh.connect(overloadTreble);
    overloadTreble.connect(antiAgcHp);
    antiAgcHp.connect(antiAgcLp);
    antiAgcLp.connect(antiAgcMid);
    antiAgcMid.connect(antiAgcEarPeak);
    antiAgcEarPeak.connect(overloadWorklet);
    overloadWorklet.connect(overloadWetGain);
    overloadWetGain.connect(finalOutBus);

    // Stereo L/R Balance routing after both Voice Changer and Overload
    finalOutBus.connect(panSplitter);
    panSplitter.connect(panGainL, 0);
    panSplitter.connect(panGainR, 1);
    panGainL.connect(analyserL);
    panGainR.connect(analyserR);
    panGainL.connect(panMerger, 0, 0);
    panGainR.connect(panMerger, 0, 1);

    panMerger.connect(analyser);
    panMerger.connect(muteGain);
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
      formantChest,
      formantBody,
      formantBright,
      formantAir,
      toneLow,
      toneHigh,
      ringOsc,
      ringDepth,
      ringVca,
      modDelay,
      modFeedback,
      modWetGain,
      modLfo,
      modLfoDepth,
      shaper,
      bandHp,
      bandLp,
      uwLfo,
      uwLfoDepth,
      trailerComp,
      echoDelay,
      echoFb,
      reverbRoom,
      reverbCathedral,
      echoSend,
      roomSend,
      cathedralSend,
      processedGain,
      outputGain,
      safetyLimiter,
      overloadCleanGain,
      overloadWetGain,
      overloadHp,
      overloadWallComp1,
      overloadWallPush,
      overloadWallComp2,
      overloadBass,
      overloadMidHigh,
      overloadTreble,
      antiAgcHp,
      antiAgcLp,
      antiAgcMid,
      antiAgcEarPeak,
      overloadWorklet,
      finalOutBus,
      panSplitter,
      panGainL,
      panGainR,
      panMerger,
      analyserL,
      analyserR,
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
    if (this.currentOverload) this.applyOverloadConfig(this.currentOverload);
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

      // Per-channel L/R meters
      if (this.nodes.analyserL && this.nodes.analyserR) {
        this.nodes.analyserL.getFloatTimeDomainData(this.leftBuf);
        this.nodes.analyserR.getFloatTimeDomainData(this.rightBuf);
        let sL = 0;
        let sR = 0;
        for (let i = 0; i < this.leftBuf.length; i++) {
          sL += this.leftBuf[i] * this.leftBuf[i];
          sR += this.rightBuf[i] * this.rightBuf[i];
        }
        this.telemetry.leftRms = Math.sqrt(sL / this.leftBuf.length);
        this.telemetry.rightRms = Math.sqrt(sR / this.rightBuf.length);
      }

      // 8D Auto-Pan smooth orbital sweep when enabled
      if (this.currentConfig && this.currentConfig.autoPan8d && !this.bypassed) {
        this.autoPanPhase += 0.048;
        const panNorm = Math.sin(this.autoPanPhase);
        this.applyStereoPanNorm(panNorm);
      }
    }, 32);
  }

  applyStereoPanNorm(panNorm) {
    // panNorm: -1 (100% Left) .. 0 (Center) .. +1 (100% Right)
    this.telemetry.effectivePan = panNorm;
    if (!this.ctx || !this.nodes.panGainL) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(-1, Math.min(1, panNorm));
    const gainL = clamped <= 0 ? 1 : 1 - clamped;
    const gainR = clamped >= 0 ? 1 : 1 + clamped;
    this.nodes.panGainL.gain.setTargetAtTime(gainL, now, 0.015);
    this.nodes.panGainR.gain.setTargetAtTime(gainR, now, 0.015);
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
    const fx = cfg.fx;
    const fxOn = cfg.fxEnabled && !this.bypassed;

    // Instant A/B Bypass
    n.bypassGain.gain.setTargetAtTime(this.bypassed ? 1 : 0, now, 0.015);
    n.processedGain.gain.setTargetAtTime(this.bypassed ? 0 : 1, now, 0.015);

    // Subtle high-pass for noise reduction
    const nrActive = cfg.noise.webrtcNs || cfg.noise.gateEnabled;
    n.hpNoise.frequency.setTargetAtTime(nrActive ? 85 : 20, now, 0.02);

    // Worklet params: Gate + Pitch + Bitcrusher + Tremolo + Glitch
    if (this.workletReady && n.workletNode.parameters) {
      const p = n.workletNode.parameters;
      p.get("gateEnabled").setValueAtTime(cfg.noise.gateEnabled ? 1 : 0, now);
      p.get("gateThresholdDb").setValueAtTime(cfg.noise.gateThresholdDb, now);
      p.get("pitchRatio").setValueAtTime(fxOn ? Math.pow(2, fx.pitchSt / 12) : 1, now);
      p.get("crushAmount").setValueAtTime(fxOn ? fx.crush / 100 : 0, now);
      p.get("tremoloHz").setValueAtTime(fxOn ? (fx.tremoloHz || 0) : 0, now);
      p.get("tremoloDepth").setValueAtTime(fxOn ? ((fx.tremoloDepth || 0) / 100) : 0, now);
      p.get("glitchAmount").setValueAtTime(fxOn ? ((fx.glitch || 0) / 100) : 0, now);
      p.get("bypassFx").setValueAtTime(fxOn ? 0 : 1, now);
    }

    // Dry / Wet blend
    const wetRatio = fxOn ? fx.mix / 100 : 1;
    const dryRatio = fxOn ? 1 - wetRatio : 0;
    n.wetGain.gain.setTargetAtTime(wetRatio, now, 0.02);
    n.dryGain.gain.setTargetAtTime(dryRatio, now, 0.02);

    // Formant / Vocal Tract Sculpting (-100 deep chest to +100 feminine bright tract)
    const fm = fxOn ? (fx.formant || 0) / 100 : 0;
    n.formantChest.gain.setTargetAtTime(fm > 0 ? -fm * 8.5 : -fm * 6.5, now, 0.02);
    n.formantBody.frequency.setTargetAtTime(fm >= 0 ? 1280 : 520, now, 0.02);
    n.formantBody.gain.setTargetAtTime(fm >= 0 ? fm * 4.5 : -fm * 3.8, now, 0.02);
    n.formantBright.gain.setTargetAtTime(fm * 5.2, now, 0.02);
    n.formantAir.gain.setTargetAtTime(fm > 0 ? fm * 4.8 : fm * 2.5, now, 0.02);

    // Tone shaping
    const toneNorm = fxOn ? fx.tone / 100 : 0;
    n.toneLow.gain.setTargetAtTime(-toneNorm * 6.0, now, 0.02);
    n.toneHigh.gain.setTargetAtTime(toneNorm * 6.0, now, 0.02);

    // Ring Modulator
    const rHz = fxOn ? fx.robotHz : 0;
    n.ringOsc.frequency.setTargetAtTime(Math.max(16, rHz || 60), now, 0.02);
    n.ringDepth.gain.setTargetAtTime(rHz > 0 ? 0.68 : 0, now, 0.02);

    // LFO Flanger / Chorus / Metallic Comb
    const modMode = fxOn ? (fx.modMode || "off") : "off";
    const modAmt = fxOn ? ((fx.modDepth || 0) / 100) : 0;
    if (modMode === "flanger" && modAmt > 0.01) {
      n.modDelay.delayTime.setTargetAtTime(0.0055, now, 0.02);
      n.modLfo.frequency.setTargetAtTime(2.4, now, 0.02);
      n.modLfoDepth.gain.setTargetAtTime(0.0038 * modAmt, now, 0.02);
      n.modFeedback.gain.setTargetAtTime(0.62 * modAmt, now, 0.02);
      n.modWetGain.gain.setTargetAtTime(0.75 * modAmt, now, 0.02);
    } else if (modMode === "chorus" && modAmt > 0.01) {
      n.modDelay.delayTime.setTargetAtTime(0.022, now, 0.02);
      n.modLfo.frequency.setTargetAtTime(0.85, now, 0.02);
      n.modLfoDepth.gain.setTargetAtTime(0.007 * modAmt, now, 0.02);
      n.modFeedback.gain.setTargetAtTime(0.18 * modAmt, now, 0.02);
      n.modWetGain.gain.setTargetAtTime(0.65 * modAmt, now, 0.02);
    } else if (modMode === "comb" && modAmt > 0.01) {
      n.modDelay.delayTime.setTargetAtTime(0.016, now, 0.02);
      n.modLfo.frequency.setTargetAtTime(0.3, now, 0.02);
      n.modLfoDepth.gain.setTargetAtTime(0.0006, now, 0.02);
      n.modFeedback.gain.setTargetAtTime(0.46 * modAmt, now, 0.02);
      n.modWetGain.gain.setTargetAtTime(0.55 * modAmt, now, 0.02);
    } else {
      n.modLfoDepth.gain.setTargetAtTime(0, now, 0.02);
      n.modFeedback.gain.setTargetAtTime(0, now, 0.02);
      n.modWetGain.gain.setTargetAtTime(0, now, 0.02);
    }

    // Saturation / Drive
    n.shaper.curve = this.makeDistortionCurve(fxOn ? fx.drive : 0);

    // Character Bandpass + Underwater LFO
    let hpF = 55;
    let lpF = 18000;
    let lpQ = 0.707;
    let uwAmt = 0;

    if (fxOn) {
      if (fx.band === "radio") { hpF = 490; lpF = 2500; }
      else if (fx.band === "megaphone") { hpF = 560; lpF = 3300; }
      else if (fx.band === "telephone") { hpF = 620; lpF = 2150; lpQ = 1.6; }
      else if (fx.band === "helmet") { hpF = 340; lpF = 3100; lpQ = 1.8; }
      else if (fx.band === "underwater") { hpF = 55; lpF = 520; lpQ = 2.4; uwAmt = 220; }
      else if (fx.band === "anonymous") { hpF = 180; lpF = 4400; }
      else if (fx.band === "metal") { hpF = 170; lpF = 6800; }
      else if (fx.band === "dark") { hpF = 45; lpF = 5200; }
      else if (fx.band === "warm") { hpF = 50; lpF = 9200; }
      else if (fx.band === "spectral") { hpF = 130; lpF = 7600; }
    }
    n.bandHp.frequency.setTargetAtTime(hpF, now, 0.02);
    n.bandLp.frequency.setTargetAtTime(lpF, now, 0.02);
    n.bandLp.Q.setTargetAtTime(lpQ, now, 0.02);
    n.uwLfoDepth.gain.setTargetAtTime(uwAmt, now, 0.03);

    // Trailer Punch Compression
    const isTrailer = fxOn && fx.band === "trailer";
    n.trailerComp.ratio.setTargetAtTime(isTrailer ? 5.5 : 1, now, 0.02);
    n.trailerComp.threshold.setTargetAtTime(isTrailer ? -24 : 0, now, 0.02);

    // Echo & Dual Reverb Space
    const spaceNorm = fxOn ? fx.space / 100 : 0;
    const isCathedral = fx.reverbSize === "cathedral";
    n.echoDelay.delayTime.setTargetAtTime((fx.echoMs || 150) / 1000, now, 0.03);
    n.echoFb.gain.setTargetAtTime(spaceNorm * (fx.echoFb || 0.28), now, 0.02);
    n.echoSend.gain.setTargetAtTime(spaceNorm * 0.45, now, 0.02);
    n.roomSend.gain.setTargetAtTime(!isCathedral ? spaceNorm * 0.72 : 0, now, 0.02);
    n.cathedralSend.gain.setTargetAtTime(isCathedral ? spaceNorm * 0.92 : 0, now, 0.02);

    // Output gain & Stereo L/R Balance
    n.outputGain.gain.setTargetAtTime(cfg.outputGainPct / 100, now, 0.02);
    if (this.bypassed) {
      this.applyStereoPanNorm(0);
    } else if (!cfg.autoPan8d) {
      this.applyStereoPanNorm((cfg.pan || 0) / 100);
    }
    if (this.currentOverload) {
      this.applyOverloadConfig(this.currentOverload);
    } else {
      this.updateRoutingGains();
    }
  }

  isOverloadEngaged() {
    return Boolean(!this.bypassed && this.currentOverload && (this.currentOverload.enabled || this.pushToClip));
  }

  applyOverloadConfig(ovCfg) {
    if (!ovCfg) return;
    this.currentOverload = ovCfg;
    if (!this.ctx || !this.nodes.overloadWetGain) return;

    const now = this.ctx.currentTime;
    const n = this.nodes;
    const engaged = this.isOverloadEngaged();
    const p = ovCfg.params;

    n.overloadCleanGain.gain.setTargetAtTime(engaged ? 0 : 1, now, 0.012);
    n.overloadWetGain.gain.setTargetAtTime(engaged ? 1 : 0, now, 0.012);

    if (!engaged) {
      this.telemetry.overloadClipPct = 0;
    }

    n.overloadHp.frequency.setTargetAtTime(Math.max(20, p.hpFreq || 20), now, 0.02);

    // 2-Stage Brickwall Loudness Push
    const wall = Math.max(0, Math.min(1, (p.wallPct || 0) / 100));
    n.overloadWallComp1.threshold.setTargetAtTime(-8 - wall * 34, now, 0.02);
    n.overloadWallComp1.ratio.setTargetAtTime(1 + wall * 18, now, 0.02);
    const pushDb = wall * 22;
    n.overloadWallPush.gain.setTargetAtTime(Math.pow(10, pushDb / 20), now, 0.02);
    n.overloadWallComp2.threshold.setTargetAtTime(-4 - wall * 14, now, 0.02);
    n.overloadWallComp2.ratio.setTargetAtTime(1 + wall * 19, now, 0.02);

    // 3-Band Pre-Clip Emphasis (Bass, Mid-High Scream, Treble)
    n.overloadBass.gain.setTargetAtTime(p.bassDb || 0, now, 0.02);
    n.overloadMidHigh.gain.setTargetAtTime(p.midHighDb || 0, now, 0.02);
    n.overloadTreble.gain.setTargetAtTime(p.trebleDb || 0, now, 0.02);

    // Experimental Anti-AGC (concentrates RMS in Fletcher-Munson 1.4–3.8 kHz ear peak, strips sub-bass waste, Opus-safe ceiling)
    const antiAgcOn = Boolean(ovCfg.antiAgc);
    n.antiAgcHp.frequency.setTargetAtTime(antiAgcOn ? 185 : 20, now, 0.02);
    n.antiAgcLp.frequency.setTargetAtTime(antiAgcOn ? 5400 : 20000, now, 0.02);
    n.antiAgcMid.gain.setTargetAtTime(antiAgcOn ? 3.8 : 0, now, 0.02);
    n.antiAgcEarPeak.gain.setTargetAtTime(antiAgcOn ? 6.5 : 0, now, 0.02);

    if (this.overloadWorkletReady && n.overloadWorklet.parameters) {
      const wp = n.overloadWorklet.parameters;
      const modeInt = p.clipMode === "hard" ? 1 : p.clipMode === "fold" ? 2 : 0;
      // Keep peak at -0.8 dB when Anti-AGC is active so Opus's brickwall frame limiter doesn't clamp/duck the stream
      const effectiveCeiling = antiAgcOn ? Math.min(-0.8, p.outputCeilingDb ?? -0.1) : (p.outputCeilingDb ?? -0.1);
      wp.get("preDriveDb").setValueAtTime(p.preDriveDb || 0, now);
      wp.get("clipMode").setValueAtTime(modeInt, now);
      wp.get("ceilingDb").setValueAtTime(effectiveCeiling, now);
    }

    this.updateRoutingGains();
  }

  setPushToClip(active) {
    this.pushToClip = Boolean(active);
    if (this.currentOverload) {
      this.applyOverloadConfig(this.currentOverload);
    }
  }

  updateRoutingGains() {
    if (!this.ctx || !this.nodes.muteGain) return;
    const now = this.ctx.currentTime;
    const muteVal = this.muted && !this.isLoopbackPlaying ? 0 : 1;
    this.nodes.muteGain.gain.setTargetAtTime(muteVal, now, 0.015);
    this.nodes.toMainGain.gain.setTargetAtTime(this.isLoopbackPlaying ? 0 : 1, now, 0.015);

    // Protect user's ears on headphone monitor during Overload while sending 100% rail-to-rail to VB-Cable
    const monitorBase = this.monitorVoice || this.isLoopbackPlaying ? 1 : 0;
    const ovScale = this.isOverloadEngaged() && this.currentOverload
      ? (this.currentOverload.monitorVolPct ?? 35) / 100
      : 1;
    this.nodes.toMonitorGain.gain.setTargetAtTime(monitorBase * ovScale, now, 0.015);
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
