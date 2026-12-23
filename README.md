# Cuelight

A video editor for videos that look like a computer desktop performing. Windows open, a mouse drags and closes them, and a camera follows along. You and an AI assistant edit the same project, and you see its changes as they happen.

Works on Macs with Apple silicon and on Windows 10 and 11 (64-bit).

![The Cuelight editor](docs/editor.jpg)

**Cuelight has [plugins](#plugins).** Add new visuals, effects, panels and assistant tools by pasting a link, or have an AI make one for you.

## Install

Get it from the [Cuelight website](https://cuelight.mrgray.online), which also has guides, or download the newest installer from [Releases](https://github.com/spoonancer/cuelight/releases/latest).

**Mac:** open the `.dmg` and drag Cuelight into Applications. The first time you open it, macOS says it can't check the app. Go to System Settings > Privacy & Security, scroll down and choose Open Anyway.

**Windows:** run the `.exe`. If Windows shows a blue warning, choose More info, then Run anyway.

These warnings appear because Cuelight isn't signed with a paid developer certificate. If you'd rather not trust an unsigned app, you can [build it yourself](#build-it-yourself).

### Updates

Cuelight looks for a new version when it opens and every few hours, and downloads it in the background. An **Update** button appears when it's ready.

- **Windows** installs it when you press the button, or by itself the next time you close Cuelight.
- **Mac:** press the button, then drag Cuelight into Applications and choose Replace. macOS only allows fully automatic updates for apps signed with a paid Apple certificate. You may have to allow it under Privacy & Security, and allow screen recording, again.

You can turn automatic downloads off, or check by hand, in Settings > Updates. Turn on the **Beta channel** there to get new features early. If you are on a beta, the same page can take you back to the latest stable version.

## Plugins

Plugins add new things to Cuelight without changing the app: visuals, effects, panels, commands, and tools for the AI assistant. They are small folders that anyone can make and share as a GitHub link. They need version 0.5 or newer.

### Add one

1. Open **Settings > Plugins**, or press the puzzle piece at the top.
2. Paste the plugin's GitHub link and press **Look at it**.
3. Read what it asks for, then add it.

Good ones to start with:

- **Confetti:** `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/confetti`
- **Charts:** `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/charts`
- **Glitch and pixels:** `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/glitch`
- **YouTube chapters:** `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/chapters`

Most plugins run sealed off from your files and the internet, and can only do what you agree to. Some run a program on your computer. Cuelight warns you about those, so only add them if you trust the maker.

### Have an AI make one for you

You don't need to know how to code. Copy this into an AI that can write files, such as Claude Code or Codex, and describe what you want at the end:

```text
I want you to make a plugin for Cuelight, an open-source video editor for Mac and Windows.

1. Get the code: https://github.com/spoonancer/cuelight (clone it, or read it online). Read AGENTS.md and docs/PLUGINS.md first, then look at the examples in examples/plugins.
2. Ask me anything you need to know about what I want. Then make the plugin in a new folder of its own, outside the Cuelight code, with `npm run plugin -- create <folder>`. Don't change Cuelight itself.
3. Ask for as little access as the plugin needs in plugin.json.
4. Test it with `npm run plugin -- check <folder>`, look at the pictures it draws with `npm run plugin -- preview <folder>`, and fix whatever is wrong or doesn't look good.
5. Tell me how to try it in Cuelight (Settings > Plugins > From a folder I'm working in) and how to share it as a GitHub link.

The plugin I want:
```

### Make and share your own

[docs/PLUGINS.md](docs/PLUGINS.md) explains everything, and [examples/plugins](examples/plugins) has five to learn from. To share yours, put its folder on GitHub and send people the link. Add the topic `cuelight-plugin` so others can [find it](https://github.com/topics/cuelight-plugin).

## Make a video by hand

- **Add things** with the buttons on the left. They appear at the playhead. Click one in the picture to move or resize it.
- **Files:** click a file to preview it. Press **+** or drag it to the timeline to use it.
- **Animate:** select something, then use the buttons under **Animate from the playhead**. Or press **Moving it**, **Resizing it** or **Turning it** and act it out: hold the mouse button and move, and Cuelight plays back exactly what you did.
- **Mouse:** choose **Click on**, **Move to**, **Drag a window** or **Close a window**, then point at the picture.
- **Camera:** press **Camera** and drag the frame over what you want to see. Pull a corner to zoom, or click a window to fill the picture with it.
- **Record screen** captures a real screen or window, with your voice or the computer's sound if you want. On a Mac, the mouse is recorded separately and smoothed, so you can change or hide it later. On Windows, the recording shows your own mouse as it was. On a Mac, allow Cuelight under Privacy & Security > Screen & System Audio Recording first.

## Arrange the window

Every part of the editor is a panel: Media, Player, Properties, Timeline and Assistant. **Transcript** and the panels of [plugins](#plugins) open from the layout button.

- **Move** a panel by dragging its name. Drop it at an edge of another panel to put it beside it, in the middle to stack the two as tabs, or at the edge of the window to use the full width or height.
- **Resize** by dragging the space between panels.
- **Pop out** with the arrow button on a panel. It opens in a window of its own, for example on a second screen, and keeps working as usual. Close that window and the panel goes back where it was. When the player leaves, the timeline takes its space.
- **More** (the three dots) floats a panel over the others, fills the window with it, or hides it.
- **Layout**, at the top, has ready-made layouts, saves your own, brings back hidden panels and resets everything.

Cuelight remembers your layout, including the windows.

## Edit by text

Open the **Transcript** panel and press **Listen to the video**. Select words and press **Delete** to cut that part of the whole video, or **Move** to put it somewhere else. Pauses and words like "um" are marked for you: click a pause to keep it, then cut the rest in one press. This uses the same model as captions. Without it, only pauses are found.

## Styles

A style holds colors, letters, captions, motion, sounds and written rules for the assistant. Choose one with nothing selected, under **Style**, or press **Styles** to see them all. Colors named after the style, such as Style accent, change with it. Save the look of a finished video as a style of your own and use it again.

A saved style also explains how to make another video like it. Cuelight measures every scene: what is where, sizes, timing, camera moves, text, colors and sounds. Claude or ChatGPT then studies the video and writes a full breakdown, from the hook to a step-by-step recipe. That uses some of your plan, and you can turn it off when you save. You can also ask for a style based on a reference video.

## Color, speed, following and 3D

Select something to find these in **Properties**:

- **Color:** brightness, contrast, warmth, dark corners, grain, or an imported `.cube` color table. With nothing selected, it changes the whole video.
- **Crop and mix:** crop, blur, blend, or remove a green screen.
- **Speed:** freeze a frame, or slow down or speed up around the playhead.
- **Follow something:** stick a label, or an **Adjust** layer that blurs or pixelates, to something that moves in a video.
- **Keep someone in view:** turns a wide video into one that fills a tall or square picture.
- **Tilt in 3D:** turns flat windows in depth. For real 3D, add a **3D scene** and put shapes, `.glb` models or your own layers in it.

## 2K and 4K

Pick **1080p**, **2K** or **4K** under **Quality** with nothing selected, or when you export. Your layout stays the same: text, windows and shapes are redrawn sharp at the new size, and footage is read from the full-quality original.

Footage larger than 1080p is kept in the project exactly as you filmed it, next to a smaller copy that keeps editing quick. HDR footage from phones is converted to normal color.

The app draws and encodes exports with your graphics card. If that isn't possible, it uses the processor instead, which is slower but gives the same video.

## The assistant

Choose who to edit with at the top of the panel.

**Claude** runs [Claude Code](https://code.claude.com), Anthropic's own program, with your own Claude plan. Press **Set up Claude** once to download it from Anthropic's official package (about 160 MB), then **Open sign-in**. You sign in with Claude Code itself, so Cuelight never sees your account.

**ChatGPT** runs OpenAI's open-source [Codex](https://github.com/openai/codex) engine with your own ChatGPT plan. Press **Open sign-in** and finish in your browser.

**Other** connects any AI app that supports MCP, such as Cursor, VS Code, Windsurf, Gemini CLI, LM Studio or the Claude app. You talk to it there, and its edits appear in Cuelight. Keep Cuelight open while you use it.

**Local** runs a small model on your own computer, described [below](#local-ai). It is much weaker than Claude or ChatGPT, and only manages one small edit at a time.

Claude and ChatGPT use your plan, not paid API credits:

- API keys are never passed on.
- Before each message Cuelight checks that you're signed in with a plan, and sends nothing if you aren't.
- It stops when your plan is used up.
- If usage credits are turned on in your Claude account, you choose what happens next in Settings > Assistant: **Pause** (the standard choice, at 95% of the plan) or **Continue with usage credits**, which cost money. With credits turned off, it never pauses early.
- ChatGPT always pauses at 95% if your account has paid credits. To rule out paid usage completely, turn credits off in your account settings.

The assistant asks when something important is unclear, keeps a list of steps, and carries on by itself if a reply ends before the steps are done. In the panel it can only use Cuelight's editing tools. It can't open your files or run commands.

Drop, paste or pick files to send them with a message, or attach the frame at the playhead. Pictures can be drawn on to point at things. Choose whether each file is only to look at, or to use in the video. One undo takes back everything a reply changed.

It draws pictures with code by default. With ChatGPT connected it can also generate images, which use more of your plan. You can turn that off in Settings > Assistant.

## Reference videos

Paste a link to a video in the chat, for example "make mine feel like this one", and the assistant studies it: every cut, the pacing, the text, what is said and the tempo. It works with YouTube and most other video sites, for videos up to an hour long.

The first time, Cuelight gets [yt-dlp](https://github.com/yt-dlp/yt-dlp) (about 40 MB) from its own GitHub page, and keeps it up to date after that. You don't have to install anything. To read what is said, it uses the same model as captions.

A reference is only for studying. It is kept apart from your projects, never becomes part of one, and only the latest 12 are kept. Cuelight never signs in to a site for you, so private videos don't work. Only download videos you're allowed to.

## Sound

Import sounds, record your voice, or generate effects, music and voiceovers with ElevenLabs. Add your key in Settings > ElevenLabs. The app encrypts it with your computer's own key storage. You see the credits left and the cost before you generate. Every generated sound is kept in a library that all your projects share, so using it again is free.

The assistants can also make clicks, pops, whooshes, chimes and simple tunes with code. That needs no key and no credits, and it's what they try first. ElevenLabs is for voices and realistic recordings.

You can ask for one yourself: press **Effect** or **Music**, then choose Claude, ChatGPT or the local model under **Made by**. These can be up to 60 seconds long.

## Captions

Press **Captions** to have the speech in your video written out, timed to each word. Click the captions to correct a line or change how they look. If you add or move speech later, press **Captions** again to update them. That replaces your corrections, and one undo brings them back.

Turn on **Lower for speech** for music with singing, so it isn't captioned.

## Local AI

Captions need a model that runs on your computer. Get it in Settings > Local AI. Your sound is never sent anywhere.

| Model | Used for | Download | Memory while working |
| --- | --- | --- | --- |
| Whisper large v3 turbo | Captions and transcripts | 574 MB | 1.2 GB |
| Whisper small | The same, on older computers | 190 MB | 600 MB |
| Qwen3 4B | Small text jobs | 2.5 GB | 3.4 GB |
| Qwen3 8B | Small text jobs, done better | 5.0 GB | 6.2 GB |

With a Qwen3 model, Claude and ChatGPT can hand over dull work such as tidying a transcript, which uses less of your plan. Only one model is in memory at a time. It leaves after 5 quiet minutes, or when an export starts.

## Projects

Projects are saved in `Cuelight/Projects` and videos in `Cuelight/Exports`, inside your Movies folder (Videos on Windows). Change that in Settings > Save locations.

Each project is one folder, media included. The folder has the project's name, and is renamed when you rename the project. To move one to another computer, close Cuelight, copy the folder to the same place there, and open it from **Projects**.

## Keys

| Key | Does |
| --- | --- |
| Space | Play or pause |
| J, K, L | Play backward, stop, play forward. Press J or L again to go faster. Hold K and tap J or L to move one frame |
| ← → | One frame (ten with Shift) |
| F | Full screen |
| ⌘/Ctrl J | Show or hide the assistant |
| ⌘/Ctrl K | Find any command by typing |
| S or C | Split at the playhead |
| I, O | Mark the start and end of a part, to cut out or export. X clears it |
| M | Add a section |
| Shift while resizing | Keep the shape |
| Shift while moving | Move in a straight line |
| Alt while dragging | Turn snapping off |
| Drag over empty timeline | Select several blocks |
| Drag a block up or down | Move it to another track |
| Shift + Delete | Delete and close the gap |
| Shift-click | Add a block to the selection, or take it out |
| ⌘/Ctrl A | Select every block |
| Delete | Delete what is selected |
| ⌘/Ctrl D | Duplicate |
| ⌘/Ctrl Z, ⇧⌘/Ctrl Shift Z | Undo, redo |

## Build it yourself

You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
git clone https://github.com/spoonancer/cuelight.git
cd cuelight
npm install
```

| Command | Does |
| --- | --- |
| `npm start` | Opens the editor in your browser. Use Chrome or Edge. |
| `npm run package:mac` | Builds the Mac installer. Needs a Mac. |
| `npm run package:win` | Builds the Windows installer. Works on Windows or a Mac. |
| `npm test` | Runs every check, including real exports |
| `npm run typecheck` | Checks the types |
| `npm run plugin` | Makes and checks [plugins](docs/PLUGINS.md) |
| `npm run doctor` | Lists the video encoders that work on this computer |

Installers are saved in `release`. Run `npm install` on each computer instead of copying `node_modules`.

### Where things are

- `shared/`: the project format, edits, motion and renderer. The preview and exporter run the same drawing code.
- `server/`: the local server, exporter, assistants and `mcp.ts`, the connection AI apps use. It only accepts requests from this computer.
- `web/`: the editor.
- `desktop/`: the app window, screen recorder and updater.
- `examples/plugins/`: plugins to use and learn from.

### Publish a new version

1. Raise `version` in `package.json`, then run `npm install`.
2. Run `npm test`, `npm run package:mac` and `npm run package:win`.
3. Make a GitHub release tagged with the version, such as `v0.2.1`, and attach the new `.dmg`, the `.exe`, `latest-mac.yml` and `latest.yml` from `release`. Installed copies find it through those two `.yml` files.

## License

Cuelight is free software under the [GNU General Public License, version 3](LICENSE). You may use, change and share it. If you share a changed version, you have to share its source code under the same license.

## Other people's work

Cuelight is not made or endorsed by Anthropic, OpenAI or ElevenLabs. The installers include [FFmpeg](https://ffmpeg.org) (GPL 3, built by [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static)) and OpenAI Codex (Apache 2.0), [whisper.node](https://github.com/whisper-node/whisper.node) and [node-llama-cpp](https://github.com/withcatai/node-llama-cpp) (MIT), [three.js](https://threejs.org) (MIT) and [Dockview](https://dockview.dev) (MIT), unchanged and with their licenses. Claude Code is not included and has [its own terms](https://code.claude.com/docs/en/legal-and-compliance).
