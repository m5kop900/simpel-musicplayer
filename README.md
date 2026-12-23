# Simple

Local, folder-based music player. One codebase: `src/index.html` also runs in a plain browser (it falls back to the web file picker).

## Run
    npm install
    npm start             # Electron
    npm run tauri:dev     # Tauri (Rust; needs the Tauri prerequisites, e.g. webkit2gtk-4.1 on Linux)

## Build
    npm run build:linux   # Electron: dist/Simple-x.y.z.AppImage and dist/simple-music_x.y.z_amd64.deb
    npm run build:win     # Electron: dist/Simple Setup x.y.z.exe (installer) and dist/Simple x.y.z.exe (portable)

    npm run tauri:build   # Tauri: Linux AppImage + deb in src-tauri/target/release/bundle/ (Windows NSIS exe when run on Windows)

Build the Windows exe on Windows (or Linux with Wine installed) and the deb/AppImage on Linux or WSL.
Replace `build/icon.png` (512x512 or larger) with your own icon, and set your name in `package.json`.
The Tauri icon set in `src-tauri/icons/` is generated from it with `npx tauri icon build/icon.png`.

## Test
    npm test              # Node's built-in test runner (no extra dependencies)

## Where things live
- `main.js`: window, folder dialog, folder scan, recents, saved covers (inside the app's userData folder).
- `preload.js`: the small safe bridge the page can call (`window.native`).
- `src-tauri/`: Tauri v2 Rust backend. `src-tauri/src/main.rs` replaces `main.js` + `preload.js` (same commands and the same JSON files, stored in Tauri's app data folder, e.g. `~/.local/share/com.simple.music` on Linux). `src-tauri/tauri.conf.json` holds the window, bundle and asset-protocol settings.
- `src/index.html`: the page skeleton (markup only). It links the files below.
- `src/css/`: styles, loaded in this order: fonts, base, layout, tracklist, player, components, queue, equalizer, responsive.
- `src/js/`: plain scripts that share one global scope (no modules, so it also works from `file://`). **Load order matters** and is set in `index.html`:
  theme, host (browser file access), host-tauri (defines `window.native` when running inside Tauri), host-electron (overrides Host when `window.native` exists), state, render, player, settings, tracks, metadata, lyrics, card, queue, eq (10-band equalizer with bass control), events, layout, main (boot).
- `tests/`: unit tests for the queue (including live panel, progress and badge updates) and equalizer using `node:test` and `vm` with lightweight DOM/Web Audio stubs.
- `src/fonts/`: bundled fonts, so it works offline.

## About "no source code on the user's system"
The Electron build packs `main.js`, `preload.js` and `src/` into a single `app.asar` file, and the Tauri build embeds `src/` into the binary itself, so users do not get a readable folder of files.
That is packaging, not protection: anyone can extract an asar or the embedded assets. Neither Electron nor Tauri can truly hide JavaScript. If you need more, obfuscate before building.
