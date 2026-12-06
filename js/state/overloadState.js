export const OVERLOAD_PRESETS = {
  alto_limpo: {
    id: "alto_limpo",
    name: "Alto limpo",
    subtitle: "Máximo entendível",
    clipMode: "soft",
    preDriveDb: 22,
    wallPct: 92,
    hpFreq: 145,
    bassDb: -4,
    midHighDb: 11,
    trebleDb: 5,
    outputCeilingDb: -0.1
  },
  medio_agudo: {
    id: "medio_agudo",
    name: "Médio-agudo",
    subtitle: "Grito rasgado",
    clipMode: "hard",
    preDriveDb: 34,
    wallPct: 90,
    hpFreq: 180,
    bassDb: -6,
    midHighDb: 20,
    trebleDb: 10,
    outputCeilingDb: -0.1
  },
  headset15: {
    id: "headset15",
    name: "Headset R$ 15",
    subtitle: "Lobby clássico",
    clipMode: "hard",
    preDriveDb: 30,
    wallPct: 86,
    hpFreq: 240,
    bassDb: -10,
    midHighDb: 18,
    trebleDb: 6,
    outputCeilingDb: -0.2
  },
  bass_boosted: {
    id: "bass_boosted",
    name: "Bass Boosted",
    subtitle: "Grave estourado",
    clipMode: "hard",
    preDriveDb: 32,
    wallPct: 88,
    hpFreq: 25,
    bassDb: 24,
    midHighDb: 4,
    trebleDb: -2,
    outputCeilingDb: -0.1
  },
  mic_boca: {
    id: "mic_boca",
    name: "Mic na boca",
    subtitle: "Estouro quente",
    clipMode: "soft",
    preDriveDb: 34,
    wallPct: 94,
    hpFreq: 45,
    bassDb: 15,
    midHighDb: 8,
    trebleDb: 2,
    outputCeilingDb: -0.1
  },
  deep_fried: {
    id: "deep_fried",
    name: "Deep Fried",
    subtitle: "Áudio fritado",
    clipMode: "fold",
    preDriveDb: 38,
    wallPct: 96,
    hpFreq: 85,
    bassDb: 14,
    midHighDb: 18,
    trebleDb: 14,
    outputCeilingDb: 0.0
  },
  teto_absoluto: {
    id: "teto_absoluto",
    name: "Teto absoluto",
    subtitle: "Volume máximo",
    clipMode: "hard",
    preDriveDb: 48,
    wallPct: 100,
    hpFreq: 75,
    bassDb: 14,
    midHighDb: 20,
    trebleDb: 12,
    outputCeilingDb: 0.0
  }
};

export function createDefaultOverloadConfig() {
  const cfg = {
    enabled: false,
    presetId: "alto_limpo",
    monitorVolPct: 35,
    antiAgc: false,
    params: {}
  };
  return applyOverloadPreset(cfg, "alto_limpo");
}

export function applyOverloadPreset(cfg, presetId) {
  const p = OVERLOAD_PRESETS[presetId] || OVERLOAD_PRESETS.alto_limpo;
  cfg.presetId = p.id;
  cfg.params = {
    clipMode: p.clipMode,
    preDriveDb: p.preDriveDb,
    wallPct: p.wallPct,
    hpFreq: p.hpFreq,
    bassDb: p.bassDb,
    midHighDb: p.midHighDb,
    trebleDb: p.trebleDb,
    outputCeilingDb: p.outputCeilingDb
  };
  return cfg;
}
