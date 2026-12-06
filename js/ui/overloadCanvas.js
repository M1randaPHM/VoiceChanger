export class BragiOverloadCanvas {
  constructor({ canvas, engine, getOverloadConfig }) {
    this.canvas = canvas;
    this.engine = engine;
    this.getOverloadConfig = getOverloadConfig;

    this.ctx2d = null;
    this.width = 0;
    this.height = 0;
    this.timeBuf = null;
    this.phase = 0;
    this.impulse = 0;
    this.prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  triggerImpulse(amount = 0.7) {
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
    const ov = this.getOverloadConfig();
    if (!ov) return;

    ctx.clearRect(0, 0, w, h);

    const engaged = this.engine.isOverloadEngaged();
    const p = ov.params;
    const ceilLin = Math.pow(10, (p.outputCeilingDb ?? -0.1) / 20);
    const centerY = h * 0.62;
    const maxAmp = h * 0.28;
    const railOffset = Math.max(12, ceilLin * maxAmp);
    const topRailY = centerY - railOffset;
    const botRailY = centerY + railOffset;

    // Center horizon hairline
    ctx.strokeStyle = "rgba(186, 224, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(w, centerY);
    ctx.stroke();

    // Crimson Ceiling Rails (+ceiling / -ceiling)
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = engaged ? "rgba(244, 63, 94, 0.65)" : "rgba(244, 63, 94, 0.28)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, topRailY);
    ctx.lineTo(w, topRailY);
    ctx.moveTo(0, botRailY);
    ctx.lineTo(w, botRailY);
    ctx.stroke();
    ctx.restore();

    // Subtle shaded danger zone outside rails
    if (engaged) {
      ctx.fillStyle = "rgba(244, 63, 94, 0.05)";
      ctx.fillRect(0, 0, w, topRailY);
      ctx.fillRect(0, botRailY, w, h - botRailY);
    }

    // Grab live audio waveform if running
    let hasLive = false;
    let liveRms = 0;
    const analyser = this.engine.nodes.analyser;
    if (analyser && (this.engine.running || this.engine.isLoopbackPlaying)) {
      if (!this.timeBuf || this.timeBuf.length !== analyser.fftSize) {
        this.timeBuf = new Float32Array(analyser.fftSize);
      }
      analyser.getFloatTimeDomainData(this.timeBuf);
      let sum = 0;
      for (let i = 0; i < this.timeBuf.length; i++) sum += this.timeBuf[i] * this.timeBuf[i];
      liveRms = Math.sqrt(sum / this.timeBuf.length);
      hasLive = liveRms > 0.002;
    }

    this.impulse *= 0.92;
    if (!this.prefersReduced) {
      this.phase += engaged ? 0.055 : 0.022;
    }

    // Draw oscilloscope waveform (simulated preview shape at rest, true clipped PCM when live)
    const points = 240;
    const drivePreview = Math.pow(10, (p.preDriveDb || 0) / 30);
    const clipThreshold = ceilLin * 0.86;

    ctx.lineWidth = 2.1;
    let prevX = 0;
    let prevY = centerY;

    for (let i = 0; i <= points; i++) {
      const t = i / points;
      const x = t * w;
      let val = 0;

      if (hasLive) {
        const idx = Math.floor(t * (this.timeBuf.length - 1));
        val = this.timeBuf[idx];
      } else {
        const env = Math.sin(t * Math.PI);
        const raw = Math.sin(t * 14 - this.phase) * (0.32 + this.impulse * 0.65) * env;
        if (engaged || this.impulse > 0.05) {
          const driven = raw * Math.min(7, drivePreview);
          if (p.clipMode === "hard") {
            val = Math.max(-ceilLin, Math.min(ceilLin, driven));
          } else if (p.clipMode === "fold") {
            val = Math.max(-ceilLin, Math.min(ceilLin, Math.sin(driven * 1.55) * ceilLin));
          } else {
            val = Math.tanh(driven * 1.2) * ceilLin;
          }
        } else {
          val = raw * 0.6;
        }
      }

      const y = centerY - val * maxAmp;
      const isClipping = engaged && Math.abs(val) >= clipThreshold;

      if (i > 0) {
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.lineTo(x, y);
        ctx.strokeStyle = isClipping ? "#F43F5E" : engaged ? "#9BE4FF" : "rgba(86, 204, 242, 0.72)";
        ctx.shadowColor = isClipping ? "rgba(244, 63, 94, 0.6)" : "rgba(86, 204, 242, 0.25)";
        ctx.shadowBlur = isClipping ? 10 : 4;
        ctx.stroke();
      }

      prevX = x;
      prevY = y;
    }
    ctx.shadowBlur = 0;
  }
}
