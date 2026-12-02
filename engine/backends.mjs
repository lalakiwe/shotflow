/**
 * ShotFlow Multi-Backend Exporters (Remotion & HyperFrames)
 * Inspired by alexgreensh/anidoodle:
 * Exports a ShotFlow project (video.json + scenes.json) into a complete multi-layout
 * Remotion TSX project (Root.tsx + ShotFlowComposition.tsx + props.json) or HyperFrames manifest.
 */

import fs from "node:fs";
import path from "node:path";
import { LOOKS, SIZES } from "./presets.mjs";

export function exportRemotionProject(projectDir, outDir) {
  const video = JSON.parse(fs.readFileSync(path.join(projectDir, "video.json"), "utf8"));
  const scenes = JSON.parse(fs.readFileSync(path.join(projectDir, "scenes.json"), "utf8"));
  fs.mkdirSync(outDir, { recursive: true });

  const look = LOOKS[video.look] || LOOKS.midnight;
  const sizeCfg = SIZES[video.size || "16:9"] || SIZES["16:9"];
  const fps = video.fps || 30;
  const totalFrames = Math.max(
    fps * 4,
    scenes.reduce((acc, s) => acc + Math.round((s.durationSec || 4.5) * fps), 0)
  );

  const propsPath = path.join(outDir, "props.json");
  const compPath = path.join(outDir, "ShotFlowComposition.tsx");
  const rootPath = path.join(outDir, "Root.tsx");

  fs.writeFileSync(propsPath, JSON.stringify({ video, look, size: sizeCfg, scenes }, null, 2));

  const compTsx = `import React from "react";
import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export interface SceneItem {
  id: string;
  layout?: string;
  headline?: string;
  subheadline?: string;
  narration?: string;
  durationSec?: number;
  bullets?: Array<string | { text: string }>;
  cards?: Array<{ title: string; body: string }>;
  codeLines?: Array<{ text: string }>;
  ctaPill?: string;
}

export interface ShotFlowProps {
  video: { title?: string };
  look: { bg: string; text: string; accent: string; muted: string; surface: string; surfaceBorder: string };
  scenes: SceneItem[];
}

const SceneView: React.FC<{ scene: SceneItem; look: ShotFlowProps["look"] }> = ({ scene, look }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 140 } });
  const opacity = interpolate(frame, [0, 12], [0, 1], { extrapolateRight: "clamp" });

  return (
    <AbsoluteFill style={{ background: look.bg, color: look.text, padding: 80, justifyContent: "center", fontFamily: "system-ui, sans-serif", opacity }}>
      <div style={{ transform: \`translateY(\${(1 - enter) * 28}px)\` }}>
        <h1 style={{ fontSize: 64, fontWeight: 800, marginBottom: 20, color: look.text }}>{scene.headline || ""}</h1>
        {scene.subheadline && <p style={{ fontSize: 30, color: look.muted, maxWidth: 960 }}>{scene.subheadline}</p>}
        {scene.layout === "bento" && scene.cards && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, marginTop: 32 }}>
            {scene.cards.map((c, idx) => (
              <div key={idx} style={{ background: look.surface, border: \`1px solid \${look.surfaceBorder}\`, borderRadius: 18, padding: 28 }}>
                <div style={{ fontSize: 28, fontWeight: 700, color: look.accent }}>{c.title}</div>
                <div style={{ fontSize: 22, color: look.muted, marginTop: 8 }}>{c.body}</div>
              </div>
            ))}
          </div>
        )}
        {scene.layout === "code" && scene.codeLines && (
          <div style={{ background: "#0f172a", borderRadius: 16, padding: 28, marginTop: 28, fontFamily: "monospace", fontSize: 26, color: "#e2e8f0" }}>
            {scene.codeLines.map((l, idx) => <div key={idx} style={{ marginBottom: 10 }}>{l.text}</div>)}
          </div>
        )}
        {scene.layout === "feature" && scene.bullets && (
          <ul style={{ marginTop: 28, fontSize: 28, lineHeight: 1.6, listStyle: "none", padding: 0 }}>
            {scene.bullets.map((b, idx) => <li key={idx}>• {typeof b === "string" ? b : b.text}</li>)}
          </ul>
        )}
        {scene.ctaPill && (
          <div style={{ display: "inline-block", marginTop: 28, padding: "14px 34px", borderRadius: 999, background: look.accent, color: "#fff", fontSize: 26, fontWeight: 700 }}>
            {scene.ctaPill}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

export const ShotFlowComposition: React.FC<ShotFlowProps> = ({ look, scenes }) => {
  const { fps } = useVideoConfig();
  let offset = 0;
  return (
    <AbsoluteFill>
      {scenes.map((scene, idx) => {
        const durFrames = Math.max(30, Math.round((scene.durationSec || 4.5) * fps));
        const from = offset;
        offset += durFrames;
        return (
          <Sequence key={scene.id || idx} from={from} durationInFrames={durFrames}>
            <SceneView scene={scene} look={look} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
`;

  const rootTsx = `import React from "react";
import { Composition } from "remotion";
import { ShotFlowComposition } from "./ShotFlowComposition";
import props from "./props.json";

export const RemotionRoot: React.FC = () => (
  <Composition
    id="ShotFlowMain"
    component={ShotFlowComposition}
    durationInFrames={${totalFrames}}
    fps={${fps}}
    width={${sizeCfg.width}}
    height={${sizeCfg.height}}
    defaultProps={props as any}
  />
);
`;

  fs.writeFileSync(compPath, compTsx);
  fs.writeFileSync(rootPath, rootTsx);
  return { backend: "remotion", propsPath, compPath, rootPath, sceneCount: scenes.length, totalFrames };
}

export function exportHyperFramesManifest(projectDir, outDir) {
  const video = JSON.parse(fs.readFileSync(path.join(projectDir, "video.json"), "utf8"));
  const scenes = JSON.parse(fs.readFileSync(path.join(projectDir, "scenes.json"), "utf8"));
  fs.mkdirSync(outDir, { recursive: true });

  const sizeCfg = SIZES[video.size || "16:9"] || SIZES["16:9"];
  const manifestPath = path.join(outDir, "hyperframes.json");
  let cursor = 0;
  const manifest = {
    engine: "hyperframes",
    title: video.title,
    size: video.size || "16:9",
    width: sizeCfg.width,
    height: sizeCfg.height,
    fps: video.fps || 30,
    look: video.look || "midnight",
    tracks: scenes.map((s, idx) => {
      const dur = s.durationSec || 4.5;
      const track = {
        id: s.id || `scene_${idx + 1}`,
        startSec: Number(cursor.toFixed(2)),
        durationSec: dur,
        layout: s.layout,
        headline: s.headline,
        subheadline: s.subheadline || "",
        narration: s.narration || "",
        sfx: s.sfx || null,
      };
      cursor += dur;
      return track;
    }),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return { backend: "hyperframes", manifestPath, trackCount: manifest.tracks.length, totalSec: Number(cursor.toFixed(2)) };
}
