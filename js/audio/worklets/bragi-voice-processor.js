class BragiVoiceProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "gateEnabled", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "gateThresholdDb", defaultValue: -45, minValue: -75, maxValue: -15, automationRate: "k-rate" },
      { name: "pitchRatio", defaultValue: 1, minValue: 0.45, maxValue: 2.2, automationRate: "k-rate" },
      { name: "crushAmount", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "bypassFx", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" }
    ];
  }

  constructor() {
    super();
    this.bufSize = 8192;
    this.buffer = new Float32Array(this.bufSize);
    this.writeIdx = 0;
    this.phase = 0;
    this.windowSamples = 2048;

    this.env = 0.00001;
    this.gateGain = 1.0;
    this.holdCounter = 0;

    this.ch0Energy = 0.0001;
    this.ch1Energy = 0.0001;

    this.crushHold = 0;
    this.crushCount = 0;

    this.frameCounter = 0;
    this.meterSumSq = 0;
    this.meterSamples = 0;
  }

  linToDb(lin) {
    return 20 * Math.log10(Math.max(lin, 1e-6));
  }

  readLinear(delaySamples) {
    let pos = this.writeIdx - delaySamples;
    while (pos < 0) pos += this.bufSize;
    while (pos >= this.bufSize) pos -= this.bufSize;
    const i0 = pos | 0;
    const i1 = (i0 + 1) % this.bufSize;
    const frac = pos - i0;
    return this.buffer[i0] * (1 - frac) + this.buffer[i1] * frac;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const frames = output[0].length;
    if (!input || input.length === 0 || !input[0]) {
      for (let c = 0; c < output.length; c++) {
        output[c].fill(0);
      }
      return true;
    }

    const inL = input[0];
    const inR = input.length > 1 && input[1] ? input[1] : null;

    const gateEnabled = parameters.gateEnabled[0] >= 0.5;
    const gateThreshDb = parameters.gateThresholdDb[0];
    const pitchRatio = parameters.pitchRatio[0];
    const crushAmount = parameters.crushAmount[0];
    const bypassFx = parameters.bypassFx[0] >= 0.5;

    const envAttack = Math.exp(-1 / (0.004 * sampleRate));
    const envRelease = Math.exp(-1 / (0.055 * sampleRate));
    const gateAttack = Math.exp(-1 / (0.007 * sampleRate));
    const gateRelease = Math.exp(-1 / (0.16 * sampleRate));
    const holdSamples = Math.floor(0.11 * sampleRate);

    // Smart mono-center detection (fixes left-only XLR/USB mics with zero -6 dB loss)
    let sum0 = 0;
    let sum1 = 0;
    if (inR) {
      for (let i = 0; i < frames; i++) {
        sum0 += inL[i] * inL[i];
        sum1 += inR[i] * inR[i];
      }
      this.ch0Energy = this.ch0Energy * 0.92 + (sum0 / frames) * 0.08;
      this.ch1Energy = this.ch1Energy * 0.92 + (sum1 / frames) * 0.08;
    }
    const useLeftOnly = !inR || (this.ch0Energy > 1e-8 && this.ch1Energy < this.ch0Energy * 0.015);
    const useRightOnly = inR && (this.ch1Energy > 1e-8 && this.ch0Energy < this.ch1Energy * 0.015);

    const doPitch = !bypassFx && Math.abs(pitchRatio - 1) >= 0.005;
    const pitchStep = (1 - pitchRatio) / this.windowSamples;

    const doCrush = !bypassFx && crushAmount > 0.02;
    const holdRate = doCrush ? Math.max(1, Math.round(1 + crushAmount * 14)) : 1;
    const quantSteps = doCrush ? Math.pow(2, Math.max(3, 12 - crushAmount * 8.5)) : 0;

    for (let i = 0; i < frames; i++) {
      let s;
      if (useLeftOnly) s = inL[i];
      else if (useRightOnly) s = inR[i];
      else s = (inL[i] + inR[i]) * 0.5;

      const absS = Math.abs(s);
      const eCoeff = absS > this.env ? envAttack : envRelease;
      this.env = eCoeff * this.env + (1 - eCoeff) * absS;

      this.meterSumSq += s * s;
      this.meterSamples++;

      // Smooth Noise Gate (silences room noise between words cleanly)
      let targetGate = 1.0;
      if (gateEnabled) {
        const lvlDb = this.linToDb(this.env);
        if (lvlDb >= gateThreshDb) {
          this.holdCounter = holdSamples;
          targetGate = 1.0;
        } else if (this.holdCounter > 0) {
          this.holdCounter--;
          targetGate = 1.0;
        } else {
          const below = gateThreshDb - lvlDb;
          const knee = Math.min(1, below / 10);
          targetGate = 1.0 - knee * 0.975;
        }
      }
      const gCoeff = targetGate > this.gateGain ? gateAttack : gateRelease;
      this.gateGain = gCoeff * this.gateGain + (1 - gCoeff) * targetGate;
      s *= this.gateGain;

      // Write gated sample to pitch circular buffer
      this.buffer[this.writeIdx] = s;

      let outSample = s;
      if (doPitch) {
        const p1 = this.phase;
        const p2 = (this.phase + 0.5) % 1;
        const d1 = 64 + p1 * this.windowSamples;
        const d2 = 64 + p2 * this.windowSamples;
        const w1 = 0.5 - 0.5 * Math.cos(2 * Math.PI * p1);
        const w2 = 0.5 - 0.5 * Math.cos(2 * Math.PI * p2);
        outSample = this.readLinear(d1) * w1 + this.readLinear(d2) * w2;
        this.phase += pitchStep;
        if (this.phase >= 1) this.phase -= Math.floor(this.phase);
        if (this.phase < 0) this.phase += Math.ceil(-this.phase);
      }

      this.writeIdx = (this.writeIdx + 1) % this.bufSize;

      // Optional Bitcrusher / Sample-Rate Reduction
      if (doCrush) {
        this.crushCount++;
        if (this.crushCount >= holdRate) {
          this.crushCount = 0;
          this.crushHold = Math.round(outSample * quantSteps) / quantSteps;
        }
        outSample = this.crushHold;
      }

      // Soft peak safety limiter (-1 dB ceiling)
      if (Math.abs(outSample) > 0.86) {
        outSample = 0.89 * Math.tanh(outSample / 0.89);
      }

      // Identical centered output on BOTH channels (Left & Right)
      for (let c = 0; c < output.length; c++) {
        output[c][i] = outSample;
      }
    }

    this.frameCounter++;
    if (this.frameCounter >= 12) {
      this.frameCounter = 0;
      const rms = Math.sqrt(this.meterSumSq / Math.max(1, this.meterSamples));
      this.meterSumSq = 0;
      this.meterSamples = 0;
      this.port.postMessage({
        inputRmsDb: this.linToDb(rms),
        gateOpen: this.gateGain > 0.7
      });
    }

    return true;
  }
}

registerProcessor("bragi-voice-processor", BragiVoiceProcessor);
