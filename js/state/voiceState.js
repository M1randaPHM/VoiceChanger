export const VOICE_PRESETS = {
  limpo: {
    id: "limpo",
    name: "Limpo",
    subtitle: "Voz natural",
    pitchSt: 0,
    tone: 0,
    robotHz: 0,
    drive: 0,
    crush: 0,
    space: 0,
    mix: 100,
    band: "flat",
    echoMs: 140,
    echoFb: 0.1
  },
  gigante: {
    id: "gigante",
    name: "Gigante",
    subtitle: "Grave profundo",
    pitchSt: -6,
    tone: -55,
    robotHz: 0,
    drive: 10,
    crush: 0,
    space: 18,
    mix: 100,
    band: "warm",
    echoMs: 130,
    echoFb: 0.12
  },
  agudo: {
    id: "agudo",
    name: "Agudo",
    subtitle: "Tom elevado",
    pitchSt: 7,
    tone: 55,
    robotHz: 0,
    drive: 0,
    crush: 0,
    space: 8,
    mix: 100,
    band: "bright",
    echoMs: 95,
    echoFb: 0.06
  },
  robo: {
    id: "robo",
    name: "Robô",
    subtitle: "Voz metálica",
    pitchSt: -1,
    tone: 15,
    robotHz: 72,
    drive: 24,
    crush: 25,
    space: 14,
    mix: 92,
    band: "metal",
    echoMs: 55,
    echoFb: 0.14
  },
  radio: {
    id: "radio",
    name: "Rádio",
    subtitle: "Rádio tático",
    pitchSt: 0,
    tone: 20,
    robotHz: 0,
    drive: 48,
    crush: 18,
    space: 6,
    mix: 100,
    band: "radio",
    echoMs: 70,
    echoFb: 0.05
  },
  megafone: {
    id: "megafone",
    name: "Megafone",
    subtitle: "Voz saturada",
    pitchSt: 1,
    tone: 35,
    robotHz: 0,
    drive: 72,
    crush: 10,
    space: 20,
    mix: 100,
    band: "megaphone",
    echoMs: 90,
    echoFb: 0.16
  },
  demonio: {
    id: "demonio",
    name: "Demônio",
    subtitle: "Grave sombrio",
    pitchSt: -8,
    tone: -70,
    robotHz: 32,
    drive: 34,
    crush: 0,
    space: 38,
    mix: 84,
    band: "dark",
    echoMs: 210,
    echoFb: 0.28
  },
  caverna: {
    id: "caverna",
    name: "Caverna",
    subtitle: "Eco profundo",
    pitchSt: -2,
    tone: -20,
    robotHz: 0,
    drive: 6,
    crush: 0,
    space: 82,
    mix: 94,
    band: "warm",
    echoMs: 260,
    echoFb: 0.44
  },
  espectro: {
    id: "espectro",
    name: "Espectro",
    subtitle: "Voz etérea",
    pitchSt: -7,
    tone: 10,
    robotHz: 22,
    drive: 12,
    crush: 0,
    space: 62,
    mix: 58,
    band: "spectral",
    echoMs: 195,
    echoFb: 0.34
  },
  retro: {
    id: "retro",
    name: "Retrô 8-bit",
    subtitle: "Digital 8-bit",
    pitchSt: 2,
    tone: 25,
    robotHz: 0,
    drive: 30,
    crush: 78,
    space: 10,
    mix: 100,
    band: "radio",
    echoMs: 85,
    echoFb: 0.1
  }
};

export function createDefaultVoiceConfig() {
  const p = VOICE_PRESETS.limpo;
  return {
    presetId: p.id,
    fxEnabled: true,
    noise: {
      webrtcNs: true,
      gateEnabled: true,
      gateThresholdDb: -45
    },
    fx: {
      pitchSt: p.pitchSt,
      tone: p.tone,
      robotHz: p.robotHz,
      drive: p.drive,
      crush: p.crush,
      space: p.space,
      mix: p.mix,
      band: p.band,
      echoMs: p.echoMs,
      echoFb: p.echoFb
    },
    outputGainPct: 100
  };
}

export function applyPresetToConfig(cfg, presetId) {
  const p = VOICE_PRESETS[presetId];
  if (!p) return cfg;
  cfg.presetId = p.id;
  cfg.fx = {
    pitchSt: p.pitchSt,
    tone: p.tone,
    robotHz: p.robotHz,
    drive: p.drive,
    crush: p.crush,
    space: p.space,
    mix: p.mix,
    band: p.band,
    echoMs: p.echoMs,
    echoFb: p.echoFb
  };
  return cfg;
}
