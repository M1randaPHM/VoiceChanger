import { createDefaultVoiceConfig } from "./state/voiceState.js";
import { createDefaultOverloadConfig } from "./state/overloadState.js";
import { BragiVoiceEngine } from "./audio/voiceEngine.js";
import { BragiLoopbackRecorder } from "./audio/loopbackRecorder.js";
import { BragiVoiceStageCanvas } from "./ui/voiceStageCanvas.js";
import { BragiVoiceView } from "./ui/voiceView.js";
import { BragiOverloadCanvas } from "./ui/overloadCanvas.js";
import { BragiOverloadView } from "./ui/overloadView.js";

const VOICE_STORAGE_KEY = "bragi-voice-config-v1";
const OVERLOAD_STORAGE_KEY = "bragi-overload-config-v1";

function loadSavedVoiceConfig() {
  try {
    const raw = localStorage.getItem(VOICE_STORAGE_KEY);
    if (!raw) return createDefaultVoiceConfig();
    const parsed = JSON.parse(raw);
    if (parsed && parsed.fx && parsed.noise) return parsed;
  } catch {}
  return createDefaultVoiceConfig();
}

function loadSavedOverloadConfig() {
  try {
    const raw = localStorage.getItem(OVERLOAD_STORAGE_KEY);
    if (!raw) return createDefaultOverloadConfig();
    const parsed = JSON.parse(raw);
    if (parsed && parsed.params) {
      // Always boot with overload disarmed for safety on page refresh
      parsed.enabled = false;
      return parsed;
    }
  } catch {}
  return createDefaultOverloadConfig();
}

function saveJson(key, obj) {
  try {
    localStorage.setItem(key, JSON.stringify(obj));
  } catch {}
}

function positionSegmentedGlide(container, glideEl, immediate = false) {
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

(() => {
  let activeConfig = loadSavedVoiceConfig();
  let overloadConfig = loadSavedOverloadConfig();
  let activeModule = "fx";
  let toastTimer = null;

  const engine = new BragiVoiceEngine();
  engine.currentConfig = activeConfig;
  engine.currentOverload = overloadConfig;
  const loopback = new BragiLoopbackRecorder(engine);

  const els = {
    header: document.getElementById("site-header"),
    brandLogo: document.getElementById("brand-logo"),
    brandMark: document.querySelector("#brand-logo .brand-mark"),
    moduleTabs: Array.from(document.querySelectorAll(".module-tab, .module-tab-mobile")),
    sharedToolbar: document.getElementById("shared-studio-toolbar"),
    panelFx: document.getElementById("module-fx"),
    panelOverload: document.getElementById("module-overload"),
    panelUpcoming: document.getElementById("module-upcoming"),
    btnBackToFx: document.getElementById("btn-back-to-fx"),

    btnRoutingToggle: document.getElementById("btn-routing-toggle"),
    routingDrawer: document.getElementById("routing-drawer"),
    selectInput: document.getElementById("select-input"),
    selectMainOutput: document.getElementById("select-main-output"),
    selectMonitorOutput: document.getElementById("select-monitor-output"),
    swMonitorVoice: document.getElementById("sw-monitor-voice"),
    routingNotice: document.getElementById("routing-notice"),

    btnMuteMic: document.getElementById("btn-mute-mic"),
    muteLabel: document.getElementById("mute-label"),
    btnEngineToggle: document.getElementById("btn-engine-toggle"),
    engineBtnLabel: document.getElementById("engine-btn-label"),

    segAb: document.getElementById("seg-ab"),
    segAbGlide: document.getElementById("seg-ab-glide"),
    abOptions: Array.from(document.querySelectorAll("#seg-ab .segmented-option")),

    btnLoopback: document.getElementById("btn-loopback-test"),
    loopbackLabel: document.getElementById("loopback-label"),

    toolbarMeterFill: document.getElementById("toolbar-meter-fill"),
    toolbarMeterDb: document.getElementById("toolbar-meter-db"),

    stageCanvasEl: document.getElementById("voice-stage-canvas"),
    overloadCanvasEl: document.getElementById("overload-stage-canvas"),
    toastEl: document.getElementById("studio-toast")
  };

  function showToast(msg) {
    if (!els.toastEl) return;
    els.toastEl.textContent = msg;
    els.toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toastEl.classList.remove("is-visible"), 3000);
  }

  function showRoutingNotice(msg) {
    if (!msg) {
      els.routingNotice.classList.remove("is-visible");
      els.routingNotice.textContent = "";
      return;
    }
    els.routingNotice.textContent = msg;
    els.routingNotice.classList.add("is-visible");
  }

  function applyVoiceAndPersist() {
    engine.applyConfig(activeConfig);
    saveJson(VOICE_STORAGE_KEY, activeConfig);
    overloadView.syncFromConfig(true);
  }

  function applyOverloadAndPersist() {
    engine.applyOverloadConfig(overloadConfig);
    saveJson(OVERLOAD_STORAGE_KEY, overloadConfig);
  }

  const stageCanvas = new BragiVoiceStageCanvas({
    canvas: els.stageCanvasEl,
    engine,
    getConfig: () => activeConfig
  });

  const overloadCanvas = new BragiOverloadCanvas({
    canvas: els.overloadCanvasEl,
    engine,
    getOverloadConfig: () => overloadConfig
  });

  const voiceView = new BragiVoiceView({
    engine,
    stageCanvas,
    getConfig: () => activeConfig,
    onConfigMutated: applyVoiceAndPersist,
    onRestartMicForNs: () => {
      if (engine.running) startEngine();
    }
  });

  const overloadView = new BragiOverloadView({
    engine,
    canvasView: overloadCanvas,
    getOverloadConfig: () => overloadConfig,
    getVoiceConfig: () => activeConfig,
    onMutated: applyOverloadAndPersist
  });

  function switchModule(modId) {
    activeModule = modId;
    els.moduleTabs.forEach((tab) => {
      tab.setAttribute("aria-selected", tab.dataset.module === modId ? "true" : "false");
    });

    const showToolbar = modId === "fx" || modId === "overload";
    els.sharedToolbar.style.display = showToolbar ? "" : "none";

    els.panelFx.classList.toggle("is-active", modId === "fx");
    els.panelOverload.classList.toggle("is-active", modId === "overload");
    els.panelUpcoming.classList.toggle("is-active", modId === "soundpad");

    requestAnimationFrame(() => {
      positionSegmentedGlide(els.segAb, els.segAbGlide, true);
      if (modId === "fx") {
        stageCanvas.resize();
        voiceView.syncFromConfig(true);
      } else if (modId === "overload") {
        overloadCanvas.resize();
        overloadView.syncFromConfig(true);
      }
    });
  }

  function setBypassState(isBypassed) {
    engine.bypassed = isBypassed;
    els.abOptions.forEach((btn) => {
      const want = isBypassed ? "original" : "bragi";
      btn.setAttribute("aria-checked", btn.dataset.ab === want ? "true" : "false");
    });
    positionSegmentedGlide(els.segAb, els.segAbGlide);
    engine.applyConfig(activeConfig);
    overloadView.syncFromConfig(true);
  }

  async function startEngine() {
    try {
      await engine.startMic(activeConfig);
      engine.applyOverloadConfig(overloadConfig);
      syncRunningUi(true);
      await refreshDeviceLists();
      const sinkStatus = await engine.applyOutputSinks();
      if (!sinkStatus.ok && sinkStatus.reason === "unsupported") {
        showRoutingNotice("Seu navegador não suporta seleção direta de saída (setSinkId). Use Chrome, Edge ou Brave para enviar direto ao VB-Cable.");
      } else {
        showRoutingNotice("");
      }
    } catch {
      syncRunningUi(false);
      showToast("Não foi possível acessar o microfone. Verifique a permissão no navegador.");
    }
  }

  function stopEngine() {
    loopback.stopPlayback();
    updateLoopbackBtn("idle");
    engine.stopMic();
    syncRunningUi(false);
  }

  function syncRunningUi(isRunning) {
    document.body.classList.toggle("audio-running", isRunning);
    els.btnEngineToggle.classList.toggle("is-running", isRunning);
    els.engineBtnLabel.textContent = isRunning ? "Parar mic" : "Iniciar mic";
  }

  function updateLoopbackBtn(state, leftMs = 0) {
    els.btnLoopback.classList.remove("is-recording", "is-active");
    if (state === "recording") {
      els.btnLoopback.classList.add("is-recording");
      els.loopbackLabel.textContent = `Gravando ${(leftMs / 1000).toFixed(1)}s`;
    } else if (state === "playing") {
      els.btnLoopback.classList.add("is-active");
      els.loopbackLabel.textContent = "Parar teste";
    } else {
      els.loopbackLabel.textContent = "Gravar teste 5s";
    }
  }

  async function handleLoopbackClick() {
    if (engine.isLoopbackPlaying) {
      loopback.stopPlayback();
      updateLoopbackBtn("idle");
      return;
    }
    if (loopback.isRecording) {
      loopback.stopRecording();
      return;
    }
    if (!engine.running) {
      await startEngine();
      if (!engine.running) return;
    }
    try {
      await loopback.recordAndLoop({
        durationMs: 5000,
        onTick: (leftMs) => updateLoopbackBtn("recording", leftMs),
        onStateChange: (st) => {
          updateLoopbackBtn(st, 5000);
          if (st === "playing") {
            showToast("Reproduzindo seu teste no fone. Combine Modificador e Sobrecarga à vontade.");
          }
        }
      });
    } catch {
      updateLoopbackBtn("idle");
      showToast("Não foi possível gravar o áudio de teste.");
    }
  }

  async function refreshDeviceLists() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      const outputs = devices.filter((d) => d.kind === "audiooutput");

      populateSelect(els.selectInput, inputs, engine.inputDeviceId, "Microfone padrão do sistema");
      const vbCable = outputs.find((d) => /cable input/i.test(d.label));
      if (engine.mainOutputId === "default" && vbCable) {
        engine.mainOutputId = vbCable.deviceId;
      }
      populateSelect(els.selectMainOutput, outputs, engine.mainOutputId, "Saída padrão do sistema");
      populateSelect(els.selectMonitorOutput, outputs, engine.monitorOutputId, "Saída padrão do sistema");
    } catch {}
  }

  function populateSelect(selectEl, list, selectedId, fallbackLabel) {
    selectEl.innerHTML = "";
    const defOpt = document.createElement("option");
    defOpt.value = "default";
    defOpt.textContent = fallbackLabel;
    selectEl.appendChild(defOpt);

    list.forEach((dev, idx) => {
      if (dev.deviceId === "default") return;
      const opt = document.createElement("option");
      opt.value = dev.deviceId;
      opt.textContent = dev.label || `Dispositivo ${idx + 1}`;
      selectEl.appendChild(opt);
    });

    const hasMatch = Array.from(selectEl.options).some((o) => o.value === selectedId);
    selectEl.value = hasMatch ? selectedId : "default";
  }

  function tickVisuals() {
    if (activeModule === "fx") {
      stageCanvas.render();
      voiceView.updateLiveMeters();
    } else if (activeModule === "overload") {
      overloadCanvas.render();
      overloadView.updateLiveMeters();
    }

    const outDb = Math.max(-60, engine.telemetry.outputRmsDb);
    const norm = Math.max(0, Math.min(1, (outDb + 60) / 56));
    els.toolbarMeterFill.style.transform = `scaleX(${norm.toFixed(3)})`;
    els.toolbarMeterDb.textContent = `${outDb.toFixed(1)} dB`;

    if (els.brandMark) {
      els.brandMark.style.setProperty("--voice-glow", norm.toFixed(3));
    }

    requestAnimationFrame(tickVisuals);
  }

  window.addEventListener("scroll", () => {
    els.header.classList.toggle("is-scrolled", window.scrollY > 8);
  }, { passive: true });

  window.addEventListener("resize", () => {
    positionSegmentedGlide(els.segAb, els.segAbGlide, true);
  });

  if (els.brandLogo) {
    els.brandLogo.addEventListener("click", (ev) => {
      ev.preventDefault();
      els.brandLogo.classList.remove("is-pulsing");
      void els.brandLogo.offsetWidth;
      els.brandLogo.classList.add("is-pulsing");
      stageCanvas.triggerImpulse(0.85);
      overloadCanvas.triggerImpulse(0.85);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    const runeGroup = els.brandLogo.querySelector(".bragi-rune-group");
    if (runeGroup) {
      runeGroup.addEventListener("animationend", (ev) => {
        if (ev.animationName === "bragiClickBloom") {
          els.brandLogo.classList.remove("is-pulsing");
        }
      });
    }
  }

  els.moduleTabs.forEach((tab) => {
    tab.addEventListener("click", () => switchModule(tab.dataset.module));
  });

  els.btnBackToFx.addEventListener("click", () => switchModule("fx"));

  els.abOptions.forEach((btn) => {
    btn.addEventListener("click", () => setBypassState(btn.dataset.ab === "original"));
  });

  els.btnRoutingToggle.addEventListener("click", () => {
    const open = !els.routingDrawer.classList.contains("is-open");
    els.routingDrawer.classList.toggle("is-open", open);
    els.btnRoutingToggle.classList.toggle("is-active", open);
    els.btnRoutingToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) refreshDeviceLists();
  });

  els.btnEngineToggle.addEventListener("click", () => {
    if (engine.running) stopEngine();
    else startEngine();
  });

  els.btnMuteMic.addEventListener("click", () => {
    engine.muted = !engine.muted;
    els.btnMuteMic.classList.toggle("is-danger", engine.muted);
    els.btnMuteMic.setAttribute("aria-pressed", engine.muted ? "true" : "false");
    els.muteLabel.textContent = engine.muted ? "Mutado" : "Mutar";
    engine.updateRoutingGains();
  });

  els.btnLoopback.addEventListener("click", handleLoopbackClick);

  els.selectInput.addEventListener("change", () => {
    engine.inputDeviceId = els.selectInput.value;
    if (engine.running) startEngine();
  });

  els.selectMainOutput.addEventListener("change", async () => {
    engine.mainOutputId = els.selectMainOutput.value;
    await engine.applyOutputSinks();
  });

  els.selectMonitorOutput.addEventListener("change", async () => {
    engine.monitorOutputId = els.selectMonitorOutput.value;
    await engine.applyOutputSinks();
  });

  els.swMonitorVoice.addEventListener("click", () => {
    engine.monitorVoice = !engine.monitorVoice;
    els.swMonitorVoice.setAttribute("aria-checked", engine.monitorVoice ? "true" : "false");
    engine.updateRoutingGains();
  });

  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", refreshDeviceLists);
  }

  refreshDeviceLists();
  requestAnimationFrame(() => {
    positionSegmentedGlide(els.segAb, els.segAbGlide, true);
    stageCanvas.resize();
    voiceView.syncFromConfig(true);
    overloadView.syncFromConfig(true);
  });
  requestAnimationFrame(tickVisuals);
})();
