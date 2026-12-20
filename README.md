# Serve check

Side-on tennis serve analysis that runs entirely in the phone's browser. Nothing is uploaded and no GPU is needed.

## Files
- `index.html`: the page (video picker, trimming, report, baseline)
- `analyze.js`: the serve maths (phases, checks, coaching cues). Starter targets live here, so edit them to match your coaching.

The pose model (MediaPipe Pose Landmarker, full) and its runtime load from Google's official sources the first time (about 9 MB for the model plus about 9 MB for the runtime). After that the browser caches them.

## Put it online (Vercel, same as your other apps)
1. Make a new GitHub repo and upload `index.html` and `analyze.js`.
2. In Vercel, choose New Project, import the repo, and press Deploy. No build settings are needed.
3. Open the link on your phone and add it to the Home Screen.

Any static host works. The files need to be served over https. Opening `index.html` straight from the phone's files won't work.

## Filming
- Side-on, phone on a tripod at about hip height, whole body in frame including feet and the arm at full reach
- Start about 2 s before contact and keep filming about 1 s after landing
- Use slow-motion if you like, and set the slow-motion option to match (4× for 120 fps, 8× for 240 fps)

## What it measures
Trophy, racket drop, contact and landing are found automatically. Then it checks: knee bend at trophy, leg drive, tossing arm straightness, racket drop depth, arm extension and contact height, contact in front of the front foot, body lean, kinetic chain order (hips, shoulder, elbow, wrist), and landing foot and position. All distances are measured in torso lengths, so camera distance and player height don't matter.

Known limits: the racket and ball aren't tracked, side-on video can swap the left and right feet, and at 30 fps the chain timing is only accurate to about 33 ms.
