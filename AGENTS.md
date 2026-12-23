# For AI assistants working with this code

Cuelight is a desktop video editor (Electron, React, Node) for Mac and Windows.

## Someone wants a new visual, effect, panel, command or tool

**Make a plugin. Don't change the editor.** A plugin is a folder of its own, outside this repository, that works in the Cuelight they already have.

1. Read [docs/PLUGINS.md](docs/PLUGINS.md) completely. It is the reference for `plugin.json`, drawing, panels, scripts and access.
2. Look at the closest example in [examples/plugins](examples/plugins): `confetti` (a full-picture visual), `charts` (settings and text), `glitch` (effects, WebGL), `chapters` (panel, script, command and assistant tool), `newest-screenshot` (background code).
3. Run `npm install` once, then `npm run plugin -- create ../name`.
4. Write it. Then run `npm run plugin -- check ../name` until there are no problems, and `npm run plugin -- preview ../name`. Open the pictures it makes and judge them as a designer would.
5. Tell the person to open Settings > Plugins > From a folder I'm working in, and choose the folder.

What goes wrong most often:

- Remembering something between frames, or using the clock. Work out everything from `f.time`.
- Fixed sizes. Use `f.w` and `f.h`, and check long and empty texts.
- `visuals.js` and `script.js` that import other files. Each has to be one file.
- Asking for more access than needed, or using `background` for something a script can do.
- Panels that load things from the internet, or don't fit at 180 pixels wide.

## Changing Cuelight itself

- `shared/` holds the project format, edits, motion and the renderer, which the preview and exports share. `server/` is the local server, `web/` the editor, `desktop/` the app window.
- Run `npm run typecheck` and `npm test` before you finish. Tests make real exports and take a few minutes.
- Raise `FORMAT` in `shared/schema.ts` and add a step in `shared/edits.ts` when the project format changes. Old projects always have to open.
- If you change how plugins work, change `shared/plugins.ts`, `docs/PLUGINS.md` and the examples together. Plugins that people already made have to keep working.
- Words in the app are short and plain, in US spelling.
- The license is GPL-3.0. A changed version that is shared has to come with its source code, under the same license.
