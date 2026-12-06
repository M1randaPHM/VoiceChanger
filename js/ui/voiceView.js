import { VOICE_PRESETS, applyPresetToConfig } from "../state/voiceState.js";

function syncRangeFill(input) {
  const min = parseFloat(input.min || "0");
  const max = parseFloat(input.max || "100");
  const val = parseFloat(input.value || "0");
  const pct = max === min ? 0 : ((val - min) / (max - min)) * 100;
  input.style.setProperty("--fill", `${pct.toFixed(1)}%`);
}

function setSwitch(btn, checked) {
  if (btn) btn.setAttribute("aria-checked", checked ? "true" : "false");
}

export class BragiVoiceView {
  constructor({ engine, stageCanvas, getConfig, onConfigMutated, onRestartMicForNs }) {
    this.engine = engine;
    this.stageCanvas = stageCanvas;
    this.getConfig = getConfig;
    this.onConfigMutated = onConfigMutated;
    this.onRestartMicForNs = onRestartMicForNs;

    this.els = {
      stagePresetName: document.getElementById("stage-preset-name"),
      stageDbReadout: document.getElementById("stage-db-readout"),

      // Noise Reduction strip
      swWebrtcNs: document.getElementById("sw-webrtc-ns"),
      swGate: document.getElementById("sw-gate"),
      rngGateThresh: document.getElementById("rng-gate-thresh"),
      valGateThresh: document.getElementById("val-gate-thresh"),
      gateStatusText: document.getElementById("gate-status-text"),
      gateBarFill: document.getElementById("gate-bar-fill"),

      // Preset Deck
      fxSection: document.getElementById("voice-studio-grid"),
      swFxMaster: document.getElementById("sw-fx-master"),
      labelFxMaster: document.getElementById("label-fx-master"),
      btnResetPreset: document.getElementById("btn-reset-preset"),
      presetStage: document.getElementById("preset-stage"),
      presetGlide: document.getElementById("preset-glide"),

      // Fine-tune FX controls
      rngPitch: document.getElementById("rng-pitch"),
      valPitch: document.getElementById("val-pitch"),
      rngTone: document.getElementById("rng-tone"),
      valTone: document.getElementById("val-tone"),
      rngRobot: document.getElementById("rng-robot"),
      valRobot: document.getElementById("val-robot"),
      rngDrive: document.getElementById("rng-drive"),
      valDrive: document.getElementById("val-drive"),
      rngCrush: document.getElementById("rng-crush"),
      valCrush: document.getElementById("val-crush"),
      rngSpace: document.getElementById("rng-space"),
      valSpace: document.getElementById("val-space"),
      rngMix: document.getElementById("rng-mix"),
      valMix: document.getElementById("val-mix"),
      rngOutGain: document.getElementById("rng-out-gain"),
      valOutGain: document.getElementById("val-out-gain")
    };

    this.presetItems = [];
    this.renderPresetDeck();
    this.bindEvents();
    this.syncFromConfig();
  }

  renderPresetDeck() {
    const glide = this.els.presetGlide;
    this.els.presetStage.innerHTML = "";
    this.els.presetStage.appendChild(glide);
    this.presetItems = [];

    Object.values(VOICE_PRESETS).forEach((preset) => {
      const item = document.createElement("div");
      item.className = "preset-item";
      item.setAttribute("role", "radio");
      item.setAttribute("tabindex", "-1");
      item.setAttribute("aria-checked", "false");
      item.dataset.preset = preset.id;
      item.innerHTML = `
        <span class="preset-name">${preset.name}</span>
        <span class="preset-sub">${preset.subtitle}</span>
      `;
      this.els.presetStage.appendChild(item);
      this.presetItems.push(item);
    });
  }

  movePresetGlide(targetEl, immediate = false) {
    if (!targetEl || !this.els.presetGlide) return;
    const stageRect = this.els.presetStage.getBoundingClientRect();
    const itemRect = targetEl.getBoundingClientRect();
    if (stageRect.width === 0) return;

    const x = itemRect.left - stageRect.left;
    const y = itemRect.top - stageRect.top;

    if (immediate) this.els.presetGlide.style.transition = "none";
    this.els.presetGlide.style.width = `${itemRect.width}px`;
    this.els.presetGlide.style.height = `${itemRect.height}px`;
    this.els.presetGlide.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    if (immediate) {
      void this.els.presetGlide.offsetWidth;
      this.els.presetGlide.style.transition = "";
    }
  }

  selectPreset(presetId, immediateGlide = false) {
    const cfg = this.getConfig();
    applyPresetToConfig(cfg, presetId);
    this.syncFromConfig(immediateGlide);
    this.stageCanvas.triggerImpulse(0.65);
    if (this.onConfigMutated) this.onConfigMutated();
  }

  syncFromConfig(immediateGlide = false) {
    const c = this.getConfig();
    const e = this.els;
    const p = VOICE_PRESETS[c.presetId] || VOICE_PRESETS.limpo;

    e.stagePresetName.textContent = c.fxEnabled ? p.name : "Bypass";

    // Noise Reduction
    setSwitch(e.swWebrtcNs, c.noise.webrtcNs);
    setSwitch(e.swGate, c.noise.gateEnabled);
    e.rngGateThresh.value = c.noise.gateThresholdDb;
    e.valGateThresh.textContent = `${c.noise.gateThresholdDb} dB`;
    e.rngGateThresh.disabled = !c.noise.gateEnabled;

    // Master FX switch
    setSwitch(e.swFxMaster, c.fxEnabled);
    e.labelFxMaster.textContent = c.fxEnabled ? "Ativo" : "Desligado";
    e.fxSection.classList.toggle("is-bypassed", !c.fxEnabled);

    // Active preset highlight
    let activeItem = null;
    this.presetItems.forEach((item) => {
      const match = item.dataset.preset === c.presetId;
      item.setAttribute("aria-checked", match ? "true" : "false");
      item.setAttribute("tabindex", match ? "0" : "-1");
      if (match) activeItem = item;
    });
    if (activeItem) {
      this.movePresetGlide(activeItem, immediateGlide);
    }

    // Sliders
    e.rngPitch.value = c.fx.pitchSt;
    e.valPitch.textContent = `${c.fx.pitchSt > 0 ? "+" : ""}${c.fx.pitchSt} st`;

    e.rngTone.value = c.fx.tone;
    e.valTone.textContent = `${c.fx.tone > 0 ? "+" : ""}${c.fx.tone}%`;

    e.rngRobot.value = c.fx.robotHz;
    e.valRobot.textContent = c.fx.robotHz > 0 ? `${c.fx.robotHz} Hz` : "Off";

    e.rngDrive.value = c.fx.drive;
    e.valDrive.textContent = `${c.fx.drive}%`;

    e.rngCrush.value = c.fx.crush;
    e.valCrush.textContent = `${c.fx.crush}%`;

    e.rngSpace.value = c.fx.space;
    e.valSpace.textContent = `${c.fx.space}%`;

    e.rngMix.value = c.fx.mix;
    e.valMix.textContent = `${c.fx.mix}%`;

    e.rngOutGain.value = c.outputGainPct;
    e.valOutGain.textContent = `${c.outputGainPct}%`;

    document.querySelectorAll('input[type="range"]').forEach(syncRangeFill);
  }

  updateLiveMeters() {
    const t = this.engine.telemetry;
    const outDb = Math.max(-60, t.outputRmsDb);
    this.els.stageDbReadout.textContent = `${outDb.toFixed(1)} dB`;

    const gateOn = this.getConfig().noise.gateEnabled;
    if (!gateOn) {
      this.els.gateStatusText.textContent = "Desligado";
      this.els.gateBarFill.style.transform = "scaleX(0)";
      this.els.gateBarFill.classList.remove("is-closed");
    } else {
      const open = t.gateOpen;
      this.els.gateStatusText.textContent = open ? "Aberto" : "Fechado";
      const norm = open ? Math.max(0.28, Math.min(1, (t.inputRmsDb + 60) / 52)) : 0.1;
      this.els.gateBarFill.style.transform = `scaleX(${norm.toFixed(3)})`;
      this.els.gateBarFill.classList.toggle("is-closed", !open);
    }
  }

  bindEvents() {
    const e = this.els;
    const commit = () => {
      if (this.onConfigMutated) this.onConfigMutated();
    };

    const bindRange = (input, setter) => {
      input.addEventListener("input", () => {
        syncRangeFill(input);
        setter(Number(input.value));
        this.syncFromConfig();
        commit();
      });
    };

    // Noise Reduction controls
    e.swWebrtcNs.addEventListener("click", () => {
      const c = this.getConfig();
      c.noise.webrtcNs = !c.noise.webrtcNs;
      this.syncFromConfig();
      commit();
      if (this.onRestartMicForNs) this.onRestartMicForNs();
    });

    e.swGate.addEventListener("click", () => {
      const c = this.getConfig();
      c.noise.gateEnabled = !c.noise.gateEnabled;
      this.syncFromConfig();
      commit();
    });

    bindRange(e.rngGateThresh, (v) => { this.getConfig().noise.gateThresholdDb = v; });

    // Master FX & Reset
    e.swFxMaster.addEventListener("click", () => {
      const c = this.getConfig();
      c.fxEnabled = !c.fxEnabled;
      this.syncFromConfig();
      commit();
    });

    e.btnResetPreset.addEventListener("click", () => {
      this.selectPreset(this.getConfig().presetId);
    });

    // Preset items click & arrow keyboard navigation
    this.presetItems.forEach((item, idx) => {
      item.addEventListener("click", () => this.selectPreset(item.dataset.preset));
      item.addEventListener("keydown", (ev) => {
        if (ev.key === "ArrowRight" || ev.key === "ArrowDown") {
          ev.preventDefault();
          const next = this.presetItems[(idx + 1) % this.presetItems.length];
          next.focus();
          this.selectPreset(next.dataset.preset);
        } else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") {
          ev.preventDefault();
          const prev = this.presetItems[(idx - 1 + this.presetItems.length) % this.presetItems.length];
          prev.focus();
          this.selectPreset(prev.dataset.preset);
        } else if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          this.selectPreset(item.dataset.preset);
        }
      });
    });

    // Fine-tune sliders
    bindRange(e.rngPitch, (v) => { this.getConfig().fx.pitchSt = v; });
    bindRange(e.rngTone, (v) => { this.getConfig().fx.tone = v; });
    bindRange(e.rngRobot, (v) => { this.getConfig().fx.robotHz = v; });
    bindRange(e.rngDrive, (v) => { this.getConfig().fx.drive = v; });
    bindRange(e.rngCrush, (v) => { this.getConfig().fx.crush = v; });
    bindRange(e.rngSpace, (v) => { this.getConfig().fx.space = v; });
    bindRange(e.rngMix, (v) => { this.getConfig().fx.mix = v; });
    bindRange(e.rngOutGain, (v) => { this.getConfig().outputGainPct = v; });

    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => {
        const active = this.els.presetStage.querySelector('.preset-item[aria-checked="true"]');
        this.movePresetGlide(active, true);
      });
      ro.observe(this.els.presetStage);
    }

    window.addEventListener("resize", () => {
      const active = this.els.presetStage.querySelector('.preset-item[aria-checked="true"]');
      this.movePresetGlide(active, true);
    });
  }
}
