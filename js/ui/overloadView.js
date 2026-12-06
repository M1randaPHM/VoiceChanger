import { OVERLOAD_PRESETS, applyOverloadPreset } from "../state/overloadState.js";
import { VOICE_PRESETS } from "../state/voiceState.js";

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

function positionGlide(container, glideEl, selector, immediate = false) {
  if (!container || !glideEl) return;
  const active = container.querySelector(selector);
  if (!active) return;
  const cRect = container.getBoundingClientRect();
  const aRect = active.getBoundingClientRect();
  if (cRect.width === 0) return;
  if (immediate) glideEl.style.transition = "none";
  glideEl.style.width = `${aRect.width}px`;
  glideEl.style.height = `${aRect.height}px`;
  glideEl.style.transform = `translate3d(${aRect.left - cRect.left}px, ${aRect.top - cRect.top}px, 0)`;
  if (immediate) {
    void glideEl.offsetWidth;
    glideEl.style.transition = "";
  }
}

export class BragiOverloadView {
  constructor({ engine, canvasView, getOverloadConfig, getVoiceConfig, onMutated }) {
    this.engine = engine;
    this.canvasView = canvasView;
    this.getOverloadConfig = getOverloadConfig;
    this.getVoiceConfig = getVoiceConfig;
    this.onMutated = onMutated;

    this.els = {
      tabBtn: document.querySelector('.module-tab[data-module="overload"]'),
      stagePresetName: document.getElementById("ov-stage-preset"),
      stageSatReadout: document.getElementById("ov-stage-sat"),
      btnPushClip: document.getElementById("btn-push-clip"),

      chainReadout: document.getElementById("ov-chain-readout"),
      swMaster: document.getElementById("sw-ov-master"),
      labelMaster: document.getElementById("label-ov-master"),
      rngMonitorVol: document.getElementById("rng-ov-monitor"),
      valMonitorVol: document.getElementById("val-ov-monitor"),

      gridSection: document.getElementById("overload-studio-grid"),
      presetStage: document.getElementById("ov-preset-stage"),
      presetGlide: document.getElementById("ov-preset-glide"),
      btnReset: document.getElementById("btn-ov-reset"),

      segClipMode: document.getElementById("seg-clip-mode"),
      segClipGlide: document.getElementById("seg-clip-glide"),
      clipModeOptions: Array.from(document.querySelectorAll("#seg-clip-mode .segmented-option")),

      rngDrive: document.getElementById("rng-ov-drive"),
      valDrive: document.getElementById("val-ov-drive"),
      rngWall: document.getElementById("rng-ov-wall"),
      valWall: document.getElementById("val-ov-wall"),
      rngBass: document.getElementById("rng-ov-bass"),
      valBass: document.getElementById("val-ov-bass"),
      rngMidHigh: document.getElementById("rng-ov-midhigh"),
      valMidHigh: document.getElementById("val-ov-midhigh"),
      rngTreble: document.getElementById("rng-ov-treble"),
      valTreble: document.getElementById("val-ov-treble"),
      rngHp: document.getElementById("rng-ov-hp"),
      valHp: document.getElementById("val-ov-hp"),
      rngCeiling: document.getElementById("rng-ov-ceiling"),
      valCeiling: document.getElementById("val-ov-ceiling"),

      satFill: document.getElementById("ov-sat-fill"),
      satReadout: document.getElementById("ov-sat-readout"),
      swAntiAgc: document.getElementById("sw-ov-antiagc")
    };

    this.presetItems = [];
    this.renderPresetDeck();
    this.bindEvents();
    this.syncFromConfig(true);
  }

  renderPresetDeck() {
    const glide = this.els.presetGlide;
    this.els.presetStage.innerHTML = "";
    this.els.presetStage.appendChild(glide);
    this.presetItems = [];

    Object.values(OVERLOAD_PRESETS).forEach((preset, idx) => {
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

  selectPreset(presetId) {
    const cfg = this.getOverloadConfig();
    applyOverloadPreset(cfg, presetId);
    this.syncFromConfig(false);
    this.canvasView.triggerImpulse(0.85);
    if (this.onMutated) this.onMutated();
  }

  syncFromConfig(immediate = false) {
    const c = this.getOverloadConfig();
    const p = c.params;
    const e = this.els;
    const presetMeta = OVERLOAD_PRESETS[c.presetId] || OVERLOAD_PRESETS.alto_limpo;
    const engaged = this.engine.isOverloadEngaged() || c.enabled;

    e.stagePresetName.textContent = presetMeta.name;
    setSwitch(e.swMaster, c.enabled);
    e.labelMaster.textContent = c.enabled ? "Ativa" : "Desligada";
    e.gridSection.classList.toggle("is-bypassed", !engaged);
    if (e.tabBtn) e.tabBtn.classList.toggle("is-armed", c.enabled);

    // Live Signal Chain Summary
    const vCfg = this.getVoiceConfig ? this.getVoiceConfig() : null;
    const vName = vCfg && vCfg.fxEnabled ? (VOICE_PRESETS[vCfg.presetId]?.name || "Limpo") : "Desligado";
    e.chainReadout.textContent = `Modificador (${vName}) → Sobrecarga (${c.enabled ? presetMeta.name : "Em espera"})`;

    // Presets highlight
    this.presetItems.forEach((item, idx) => {
      const match = item.dataset.preset === c.presetId;
      item.setAttribute("aria-checked", match ? "true" : "false");
      item.setAttribute("tabindex", match || idx === 0 ? "0" : "-1");
    });
    positionGlide(e.presetStage, e.presetGlide, '.preset-item[aria-checked="true"]', immediate);

    // Clip mode segmented toggle
    e.clipModeOptions.forEach((btn) => {
      btn.setAttribute("aria-checked", btn.dataset.clipMode === p.clipMode ? "true" : "false");
    });
    const activeClip = e.segClipMode.querySelector('.segmented-option[aria-checked="true"]');
    if (activeClip) {
      const cRect = e.segClipMode.getBoundingClientRect();
      const aRect = activeClip.getBoundingClientRect();
      if (cRect.width > 0) {
        if (immediate) e.segClipGlide.style.transition = "none";
        e.segClipGlide.style.width = `${aRect.width}px`;
        e.segClipGlide.style.transform = `translate3d(${aRect.left - cRect.left - 3}px, 0, 0)`;
        if (immediate) {
          void e.segClipGlide.offsetWidth;
          e.segClipGlide.style.transition = "";
        }
      }
    }

    // Sliders
    e.rngMonitorVol.value = c.monitorVolPct;
    e.valMonitorVol.textContent = `${c.monitorVolPct}%`;

    e.rngDrive.value = p.preDriveDb;
    e.valDrive.textContent = `+${p.preDriveDb} dB`;

    e.rngWall.value = p.wallPct;
    e.valWall.textContent = `${p.wallPct}%`;

    e.rngBass.value = p.bassDb;
    e.valBass.textContent = `${p.bassDb > 0 ? "+" : ""}${p.bassDb} dB`;

    e.rngMidHigh.value = p.midHighDb;
    e.valMidHigh.textContent = `${p.midHighDb > 0 ? "+" : ""}${p.midHighDb} dB`;

    e.rngTreble.value = p.trebleDb;
    e.valTreble.textContent = `${p.trebleDb > 0 ? "+" : ""}${p.trebleDb} dB`;

    e.rngHp.value = p.hpFreq;
    e.valHp.textContent = `${p.hpFreq} Hz`;

    e.rngCeiling.value = p.outputCeilingDb;
    e.valCeiling.textContent = `${Number(p.outputCeilingDb).toFixed(1)} dB`;

    setSwitch(e.swAntiAgc, Boolean(c.antiAgc));

    document.querySelectorAll('#module-overload input[type="range"]').forEach(syncRangeFill);
  }

  updateLiveMeters() {
    const pct = this.engine.isOverloadEngaged() ? this.engine.telemetry.overloadClipPct : 0;
    this.els.stageSatReadout.textContent = `Saturação ${pct}%`;
    this.els.satReadout.textContent = `${pct}%`;
    this.els.satFill.style.transform = `scaleX(${(pct / 100).toFixed(3)})`;
  }

  bindEvents() {
    const e = this.els;
    const commit = () => {
      if (this.onMutated) this.onMutated();
    };

    const bindRange = (input, setter) => {
      input.addEventListener("input", () => {
        syncRangeFill(input);
        setter(Number(input.value));
        this.syncFromConfig();
        commit();
      });
    };

    e.swMaster.addEventListener("click", () => {
      const c = this.getOverloadConfig();
      c.enabled = !c.enabled;
      this.syncFromConfig();
      if (c.enabled) this.canvasView.triggerImpulse(0.95);
      commit();
    });

    // Push-to-Clip (hold mouse/touch to instantly blast, release to stop)
    const startPush = (ev) => {
      ev.preventDefault();
      this.engine.setPushToClip(true);
      e.btnPushClip.classList.add("is-recording");
      e.btnPushClip.setAttribute("aria-pressed", "true");
      this.canvasView.triggerImpulse(1.0);
      this.syncFromConfig();
    };

    const stopPush = () => {
      if (!this.engine.pushToClip) return;
      this.engine.setPushToClip(false);
      e.btnPushClip.classList.remove("is-recording");
      e.btnPushClip.setAttribute("aria-pressed", "false");
      this.syncFromConfig();
    };

    e.btnPushClip.addEventListener("pointerdown", startPush);
    window.addEventListener("pointerup", stopPush);
    window.addEventListener("pointercancel", stopPush);

    e.btnReset.addEventListener("click", () => {
      this.selectPreset(this.getOverloadConfig().presetId);
    });

    e.clipModeOptions.forEach((btn) => {
      btn.addEventListener("click", () => {
        this.getOverloadConfig().params.clipMode = btn.dataset.clipMode;
        this.syncFromConfig();
        commit();
      });
    });

    bindRange(e.rngMonitorVol, (v) => { this.getOverloadConfig().monitorVolPct = v; });
    bindRange(e.rngDrive, (v) => { this.getOverloadConfig().params.preDriveDb = v; });
    bindRange(e.rngWall, (v) => { this.getOverloadConfig().params.wallPct = v; });
    bindRange(e.rngBass, (v) => { this.getOverloadConfig().params.bassDb = v; });
    bindRange(e.rngMidHigh, (v) => { this.getOverloadConfig().params.midHighDb = v; });
    bindRange(e.rngTreble, (v) => { this.getOverloadConfig().params.trebleDb = v; });
    bindRange(e.rngHp, (v) => { this.getOverloadConfig().params.hpFreq = v; });
    bindRange(e.rngCeiling, (v) => { this.getOverloadConfig().params.outputCeilingDb = v; });

    e.swAntiAgc.addEventListener("click", () => {
      const c = this.getOverloadConfig();
      c.antiAgc = !c.antiAgc;
      this.syncFromConfig();
      commit();
    });

    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => this.syncFromConfig(true));
      ro.observe(e.presetStage);
    }
    window.addEventListener("resize", () => this.syncFromConfig(true));
  }
}
