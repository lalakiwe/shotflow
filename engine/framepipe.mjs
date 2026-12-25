/**
 * Streams captured frames straight into an FFmpeg process (no frame files on disk).
 * Used by renderers that drive a page with `window.renderAtTime(t)`.
 */
import { spawn } from "node:child_process";
import { ENV_WITH_PATH } from "./env.mjs";

/**
 * Starts `ffmpeg` with the given arguments; the first input must read frames from stdin ("-i -").
 * Returns `{ write(buffer), close() }`. Both reject with FFmpeg's stderr if the process fails.
 */
export function openFramePipe(args) {
  const ff = spawn("ffmpeg", args, { env: ENV_WITH_PATH, stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  let exited = false;
  ff.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  ff.stdin.on("error", () => {});
  const done = new Promise((resolve, reject) => {
    ff.on("error", (err) => {
      exited = true;
      reject(err);
    });
    ff.on("close", (code, signal) => {
      exited = true;
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited (${code ?? signal}): ${stderr.trim().split(/\r?\n/).slice(-3).join(" | ")}`));
    });
  });
  done.catch(() => {});

  return {
    async write(buffer) {
      if (exited) return done;
      if (!ff.stdin.write(buffer)) {
        await new Promise((resolve) => {
          const finish = () => {
            ff.stdin.off("drain", finish);
            ff.off("close", finish);
            resolve();
          };
          ff.stdin.once("drain", finish);
          ff.once("close", finish);
        });
      }
      if (exited) return done;
      return undefined;
    },
    async close() {
      if (!exited && !ff.stdin.destroyed) ff.stdin.end();
      return done;
    },
    kill() {
      if (!exited) {
        ff.stdin.destroy();
        ff.kill("SIGKILL");
      }
    },
  };
}

/**
 * Lossless viewport capture through the DevTools protocol. `optimizeForSpeed` uses a fast PNG
 * encoder (about 4x quicker than page.screenshot at 1080x1920) at the cost of larger frames,
 * which is free when the frames are piped rather than stored.
 */
export async function createFrameGrabber(page) {
  const cdp = await page.context().newCDPSession(page);
  return async () => {
    const shot = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
    return Buffer.from(shot.data, "base64");
  };
}
