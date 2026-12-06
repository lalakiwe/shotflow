/**
 * Generic 3D / 2.5D style & animation helpers for ShotFlow Mode 1C (Three.js / WebGL).
 * Curates 10 genuinely distinct 3D-native visual styles (while still mapping any of the
 * 35 2D STYLE_KITS IDs as a fallback) without coupling to any specific scene or subject.
 */

export const STYLES_3D = [
  {
    id: "storybook-3d",
    name: "繪本暖色 3D (預設)",
    cat: "卡通與繪本",
    shading: "pbr",
    useOutline: false,
    outlineScale: 1.0,
    bg: "#f5e8d3",
    ink: "#2c1e16",
    accent: "#d96b38",
    accent2: "#4d7c6f",
    dark: false,
    roughness: 0.54,
    metalness: 0.08,
    textureKind: "paper",
  },
  {
    id: "clay-stopmotion",
    name: "黏土定格動畫",
    cat: "材質與微縮",
    shading: "pbr",
    useOutline: false,
    outlineScale: 1.0,
    bg: "#efe0ca",
    ink: "#2b1d14",
    accent: "#c85a32",
    accent2: "#4a7862",
    dark: false,
    roughness: 0.86,
    metalness: 0.02,
    textureKind: "clay",
  },
  {
    id: "low-poly-3d",
    name: "低多邊形 3D",
    cat: "幾何與建築",
    shading: "flat",
    useOutline: false,
    outlineScale: 1.0,
    bg: "#181615",
    ink: "#fafaf9",
    accent: "#f59e0b",
    accent2: "#14b8a6",
    dark: true,
    roughness: 0.72,
    metalness: 0.14,
    textureKind: "none",
  },
  {
    id: "cyanotype-blueprint",
    name: "藍曬建築線稿",
    cat: "幾何與建築",
    shading: "blueprint",
    useOutline: false,
    outlineScale: 1.0,
    bg: "#0e294b",
    ink: "#e0f2fe",
    accent: "#7dd3fc",
    accent2: "#bae6fd",
    dark: true,
    roughness: 0.7,
    metalness: 0.1,
    textureKind: "grid",
  },
  {
    id: "sumi-e-ink",
    name: "水墨寫意 3D",
    cat: "版畫與水墨",
    shading: "toon",
    useOutline: true,
    outlineScale: 1.042,
    bg: "#ede6d6",
    ink: "#161412",
    accent: "#b91c1c",
    accent2: "#57534e",
    dark: false,
    monochrome: true,
    roughness: 0.8,
    metalness: 0.02,
    textureKind: "paper",
  },
  {
    id: "woodcut-3d",
    name: "浮世繪木刻 3D",
    cat: "版畫與水墨",
    shading: "toon",
    useOutline: true,
    outlineScale: 1.052,
    bg: "#e8d9be",
    ink: "#1a1410",
    accent: "#b8432e",
    accent2: "#2b5b6c",
    dark: false,
    roughness: 0.85,
    metalness: 0.02,
    textureKind: "woodcut",
  },
  {
    id: "riso-3d",
    name: "孔版印刷 Riso 3D",
    cat: "版畫與水墨",
    shading: "toon",
    useOutline: true,
    outlineScale: 1.028,
    bg: "#f7efe0",
    ink: "#1d3557",
    accent: "#e63946",
    accent2: "#457b9d",
    dark: false,
    roughness: 0.78,
    metalness: 0.04,
    textureKind: "halftone",
  },
  {
    id: "voxel-pixel",
    name: "像素懷舊 3D",
    cat: "復古與手作",
    shading: "flat",
    useOutline: false,
    outlineScale: 1.0,
    bg: "#231a15",
    ink: "#fef3c7",
    accent: "#f59e0b",
    accent2: "#10b981",
    dark: true,
    pixelScale: 0.22,
    roughness: 0.78,
    metalness: 0.05,
    textureKind: "none",
  },
  {
    id: "paper-craft",
    name: "立體紙藝 Diorama",
    cat: "材質與微縮",
    shading: "flat",
    useOutline: false,
    outlineScale: 1.0,
    bg: "#f2eadb",
    ink: "#2b2520",
    accent: "#c9643b",
    accent2: "#588157",
    dark: false,
    roughness: 0.94,
    metalness: 0.0,
    textureKind: "paper",
  },
  {
    id: "isometric-3d",
    name: "等距軸測微縮",
    cat: "幾何與建築",
    shading: "flat",
    useOutline: true,
    outlineScale: 1.024,
    bg: "#ebe5d8",
    ink: "#1e293b",
    accent: "#d97706",
    accent2: "#0f766e",
    dark: false,
    fov: 26,
    camDistScale: 1.82,
    roughness: 0.82,
    metalness: 0.06,
    textureKind: "grid",
  },
];

export function build3DStyleProfile(styleObj = {}) {
  const id = styleObj.id || "storybook-3d";
  const curated = STYLES_3D.find((s) => s.id === id);
  if (curated) {
    return {
      ...curated,
      pixelScale: curated.pixelScale ?? 1.0,
      monochrome: Boolean(curated.monochrome),
      blueprint: curated.shading === "blueprint",
      fov: curated.fov ?? 48,
      camDistScale: curated.camDistScale ?? 1.0,
      keyLightIntensity: curated.dark ? 1.35 : 1.15,
      hemiIntensity: curated.dark ? 0.42 : 0.55,
      rimIntensity: curated.dark ? 0.95 : 0.65,
    };
  }

  // Fallback mapping for any of the 35 2D STYLE_KITS IDs
  const dark = Boolean(styleObj.dark);
  const isToon = [
    "marker-comic", "rubber-hose", "flat-vector", "mid-century-gouache",
    "folk-tale-storybook", "storybook", "crayon", "riso"
  ].includes(id);
  const isFlat = [
    "low-poly-3d", "cut-paper-collage", "paper-craft", "isometric", "toy-brick"
  ].includes(id);
  const isBlueprint = id === "cyanotype-blueprint" || id === "math";
  const isMono = [
    "sumi-e", "charcoal-erasure", "single-line-engraving",
    "scratchboard", "chalkboard", "stipple"
  ].includes(id);
  const isPixel = styleObj.medium === "pixel" || id === "pixel" || id === "toy-brick";

  return {
    id,
    name: styleObj.name || id,
    dark,
    bg: styleObj.bg || "#f5e8d3",
    ink: styleObj.ink || "#2c1e16",
    accent: styleObj.accent || "#d96b38",
    accent2: styleObj.accent2 || "#4d7c6f",
    shading: isBlueprint ? "blueprint" : isToon ? "toon" : isFlat ? "flat" : "pbr",
    useOutline: isToon || isMono || id === "ink-line-wash" || id === "pencil-watercolour" || id === "sketchbook" || id === "woodcut-ukiyo-e",
    outlineScale: id === "woodcut-ukiyo-e" || id === "marker-comic" ? 1.048 : 1.03,
    roughness: isFlat ? 0.88 : isToon ? 0.65 : 0.58,
    metalness: isFlat ? 0.04 : 0.1,
    keyLightIntensity: dark ? 1.35 : 1.15,
    hemiIntensity: dark ? 0.42 : 0.55,
    rimIntensity: dark ? 0.95 : 0.65,
    pixelScale: isPixel ? 0.22 : 1.0,
    monochrome: isMono,
    blueprint: isBlueprint,
    fov: id === "isometric" ? 26 : 48,
    camDistScale: id === "isometric" ? 1.82 : 1.0,
    textureKind: id === "riso" ? "halftone" : id === "woodcut-ukiyo-e" ? "woodcut" : "paper",
  };
}

export function desaturateHex(hex, amount = 0.88) {
  const clean = String(hex || "#888888").replace("#", "");
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  const mr = Math.round(r + (lum - r) * amount);
  const mg = Math.round(g + (lum - g) * amount);
  const mb = Math.round(b + (lum - b) * amount);
  return `#${[mr, mg, mb].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("")}`;
}

export function spring3D(t) {
  const x = Math.max(0, Math.min(1, t));
  if (x === 0 || x === 1) return x;
  return 1 - Math.pow(2, -9 * x) * Math.cos(x * Math.PI * 3.2);
}

export function computeBeatCameraPose(localT, beatDur, basePos = [0, 1.82, 6.85], target = [0, 1.38, 0], distScale = 1.0) {
  const u = Math.max(0, Math.min(1, localT / Math.max(0.5, beatDur)));
  const push = Math.sin(u * Math.PI * 0.5) * 0.45 * distScale;
  const swayX = Math.sin(u * Math.PI * 1.5) * 0.24 * distScale;
  const bobY = Math.sin(u * Math.PI) * 0.14;
  return {
    position: [basePos[0] * distScale + swayX, basePos[1] + bobY, basePos[2] * distScale - push],
    target,
  };
}

/**
 * Generic Hybrid WebGL (Multiplane 2.5D/3D + EffectComposer + GLSL) uniform & mesh profile
 * for all 10 curated 3D styles.
 */
export function computeHybridStyleUniforms(styleId = "storybook-3d") {
  const prof = build3DStyleProfile({ id: styleId });
  const map = {
    "storybook-3d":        { mode: 0, bloom: 0.36, bloomThresh: 0.72, edgeInk: 0.0,  posterize: 0.0,  meshSegs: [144, 256], dispScale: 0.62, stepFps: 0 },
    "clay-stopmotion":     { mode: 1, bloom: 0.18, bloomThresh: 0.80, edgeInk: 0.08, posterize: 14.0, meshSegs: [144, 256], dispScale: 0.78, stepFps: 12 },
    "low-poly-3d":         { mode: 2, bloom: 0.28, bloomThresh: 0.75, edgeInk: 0.12, posterize: 10.0, meshSegs: [26, 46],   dispScale: 0.88, stepFps: 0 },
    "cyanotype-blueprint": { mode: 3, bloom: 0.42, bloomThresh: 0.62, edgeInk: 0.95, posterize: 0.0,  meshSegs: [64, 114],  dispScale: 0.65, stepFps: 0 },
    "sumi-e-ink":          { mode: 4, bloom: 0.14, bloomThresh: 0.85, edgeInk: 0.88, posterize: 7.0,  meshSegs: [120, 214], dispScale: 0.55, stepFps: 0 },
    "woodcut-3d":          { mode: 5, bloom: 0.12, bloomThresh: 0.86, edgeInk: 0.92, posterize: 6.0,  meshSegs: [120, 214], dispScale: 0.58, stepFps: 0 },
    "riso-3d":             { mode: 6, bloom: 0.22, bloomThresh: 0.78, edgeInk: 0.55, posterize: 8.0,  meshSegs: [120, 214], dispScale: 0.58, stepFps: 0 },
    "voxel-pixel":         { mode: 7, bloom: 0.25, bloomThresh: 0.76, edgeInk: 0.20, posterize: 8.0,  meshSegs: [64, 114],  dispScale: 0.72, stepFps: 15 },
    "paper-craft":         { mode: 8, bloom: 0.15, bloomThresh: 0.84, edgeInk: 0.62, posterize: 7.0,  meshSegs: [96, 170],  dispScale: 0.75, stepFps: 0 },
    "isometric-3d":        { mode: 9, bloom: 0.26, bloomThresh: 0.74, edgeInk: 0.35, posterize: 0.0,  meshSegs: [128, 228], dispScale: 0.70, stepFps: 0 },
  };
  return { ...prof, ...(map[prof.id] || map["storybook-3d"]) };
}
