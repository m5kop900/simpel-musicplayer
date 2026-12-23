# Simple

Local, folder-based music player. One codebase: `src/index.html` also runs in a plain browser (it falls back to the web file picker).

## Run
    npm install
    npm start

## Build
    npm run build:linux   # dist/Simple-x.y.z.AppImage and dist/simple-music_x.y.z_amd64.deb
    npm run build:win     # dist/Simple Setup x.y.z.exe (installer) and dist/Simple x.y.z.exe (portable)

Build the Windows exe on Windows (or Linux with Wine installed) and the deb/AppImage on Linux or WSL.
Replace `build/icon.png` (512x512 or larger) with your own icon, and set your name in `package.json`.

## Test
    npm test              # Node's built-in test runner (no extra dependencies)

## Where things live
- `main.js`: window, folder dialog, folder scan, recents, saved covers (inside the app's userData folder).
- `preload.js`: the small safe bridge the page can call (`window.native`).
- `src/index.html`: the page skeleton (markup only). It links the files below.
- `src/css/`: styles, loaded in this order: fonts, base, layout, tracklist, player, components, queue, equalizer, responsive.
- `src/js/`: plain scripts that share one global scope (no modules, so it also works from `file://`). **Load order matters** and is set in `index.html`:
  theme, host (browser file access), host-electron (overrides Host when `window.native` exists), state, render, player, settings, tracks, metadata, lyrics, card, queue, eq (10-band equalizer), events, layout, main (boot).
- `tests/`: unit tests for the queue (including live panel, progress and badge updates) and equalizer using `node:test` and `vm` with lightweight DOM/Web Audio stubs.
- `src/fonts/`: bundled fonts, so it works offline.

## About "no source code on the user's system"
The build packs `main.js`, `preload.js` and `src/` into a single `app.asar` file, so users do not get a readable folder of files.
That is packaging, not protection: anyone can extract an asar. Electron cannot truly hide JavaScript. If you need more, obfuscate before building.
