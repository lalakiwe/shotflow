/**
 * ShotFlow Multi-Backend Exporters (Remotion & HyperFrames)
 * Inspired by alexgreensh/anidoodle:
 * Exports a ShotFlow project (video.json + scenes.json) into Remotion TSX + props.json
 * or a HyperFrames manifest so the same timeline can render on 4 backends.
 */

import fs from "node:fs";
import path from "node:path";

export function exportRemotionProject(projectDir, outDir) {
  const video = JSON.parse(fs.readFileSync(path.join(projectDir, "video.json"), "utf8"));
  const scenes = JSON.parse(fs.readFileSync(path.join(projectDir, "scenes.json"), "utf8"));
  fs.mkdirSync(outDir, { recursive: true });

  const propsPath = path.join(outDir, "props.json");
  const rootPath = path.join(outDir, "Root.tsx");
  fs.writeFileSync(propsPath, JSON.stringify({ video, scenes }, null, 2));

  const rootTsx = `import React from "react";
import { Composition } from "remotion";
import props from "./props.json";

export const ShotFlowScene: React.FC<{ title: string }> = ({ title }) => (
  <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", background: "#0B0D14", color: "#F5F7FA", fontSize: 48 }}>
    {title}
  </div>
);

export const RemotionRoot: React.FC = () => (
  <Composition
    id="ShotFlowMain"
    component={ShotFlowScene}
    durationInFrames={Math.max(150, (props.scenes?.length || 4) * 150)}
    fps={30}
    width={1920}
    height={1080}
    defaultProps={{ title: props.video?.title || "ShotFlow" }}
  />
);
`;
  fs.writeFileSync(rootPath, rootTsx);
  return { backend: "remotion", propsPath, rootPath };
}

export function exportHyperFramesManifest(projectDir, outDir) {
  const video = JSON.parse(fs.readFileSync(path.join(projectDir, "video.json"), "utf8"));
  const scenes = JSON.parse(fs.readFileSync(path.join(projectDir, "scenes.json"), "utf8"));
  fs.mkdirSync(outDir, { recursive: true });

  const manifestPath = path.join(outDir, "hyperframes.json");
  const manifest = {
    engine: "hyperframes",
    title: video.title,
    size: video.size || "16:9",
    fps: 30,
    tracks: scenes.map((s, idx) => ({
      id: s.id || `scene_${idx + 1}`,
      layout: s.layout,
      headline: s.headline,
      narration: s.narration,
    })),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return { backend: "hyperframes", manifestPath };
}
