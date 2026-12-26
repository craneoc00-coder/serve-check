# Serve Check: project log

Running record of what's built, what we decided and what we learnt. Newest status at the top. Update after every change.

Live app: serve-check.vercel.app (repo craneoc00-coder/serve-check, deploys from `main`).
Owner and coach on the project: Bharath (TTC Gymkhana). Built with Claude.

## Current status (26 Dec 2026, version 15)

- Runs entirely in the phone's browser. Nothing is uploaded and no GPU is needed.
- Files: `index.html` (page, viewer, camera tracking), `analyze.js` (serve logic and checks), `decode.js` (reads frames in order with the phone's video decoder, and reads speed and frame rate from the file).
- The test set is 27 clips, at `D:\Claude Documents\Serve tester` on Bharath's laptop: 3 players × 3 views × 3 speeds. See "Test set".

## How it works

1. **Load:** the video is copied into memory, so the phone can't take the file away mid-run. The slow-motion speed and frame rate are read from the file (Android writes `com.android.capture.fps`).
2. **Frames:** read in order with WebCodecs and mp4box.js, about 10× faster than seeking. Rotated phone video is handled.
3. **Pose:** MediaPipe Pose Landmarker (full), with 2D points plus a rough 3D estimate. It uses the phone's graphics chip and falls back to the processor.
4. **Camera tracking:** compares the background between frames (player masked out) and undoes pans and shake, so positions are on-court rather than in-picture.
5. **Cleaning:** drops glitch frames (wrong body size, limbs suddenly too long, jumps), fixes left/right leg swaps, and smooths.
6. **Phases:**
   - Toss: the toss hand at its peak.
   - Trophy: the deepest knee bend after the toss, at least 0.2 s before contact.
   - Racket drop: the forearm pointing most steeply down with the elbow up.
   - Contact: the hand's highest point (3D when available) with the toss arm down and a fast follow-through, then the most stretched hip-to-hand moment in the next ~60 ms.
   - Landing: the first foot that comes down and stops at its lowest point.
7. **Checks by view:**
   - All views: knee bend (3D), hip bend (3D), leg drive (hips' lowest point to contact), toss arm, racket drop, arm extension, contact height, head steady, kinetic chain (experimental, no verdict).
   - Side-on only: contact in front, lean, landing foot, landing into the court.
   - Behind or front: shoulder tilt, contact sideways, toss sideways, balance on landing.
   - Behind only (3D): stance angle, shoulder turn, hip turn, shoulders vs stance, hip–shoulder separation, with a bird's-eye diagram.
8. **Viewer:** tap any check to see the exact frame or frames with the measurement drawn on them. Frames come from snapshots saved during the run, so they always match the skeleton.

## Key decisions

- **One phone, several separate clips** (not several phones at once). A 3D model will be a phase-aligned "typical serve" made from side + behind clips.
- **The browser on the phone does all the work.** The Colab GPU credits ran out, and per-video cost should be zero.
- **We don't publish Google's model binaries ourselves.** The page loads them from Google's official CDNs, and Bharath hosts the page on Vercel.
- **Arm angles stay 2D.** The 3D estimate of a fast arm was worse. Legs and body turn use 3D.
- **Kinetic chain gives no verdict.** One camera can't see trunk rotation.
- **Stance bands:** closed < 20°, neutral 20–50°, open > 50° (0° = feet along the baseline, as McEnroe stood). These are placeholders. Bharath doesn't think in closed/open terms, so his own labels come later.
- **Racket tracking:** the ready-made COCO detector fails during the swing (blur), and a box can't give the face angle. The plan is motion-based racket-head tracking first (path, true drop, speed, spin tendency), then possibly a custom keypoint model for pronation and grip.
- **Pick the server automatically.** Ask the user to tap only when it's ambiguous.

## Learnings

- Seeking a `<video>` is very slow with sparse keyframes (one every 2–5 s on these clips). Decoding in order fixed it: 300 s became 20 s.
- Android can lose file access mid-run, so copy the video into memory first.
- Broadcast and hand-held cameras pan, which flipped the serving direction. Background-based camera tracking fixed it.
- Snapshots taken by seeking showed the wrong frames. Saved snapshots fixed it.
- The hand peaks about 40 ms before contact (the racket is still coming up behind it).
- From behind, the model can swap the arms at the trophy.
- Pixel clips are HEVC. The phone decodes them, but desktop test browsers may not.
- Phone video files carry the slow-motion speed, but WhatsApp, editors and iPhones may not. A motion-based estimate is needed as a fallback.

### From the 27-clip test (26 Dec)
- 26 of 27 ran. Side and front: trophy, landing, knee bend and toss arm mostly right, and knee bend repeats across a player's serves.
- Contact lands a few frames off, so extension and contact height vary between serves. This is fix #1.
- Trophy-to-contact differs by speed (0.5–0.8 s at real speed vs 0.2–0.4 s in slow-mo). It's a bug.
- Front view: weaker skeletons (arms crossing the body, left/right confusion). Racket drop from the front is unreliable.
- Back view failed: filmed too far (player about 1/6 of the frame) and bystanders got tracked. To be re-filmed at 4–6 m behind, with the player filling half the frame.
- The white-shirt player's low contact was read correctly (Bharath confirmed). All three players are right-handed.

## Test set (26 Dec 2026)

Files are named by recording time, in order. Players: grey, red, white shirt (all right-handed).

| Clips | View | Players in order |
|---|---|---|
| 1–9 | Side-on | grey 1–3, red 4–6, white 7–9 |
| 10–18 | Front | grey 10–12, red 13–15, white 16–18 |
| 19–27 | Behind (too far, re-film) | grey 19–21, red 22–24, white 25–27 |

Each group of three is 1×, 4× and 8×; the order varies and the speed tag in the file says which. Re-run all clips after every change and compare.

## Next steps

1. Contact frame consistency, trophy timing at every speed, and auto-pick the server (ask only if ambiguous).
2. Front view: a more accurate pose model option plus arm left/right correction.
3. A motion-based slow-mo estimate for files without the speed tag.
4. Bharath re-films the back view, then re-run the full test set.
5. Racket tracking (motion-based): true racket drop, swing path, racket speed, spin tendency from behind.
6. A side + behind phase-aligned 3D "typical serve" model and viewer.
7. Later: a close-up grip photo (hand landmarks), a custom racket keypoint model (pronation, grip from video), and other strokes.

## Version history

- v1–v8: first phone-only page, Vercel hosting, video loading fixes, diagnostics.
- v9: frames read in order (WebCodecs), video kept in memory.
- v10–11: new racket drop and landing logic, exact snapshots, contact refinement, chain made experimental.
- v12: back-view checks (stance, turn, separation), 3D knee and hip bend.
- v13: tap any check to see its frame, with measurements drawn on it.
- v14: camera movement tracking, leg drive from the hips' lowest point.
- v15: slow-motion speed and frame rate read from the file.
