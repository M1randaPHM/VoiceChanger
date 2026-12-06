import { VOICE_PRESETS, PRESET_CATEGORIES, applyPresetToConfig } from "../state/voiceState.js";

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

function positionCatGlide(container, glideEl, immediate = false) {
  if (!container || !glideEl) return;
  const active = container.querySelector('.segmented-option[aria-checked="true"]');
  if (!active) return;
  const cRect = container.getBoundingClientRect();
  const aRect = active.getBoundingClientRect();
  if (cRect.width === 0) return;
  if (immediate) glideEl.style.transition = "none";
  glideEl.style.width = `${aRect.width}px`;
  glideEl.style.transform = `translate3d(${aRect.left - cRect.left - 3}px, 0, 0)`;
  if (immediate) {
    void glideEl.offsetWidth;
    glideEl.style.transition = "";
  }
}

export class BragiVoiceView {
  constructor({ engine, stageCanvas, getConfig, onConfigMutated, onRestartMicForNs }) {
    this.engine = engine;
    this.stageCanvas = stageCanvas;
    this.getConfig = getConfig;
    this.onConfigMutated = onConfigMutated;
    this.onRestartMicForNs = onRestartMicForNs;

    this.activeCategory = "all";

    this.els = {
      stagePresetName: document.getElementById("stage-preset-name"),
      stageDbReadout: document.getElementById("stage-db-readout"),

      swWebrtcNs: document.getElementById("sw-webrtc-ns"),
      swGate: document.getElementById("sw-gate"),
      rngGateThresh: document.getElementById("rng-gate-thresh"),
      valGateThresh: document.getElementById("val-gate-thresh"),
      gateStatusText: document.getElementById("gate-status-text"),
      gateBarFill: document.getElementById("gate-bar-fill"),

      fxSection: document.getElementById("voice-studio-grid"),
      swFxMaster: document.getElementById("sw-fx-master"),
      labelFxMaster: document.getElementById("label-fx-master"),
      btnResetPreset: document.getElementById("btn-reset-preset"),

      catBar: document.getElementById("preset-cat-bar"),
      catGlide: document.getElementById("preset-cat-glide"),
      presetStage: document.getElementById("preset-stage"),
      presetGlide: document.getElementById("preset-glide"),

      rngPitch: document.getElementById("rng-pitch"),
      valPitch: document.getElementById("val-pitch"),
      rngFormant: document.getElementById("rng-formant"),
      valFormant: document.getElementById("val-formant"),
      rngTone: document.getElementById("rng-tone"),
      valTone: document.getElementById("val-tone"),
      rngRobot: document.getElementById("rng-robot"),
      valRobot: document.getElementById("val-robot"),
      rngModDepth: document.getElementById("rng-mod-depth"),
      valModDepth: document.getElementById("val-mod-depth"),
      rngGlitch: document.getElementById("rng-glitch"),
      valGlitch: document.getElementById("val-glitch"),
      rngDrive: document.getElementById("rng-drive"),
      valDrive: document.getElementById("val-drive"),
      rngCrush: document.getElementById("rng-crush"),
      valCrush: document.getElementById("val-crush"),
      rngSpace: document.getElementById("rng-space"),
      valSpace: document.getElementById("val-space"),
      rngMix: document.getElementById("rng-mix"),
      valMix: document.getElementById("val-mix"),
      rngOutGain: document.getElementById("rng-out-gain"),
      valOutGain: document.getElementById("val-out-gain"),

      // Stereo L/R Balance & 8D Auto-Pan
      swAutoPan8d: document.getElementById("sw-autopan-8d"),
      segPanQuick: document.getElementById("seg-pan-quick"),
      segPanGlide: document.getElementById("seg-pan-glide"),
      panQuickOptions: Array.from(document.querySelectorAll("#seg-pan-quick .segmented-option")),
      rngPan: document.getElementById("rng-pan"),
      valPan: document.getElementById("val-pan"),
      panFillL: document.getElementById("pan-fill-l"),
      panFillR: document.getElementById("pan-fill-r")
    };

    this.presetItems = [];
    this.renderCategoryBar();
    this.renderPresetDeck();
    this.bindEvents();
    this.syncFromConfig(true);
  }

  renderCategoryBar() {
    const glide = this.els.catGlide;
    this.els.catBar.innerHTML = "";
    this.els.catBar.appendChild(glide);

    PRESET_CATEGORIES.forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "segmented-option";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", cat.id === this.activeCategory ? "true" : "false");
      btn.dataset.category = cat.id;
      btn.textContent = cat.label;
      btn.addEventListener("click", () => {
        this.activeCategory = cat.id;
        this.els.catBar.querySelectorAll(".segmented-option").forEach((b) => {
          b.setAttribute("aria-checked", b.dataset.category === cat.id ? "true" : "false");
        });
        positionCatGlide(this.els.catBar, this.els.catGlide);
        this.renderPresetDeck();
        this.syncFromConfig(true);
      });
      this.els.catBar.appendChild(btn);
    });
  }

  renderPresetDeck() {
    const glide = this.els.presetGlide;
    this.els.presetStage.innerHTML = "";
    this.els.presetStage.appendChild(glide);
    this.presetItems = [];

    const list = Object.values(VOICE_PRESETS).filter(
      (p) => this.activeCategory === "all" || p.category === this.activeCategory
    );

    list.forEach((preset, idx) => {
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
      item.addEventListener("click", () => this.selectPreset(preset.id));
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
          this.selectPreset(preset.id);
        }
      });
      this.els.presetStage.appendChild(item);
      this.presetItems.push(item);
    });
  }

  movePresetGlide(targetEl, immediate = false) {
    if (!this.els.presetGlide) return;
    if (!targetEl) {
      this.els.presetGlide.style.opacity = "0";
      return;
    }
    const stageRect = this.els.presetStage.getBoundingClientRect();
    const itemRect = targetEl.getBoundingClientRect();
    if (stageRect.width === 0) return;

    const x = itemRect.left - stageRect.left;
    const y = itemRect.top - stageRect.top;

    if (immediate) this.els.presetGlide.style.transition = "none";
    this.els.presetGlide.style.opacity = "1";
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
    this.stageCanvas.triggerImpulse(0.7);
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
    this.presetItems.forEach((item, idx) => {
      const match = item.dataset.preset === c.presetId;
      item.setAttribute("aria-checked", match ? "true" : "false");
      item.setAttribute("tabindex", match || (idx === 0 && !activeItem) ? "0" : "-1");
      if (match) activeItem = item;
    });
    this.movePresetGlide(activeItem, immediateGlide);
    positionCatGlide(this.els.catBar, this.els.catGlide, immediateGlide);

    // Sliders
    e.rngPitch.value = c.fx.pitchSt;
    e.valPitch.textContent = `${c.fx.pitchSt > 0 ? "+" : ""}${c.fx.pitchSt} st`;

    const fm = c.fx.formant || 0;
    e.rngFormant.value = fm;
    e.valFormant.textContent = `${fm > 0 ? "+" : ""}${fm}%`;

    e.rngTone.value = c.fx.tone;
    e.valTone.textContent = `${c.fx.tone > 0 ? "+" : ""}${c.fx.tone}%`;

    e.rngRobot.value = c.fx.robotHz;
    e.valRobot.textContent = c.fx.robotHz > 0 ? `${c.fx.robotHz} Hz` : "Off";

    const modD = c.fx.modDepth || 0;
    e.rngModDepth.value = modD;
    e.valModDepth.textContent = `${modD}%`;

    const gl = c.fx.glitch || 0;
    e.rngGlitch.value = gl;
    e.valGlitch.textContent = `${gl}%`;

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

    // Stereo L/R Balance
    const panVal = c.pan || 0;
    const is8d = Boolean(c.autoPan8d);
    setSwitch(e.swAutoPan8d, is8d);
    e.rngPan.value = panVal;
    e.rngPan.disabled = is8d;
    if (is8d) {
      e.valPan.textContent = "8D ativo";
    } else if (panVal === 0) {
      e.valPan.textContent = "Centro";
    } else if (panVal < 0) {
      e.valPan.textContent = `${Math.abs(panVal)}% E`;
    } else {
      e.valPan.textContent = `${panVal}% D`;
    }

    let matchedQuick = false;
    e.panQuickOptions.forEach((btn) => {
      const target = Number(btn.dataset.pan);
      const isMatch = !is8d && panVal === target;
      btn.setAttribute("aria-checked", isMatch ? "true" : "false");
      if (isMatch) matchedQuick = true;
    });
    if (matchedQuick) {
      e.segPanGlide.style.opacity = "1";
      positionCatGlide(e.segPanQuick, e.segPanGlide, immediateGlide);
    } else {
      e.segPanGlide.style.opacity = "0";
    }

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

    // Live L/R channel mini meters
    const lNorm = Math.min(1, (t.leftRms || 0) * 4.5);
    const rNorm = Math.min(1, (t.rightRms || 0) * 4.5);
    if (this.els.panFillL) this.els.panFillL.style.transform = `scaleX(${lNorm.toFixed(3)})`;
    if (this.els.panFillR) this.els.panFillR.style.transform = `scaleX(${rNorm.toFixed(3)})`;

    if (this.getConfig().autoPan8d) {
      const ep = Math.round((t.effectivePan || 0) * 100);
      this.els.rngPan.value = ep;
      syncRangeFill(this.els.rngPan);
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

    e.swFxMaster.addEventListener("click", () => {
      const c = this.getConfig();
      c.fxEnabled = !c.fxEnabled;
      this.syncFromConfig();
      commit();
    });

    e.btnResetPreset.addEventListener("click", () => {
      this.selectPreset(this.getConfig().presetId);
    });

    bindRange(e.rngPitch, (v) => { this.getConfig().fx.pitchSt = v; });
    bindRange(e.rngFormant, (v) => { this.getConfig().fx.formant = v; });
    bindRange(e.rngTone, (v) => { this.getConfig().fx.tone = v; });
    bindRange(e.rngRobot, (v) => { this.getConfig().fx.robotHz = v; });
    bindRange(e.rngModDepth, (v) => {
      const fx = this.getConfig().fx;
      fx.modDepth = v;
      if (v > 0 && fx.modMode === "off") fx.modMode = "flanger";
    });
    bindRange(e.rngGlitch, (v) => { this.getConfig().fx.glitch = v; });
    bindRange(e.rngDrive, (v) => { this.getConfig().fx.drive = v; });
    bindRange(e.rngCrush, (v) => { this.getConfig().fx.crush = v; });
    bindRange(e.rngSpace, (v) => { this.getConfig().fx.space = v; });
    bindRange(e.rngMix, (v) => { this.getConfig().fx.mix = v; });
    bindRange(e.rngOutGain, (v) => { this.getConfig().outputGainPct = v; });

    e.swAutoPan8d.addEventListener("click", () => {
      const c = this.getConfig();
      c.autoPan8d = !c.autoPan8d;
      this.syncFromConfig();
      commit();
    });

    e.panQuickOptions.forEach((btn) => {
      btn.addEventListener("click", () => {
        const c = this.getConfig();
        c.autoPan8d = false;
        c.pan = Number(btn.dataset.pan);
        this.syncFromConfig();
        commit();
      });
    });

    bindRange(e.rngPan, (v) => {
      const c = this.getConfig();
      c.autoPan8d = false;
      c.pan = v;
    });

    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => {
        const active = this.els.presetStage.querySelector('.preset-item[aria-checked="true"]');
        this.movePresetGlide(active, true);
        positionCatGlide(this.els.catBar, this.els.catGlide, true);
        positionCatGlide(this.els.segPanQuick, this.els.segPanGlide, true);
      });
      ro.observe(this.els.presetStage);
    }

    window.addEventListener("resize", () => {
      const active = this.els.presetStage.querySelector('.preset-item[aria-checked="true"]');
      this.movePresetGlide(active, true);
      positionCatGlide(this.els.catBar, this.els.catGlide, true);
      positionCatGlide(this.els.segPanQuick, this.els.segPanGlide, true);
    });
  }
}
