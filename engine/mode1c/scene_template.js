// scene.js: what each beat of a Mode 1C video looks like. Replace the example below with your own scene.
//
// ShotFlow calls SHOTFLOW_SCENE.drawBeat(ctx, s) for every frame of the beat that is on screen, after it
// has painted the style's paper/background and before it draws the title heading and the caption card.
// Draw with the `s` helpers so the picture changes with the style the viewer picks:
//
//   s.area            { x, y, w, h, cx, cy }  the free space between the heading and the caption card
//   s.unit            a size to scale by (the smaller side of s.area)
//   s.index, s.beat   which beat this is (0-based) and its data: beat.title, beat.subtitle (the narration)
//   s.local, s.dur    seconds into the beat, and its length; s.p = s.local / s.dur; s.t = seconds into the video
//   s.pal             colours of the active style: pal.ink, pal.primary, pal.secondary, pal.accent
//
//   s.reveal(i, n)    0..1 progress of element i of n: elements arrive one after another (eased)
//   s.said("word")    0..1 progress that starts when the narration says that word (a Chinese word works too)
//   s.drift(seed, a)  [dx, dy] slow endless motion for steam, leaves, dust (secondary motion)
//
// The player slowly pushes in on your picture during each beat (about 1% per second), so a held picture
// does not read as a frozen frame; small back-and-forth motion alone does not prevent that. Keep content
// inside s.area. To turn the push-in off, add  camera: false  next to drawBeat.
//
//   s.stroke(points, { color, width, progress })            a line in the style's own stroke
//   s.shape(points, { fill, stroke, progress })             an outline drawn in pencil, then washed with colour
//   s.rect(x, y, w, h, opts)  s.ellipse(x, y, rx, ry, opts)  s.circle(x, y, r, opts)
//   s.wash(x, y, rx, ry, { color, alpha, progress })        a soft area of colour (bloom, halftone, pixels...)
//   s.text("label", x, y, { size, color, align, progress, maxWidth })
//   s.enter(progress, x, y, () => { ...plain canvas drawing on s.ctx... })   fade + rise + scale entrance
//
// Rules the render checks: at least 12 elements per beat (background, subject with its parts, foreground),
// something on screen within the first second of every beat (start the background and the main subject
// with s.reveal(0, n); s.said() is for the details the voice names later), at least two things that keep
// moving, and every text inside s.area. Never use Math.random() or the
// clock: everything must depend only on the values in `s`, so each frame is the same on every run.

SHOTFLOW_SCENE = {
  drawBeat(ctx, s) {
    const { area: a, unit: u, pal } = s;
    const ground = a.y + a.h * 0.78;
    const n = 14; // elements in this beat, for the staggered reveal

    // Background: light from a window, a far wall line, the table.
    s.wash(a.x + a.w * 0.72, a.y + a.h * 0.22, u * 0.34, u * 0.26, { color: pal.secondary, alpha: 0.22, progress: s.reveal(0, n) });
    s.rect(a.x + a.w * 0.6, a.y + a.h * 0.06, a.w * 0.3, a.h * 0.3, { stroke: pal.ink, progress: s.reveal(1, n) });
    s.stroke([[a.x + a.w * 0.75, a.y + a.h * 0.06], [a.x + a.w * 0.75, a.y + a.h * 0.36]], { progress: s.reveal(2, n), alpha: 0.6 });
    s.stroke([[a.x, ground], [a.x + a.w, ground]], { width: u * 0.01, progress: s.reveal(3, n) });
    s.wash(a.cx, ground + a.h * 0.1, a.w * 0.48, a.h * 0.09, { color: pal.primary, alpha: 0.16, progress: s.reveal(3, n) });

    // Subject: a cup with a saucer, handle and what is inside it.
    const cx = a.x + a.w * 0.36;
    const cw = u * 0.3;
    const ch = u * 0.26;
    s.ellipse(cx, ground, cw * 0.72, u * 0.035, { fill: pal.secondary, alpha: 0.5, progress: s.reveal(4, n) });
    s.shape([[cx - cw / 2, ground - ch], [cx + cw / 2, ground - ch], [cx + cw * 0.38, ground], [cx - cw * 0.38, ground]], { fill: pal.primary, alpha: 0.55, progress: s.reveal(5, n) });
    s.ellipse(cx, ground - ch, cw / 2, u * 0.03, { fill: pal.accent, alpha: 0.6, progress: s.reveal(6, n) });
    s.stroke([[cx + cw / 2, ground - ch * 0.8], [cx + cw * 0.72, ground - ch * 0.62], [cx + cw * 0.7, ground - ch * 0.35], [cx + cw * 0.44, ground - ch * 0.2]], { width: u * 0.012, progress: s.reveal(7, n) });

    // Secondary motion 1: steam that keeps rising.
    for (let i = 0; i < 3; i++) {
      const [dx, dy] = s.drift(i + 1, u * 0.02);
      const x = cx + (i - 1) * cw * 0.22 + dx;
      const top = ground - ch - u * 0.2 + dy;
      s.stroke([[x, ground - ch - u * 0.03], [x + u * 0.03, ground - ch - u * 0.09], [x - u * 0.02, top + u * 0.05], [x + u * 0.02, top]], { color: pal.ink, alpha: 0.45, progress: s.reveal(8 + i, n) });
    }

    // Supporting prop with a label that arrives with the narration.
    const kx = a.x + a.w * 0.74;
    s.rect(kx - u * 0.1, ground - u * 0.3, u * 0.2, u * 0.3, { fill: pal.accent, alpha: 0.4, progress: s.reveal(11, n) });
    s.text(s.beat.title, kx, ground - u * 0.36, { size: u * 0.055, color: pal.ink, progress: s.reveal(12, n), maxWidth: a.w * 0.42 });

    // Foreground and secondary motion 2: a leaf that sways, and floating specks.
    const sway = Math.sin(s.t * 1.3) * u * 0.015;
    s.stroke([[a.x + a.w * 0.08, ground + a.h * 0.16], [a.x + a.w * 0.1 + sway, ground - a.h * 0.02], [a.x + a.w * 0.16 + sway * 1.6, ground - a.h * 0.12]], { color: pal.primary, width: u * 0.012, progress: s.reveal(13, n) });
    for (let i = 0; i < 6; i++) {
      const [dx, dy] = s.drift(10 + i, u * 0.03, 0.6);
      s.circle(a.x + a.w * (0.12 + i * 0.15) + dx, a.y + a.h * (0.15 + ((i * 37) % 50) / 100) + dy, u * 0.006, { fill: pal.secondary, stroke: null, alpha: 0.5, progress: s.reveal(13, n) });
    }
  },
};
