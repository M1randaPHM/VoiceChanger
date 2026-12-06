class BragiOverloadProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "preDriveDb", defaultValue: 22, minValue: 0, maxValue: 48, automationRate: "k-rate" },
      { name: "clipMode", defaultValue: 0, minValue: 0, maxValue: 2, automationRate: "k-rate" }, // 0=soft, 1=hard, 2=fold
      { name: "ceilingDb", defaultValue: -0.1, minValue: -12, maxValue: 0, automationRate: "k-rate" }
    ];
  }

  constructor() {
    super();
    this.frameCounter = 0;
    this.clippedSamples = 0;
    this.totalSamples = 0;
    this.postSumSq = 0;
  }

  dbToLin(db) {
    return Math.pow(10, db / 20);
  }

  linToDb(lin) {
    return 20 * Math.log10(Math.max(lin, 1e-6));
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const frames = output[0].length;
    if (!input || input.length === 0 || !input[0]) {
      for (let c = 0; c < output.length; c++) output[c].fill(0);
      return true;
    }

    const driveLin = this.dbToLin(parameters.preDriveDb[0]);
    const clipMode = Math.round(parameters.clipMode[0]);
    const ceilingLin = Math.min(0.999, this.dbToLin(parameters.ceilingDb[0]));
    const clipThreshold = ceilingLin * 0.88;

    const chCount = output.length;

    for (let i = 0; i < frames; i++) {
      let monoCheck = 0;
      for (let c = 0; c < chCount; c++) {
        const inCh = input[c] || input[0];
        let x = inCh[i] * driveLin;

        if (clipMode === 0) {
          // Transparent broadcast soft maximizer (extremely loud, keeps consonants crisp)
          x = Math.tanh(x * 1.15);
          // Second subtle push to fill rail cleanly
          x = Math.tanh(x * 1.35) * ceilingLin;
        } else if (clipMode === 1) {
          // Pure rail-to-rail square hard clipper (maximum digital density)
          if (x > ceilingLin) x = ceilingLin;
          else if (x < -ceilingLin) x = -ceilingLin;
        } else {
          // Deep-fried chaotic wavefolder + rail clamp
          const folded = Math.sin(x * 1.55) + 0.38 * Math.tanh(x * 2.2);
          x = Math.max(-ceilingLin, Math.min(ceilingLin, folded * ceilingLin * 1.12));
        }

        output[c][i] = x;
        if (c === 0) monoCheck = x;
      }

      const absOut = Math.abs(monoCheck);
      if (absOut >= clipThreshold) this.clippedSamples++;
      this.postSumSq += monoCheck * monoCheck;
      this.totalSamples++;
    }

    this.frameCounter++;
    if (this.frameCounter >= 10) {
      this.frameCounter = 0;
      const clipRatio = this.clippedSamples / Math.max(1, this.totalSamples);
      const rmsDb = this.linToDb(Math.sqrt(this.postSumSq / Math.max(1, this.totalSamples)));
      this.clippedSamples = 0;
      this.totalSamples = 0;
      this.postSumSq = 0;
      this.port.postMessage({
        clipPct: Math.min(100, Math.round(clipRatio * 140)),
        rmsDb
      });
    }

    return true;
  }
}

registerProcessor("bragi-overload-processor", BragiOverloadProcessor);
