# Serve Check: project log

Running record of what's built, what we decided and what we learnt. Newest status at the top. Update after every change.

Live app: serve-check.vercel.app (repo craneoc00-coder/serve-check, deploys from `main`).
Owner and coach on the project: Bharath (TTC Gymkhana). Built with Claude.

## Current status (26 Dec 2026, version 18)

- Runs entirely in the phone's browser. Nothing is uploaded and no GPU is needed.
- Files: `index.html` (page, viewer, 3D view, camera and racket capture), `analyze.js` (serve logic, checks, speed estimate), `decode.js` (reads frames in order, and reads speed and frame rate from the file), `track.js` (follows every person and picks the server).
- New in v18: the 3D view is now a figure on a full-size tennis court (three.js, `court3d.js`), with camera spots (3/4, side, behind, front, whole court), pinch zoom, a racket estimated from the hand, the racket head's path and a contact marker.
- New in v16–17: auto-pick of the server (asks only if two people both look like serving), a 3D view (rotatable replay of the 3D estimate), the high-accuracy model used automatically for front view, a real-speed warning for contact checks, a speed hint for untagged files, and trophy = end of the toss arm's top.
- The test set is 27 clips, at `D:\Claude Documents\Serve tester` on Bharath's laptop: 3 players × 3 views × 3 speeds. See "Test set".

## How it works

1. **Load:** the video is copied into memory, so the phone can't take the file away mid-run. The slow-motion speed and frame rate are read from the file (Android writes `com.android.capture.fps`).
2. **Frames:** read in order with WebCodecs and mp4box.js, about 10× faster than seeking. Rotated phone video is handled.
3. **Pose:** MediaPipe Pose Landmarker (full; heavy for front view), with 2D points plus a rough 3D estimate, for everyone in the frame. It uses the phone's graphics chip and falls back to the processor.
3b. **Server choice (track.js):** removes duplicate detections, links people frame to frame into tracks, joins pieces split by the fast swing, and scores each track (on screen, size, a hand well above the head). It asks only if the runner-up is close and also serve-like. A whole-body left/right flip fix runs for front and back views only (it hurt side-on).
4. **Camera tracking:** compares the background between frames (player masked out) and undoes pans and shake, so positions are on-court rather than in-picture.
5. **Cleaning:** drops glitch frames (wrong body size, limbs suddenly too long, jumps), fixes left/right leg swaps, and smooths.
6. **Phases:**
   - Toss: the toss hand at its peak.
   - Trophy: the end of the toss arm's top plateau (within 10% of its peak). Deepest knee bend is a separate check.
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

### Decisions (26 Dec, v18)
- **No two phones at once for now.** Bharath films each angle at a different time, so the multi-angle 3D will be a phase-aligned "typical serve" from separate clips (blends detail; real two-camera 3D stays a later option).
- **Figure, not a realistic human:** a rounded mannequin is light on a phone and reads the motion clearly.

### Second round on the 27 clips (26 Dec, v16–17)
- **Motion blur at real speed** is why contact checks vary on 1× clips: the racket arm is a blur for 2–3 frames and the model guesses (frame-by-frame mode gave the same skeletons, so it isn't smoothing lag). The app warns, and slow-mo is required for contact checks.
- **Trophy at the deepest knee bend** came too late in slow-mo. The toss-arm top is consistent: front red 0.60 / 0.57 / 0.56 s, white 0.47 / 0.47 / 0.43 s.
- **The high-accuracy model on front clips** made arm extension consistent (grey 172 / 176 / 177°, red 164–166°) and racket drop more sensible. It's about 3× slower, so it's automatic for front view only.
- **Track splitting and duplicate detections** made the same player look like two people (clip 11). Fixed.
- **The speed estimate from movement** got only 5 of 8 right, so it's a hint only. The file tag is reliable.
- **Racket from motion:** it finds the head when the racket is away from the body, but gets confused near the torso. Not used in checks yet.
- **Behind-diagonal "side" clips:** the model sometimes swaps the arms. A toss-arm-first rule to detect mirrored labels is to do.
- **Back clips:** still mostly failing (small, crowded). Waiting for the re-film.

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

1. ~~Auto-pick the server~~ (done v16–17). ~~Trophy timing~~ (better; side-on 1× still loose). Contact on real-speed clips can't be fixed (blur): use slow-mo.
2. ~~Front view high-accuracy model~~ (done, automatic). To do: detect mirrored arm labels with the toss-arm-first rule (mainly behind-diagonal clips).
3. ~~Speed estimate~~ (hint only; 5/8).
4. Bharath re-films the back view (4–6 m behind, player filling half the frame), then re-run the full test set.
5. Racket tracking (motion-based): true racket drop, swing path, racket speed, spin tendency from behind.
6. ~~3D viewer~~ (done for a single clip, v16; figure on a court, v18). To do: combine side + behind clips of the same player into one phase-aligned 3D "typical serve", once the back view is reliable.
7. Later: a close-up grip photo (hand landmarks), a custom racket keypoint model (pronation, grip from video), and other strokes.

## Version history

- v1–v8: first phone-only page, Vercel hosting, video loading fixes, diagnostics.
- v9: frames read in order (WebCodecs), video kept in memory.
- v10–11: new racket drop and landing logic, exact snapshots, contact refinement, chain made experimental.
- v12: back-view checks (stance, turn, separation), 3D knee and hip bend.
- v13: tap any check to see its frame, with measurements drawn on it.
- v14: camera movement tracking, leg drive from the hips' lowest point.
- v15: slow-motion speed and frame rate read from the file.
- v16: auto-pick the server, 3D view, accuracy option, trophy = toss-arm top, real-speed warning, speed hint.
- v17: high-accuracy model automatic for front view, duplicate/split-track fixes, racket-head capture (not yet used).
- v18: figure-on-court 3D view. Facing comes from the body's left/right lines at contact (the view only overrides for front/back when they clearly disagree). Jump and travel come from the 2D hip movement; outside the jump (0.3 s before contact to landing) the lowest foot is kept on the floor, because moving towards the camera looks like rising. Falls back to the simple skeleton if three.js can't load.
