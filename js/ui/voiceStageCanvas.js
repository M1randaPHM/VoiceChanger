export class BragiVoiceStageCanvas {
  constructor({ canvas, engine, getConfig }) {
    this.canvas = canvas;
    this.engine = engine;
    this.getConfig = getConfig;

    this.ctx2d = null;
    this.width = 0;
    this.height = 0;
    this.timeBuf = null;
    this.freqBuf = null;

    this.phase = 0;
    this.impulse = 0;
    this.meterPeak = 0;
    this.meterHold = 0;
    this.prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  triggerImpulse(amount = 0.65) {
    this.impulse = Math.min(1, this.impulse + amount);
  }

  resize() {
    if (!this.canvas || !this.canvas.parentElement) return;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx2d = this.canvas.getContext("2d");
    this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  render() {
    if (!this.ctx2d || this.width <= 1 || this.height <= 1) return;
    const ctx = this.ctx2d;
    const w = this.width;
    const h = this.height;
    const cfg = this.getConfig();
    const preset = cfg ? cfg.presetId : "limpo";
    const fxActive = cfg && cfg.fxEnabled && !this.engine.bypassed;

    ctx.clearRect(0, 0, w, h);

    const drawW = w - 38;
    const centerY = h * 0.54;

    ctx.strokeStyle = "rgba(186, 224, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(drawW, centerY);
    ctx.stroke();

    let rms = 0;
    let peak = 0;
    const analyser = this.engine.nodes.analyser;
    if (analyser && (this.engine.running || this.engine.isLoopbackPlaying)) {
      if (!this.timeBuf || this.timeBuf.length !== analyser.fftSize) {
        this.timeBuf = new Float32Array(analyser.fftSize);
        this.freqBuf = new Uint8Array(analyser.frequencyBinCount);
      }
      analyser.getFloatTimeDomainData(this.timeBuf);
      analyser.getByteFrequencyData(this.freqBuf);

      let sum = 0;
      for (let i = 0; i < this.timeBuf.length; i++) {
        const s = this.timeBuf[i];
        sum += s * s;
        const a = Math.abs(s);
        if (a > peak) peak = a;
      }
      rms = Math.sqrt(sum / this.timeBuf.length);
    }

    this.impulse *= 0.93;
    const energy = Math.min(1, rms * 5.0 + this.impulse * 0.52);
    this.meterPeak = Math.max(peak, this.meterPeak * 0.88);
    this.meterHold = peak > this.meterHold ? peak : Math.max(0, this.meterHold - 0.0045);

    if (!this.prefersReduced) {
      const speedMul = preset === "subaquatico" ? 0.55 : preset === "ventilador" ? 1.8 : 1;
      this.phase += (0.02 + energy * 0.048) * speedMul;
    }

    // Spectrum bars reflected along bottom
    if (this.freqBuf && (this.engine.running || this.engine.isLoopbackPlaying)) {
      const bars = 64;
      const step = Math.floor((this.freqBuf.length * 0.32) / bars);
      const barW = drawW / bars;
      const isCrimsonAccent = fxActive && (preset === "demonio" || preset === "falhando");
      for (let b = 0; b < bars; b++) {
        const v = this.freqBuf[b * step] / 255;
        const bh = v * (h * 0.28);
        if (bh > 1) {
          ctx.fillStyle = isCrimsonAccent
            ? `rgba(244, 63, 94, ${0.07 + v * 0.18})`
            : `rgba(86, 204, 242, ${0.07 + v * 0.2})`;
          ctx.fillRect(b * barW + 2, h - bh, Math.max(2, barW - 4), bh);
        }
      }
    }

    const activeStyle = fxActive ? preset : "limpo";
    const layers =
      activeStyle === "caverna" || activeStyle === "catedral"
        ? 4
        : activeStyle === "espectro" || activeStyle === "demonio" || activeStyle === "alienigena"
          ? 3
          : 2;
    const isCrimson = activeStyle === "demonio" || activeStyle === "falhando";

    for (let layer = 0; layer < layers; layer++) {
      ctx.beginPath();
      const points = activeStyle === "robo" || activeStyle === "retro" || activeStyle === "falhando" ? 52 : 120;
      const amp = (14 + energy * (h * 0.36)) * (1 - layer * 0.22);
      const alpha = (this.engine.bypassed ? 0.5 : 0.9) - layer * 0.22;

      if (isCrimson && layer > 0) {
        ctx.strokeStyle = `rgba(244, 63, 94, ${alpha * 0.72})`;
      } else if (activeStyle === "feminina" && layer === 0) {
        ctx.strokeStyle = `rgba(214, 245, 255, ${alpha})`;
      } else {
        ctx.strokeStyle = layer === 0
          ? `rgba(155, 228, 255, ${alpha})`
          : `rgba(86, 204, 242, ${alpha * 0.65})`;
      }
      ctx.lineWidth = layer === 0 ? 2.1 : 1.25;
      ctx.shadowColor = layer === 0 ? (isCrimson ? "rgba(244, 63, 94, 0.32)" : "rgba(86, 204, 242, 0.38)") : "transparent";
      ctx.shadowBlur = layer === 0 ? 11 : 0;

      for (let i = 0; i <= points; i++) {
        const t = i / points;
        const x = t * drawW;
        const env = Math.sin(t * Math.PI);

        let liveSample = 0;
        if (this.timeBuf && rms > 0.0025) {
          const idx = Math.floor(t * (this.timeBuf.length - 1));
          liveSample = this.timeBuf[idx] * 2.1;
        }

        let freqMul = 11;
        if (activeStyle === "gigante" || activeStyle === "demonio" || activeStyle === "trailer") freqMul = 6.5;
        else if (activeStyle === "subaquatico") freqMul = 5.0;
        else if (activeStyle === "agudo" || activeStyle === "feminina") freqMul = 19;

        let wave = Math.sin(t * freqMul - this.phase * (1 + layer * 0.18) + layer * 1.15);

        if (activeStyle === "robo") {
          wave = Math.round(wave * 2) / 2;
        } else if (activeStyle === "retro") {
          wave = Math.round(wave * 3) / 3;
        } else if (activeStyle === "falhando") {
          const gateDrop = Math.sin(t * 23 + this.phase * 4.5) > 0.52 ? 0.08 : 1;
          wave = (Math.round(wave * 2.5) / 2.5) * gateDrop;
        } else if (activeStyle === "ventilador") {
          const chop = 0.25 + 0.75 * Math.abs(Math.sin(t * 30 - this.phase * 3.8));
          wave *= chop;
        } else if (activeStyle === "alienigena") {
          wave = Math.sin(t * 15 - this.phase * 1.6 + Math.sin(t * 6 + this.phase) * 2.1);
        } else if (activeStyle === "subaquatico") {
          wave = Math.sin(t * 5 - this.phase + Math.sin(t * 3 - this.phase * 0.7) * 1.2);
        } else if (activeStyle === "radio" || activeStyle === "megafone" || activeStyle === "telefone" || activeStyle === "astronauta") {
          wave = Math.tanh(wave * 2.4) + Math.sin(t * 52 + this.phase * 3.5) * 0.18 * energy;
        } else if (activeStyle === "espectro" || activeStyle === "catedral") {
          wave = Math.sin(t * 12 - this.phase + layer * 1.9) * Math.cos(t * 4.5 + this.phase * 0.5);
        }

        const y = centerY + (wave * (0.28 + energy * 0.72) + liveSample) * amp * env;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // Right-edge Vertical Peak Meter
    const meterX = w - 20;
    const meterTop = 20;
    const meterH = h - 40;
    ctx.fillStyle = "rgba(17, 26, 39, 0.9)";
    ctx.fillRect(meterX, meterTop, 6, meterH);

    const norm = Math.min(1, this.meterPeak * 1.45);
    const fillH = norm * meterH;
    ctx.fillStyle = this.meterPeak > 0.88 ? "#F43F5E" : "#56CCF2";
    ctx.fillRect(meterX, meterTop + meterH - fillH, 6, fillH);

    const holdY = meterTop + meterH - Math.min(1, this.meterHold * 1.45) * meterH;
    ctx.fillStyle = this.meterHold > 0.88 ? "#F43F5E" : "#9BE4FF";
    ctx.fillRect(meterX - 1, holdY, 8, 2);
  }
}
