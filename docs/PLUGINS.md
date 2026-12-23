# Plugins

A plugin is a small folder that adds something to Cuelight: a new kind of visual, an effect, a panel, a command, or a tool for the AI assistant. You don't have to change or rebuild the editor, and anyone can add your plugin by pasting a link.

- [Add a plugin](#add-a-plugin)
- [Have an AI make one](#have-an-ai-make-one)
- [Make one yourself](#make-one-yourself)
- [plugin.json](#pluginjson)
- [Drawing: layers and effects](#drawing-layers-and-effects)
- [Scripts, commands and assistant tools](#scripts-commands-and-assistant-tools)
- [Panels](#panels)
- [The cuelight object](#the-cuelight-object)
- [Background code](#background-code)
- [Share it](#share-it)
- [What keeps people safe](#what-keeps-people-safe)
- [License](#license)

## Add a plugin

1. In Cuelight, open **Settings > Plugins**.
2. Paste the plugin's GitHub link and press **Look at it**. You can also pick a `.cuelight-plugin` file.
3. Read what it asks for, then add it.

Its visuals and commands appear in the Media panel and when you press ⌘/Ctrl K. Its effects are in Properties, under **Plugin effects**. The assistant learns about them by itself.

Try one of these first:

| Example | Adds | Link to paste |
| --- | --- | --- |
| Confetti | A burst of confetti | `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/confetti` |
| Charts | A bar chart and a counter | `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/charts` |
| Glitch and pixels | Three effects | `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/glitch` |
| YouTube chapters | A panel, a command and an assistant tool | `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/chapters` |
| Newest screenshot | A command that runs on your computer | `https://github.com/spoonancer/cuelight/tree/main/examples/plugins/newest-screenshot` |

## Have an AI make one

You don't need to know how to code. Copy this into an AI that can write files, such as Claude Code or Codex, and finish the last line.

```text
I want you to make a plugin for Cuelight, an open-source video editor for Mac and Windows.

1. Get the code: https://github.com/spoonancer/cuelight (clone it, or read it online). Read AGENTS.md and docs/PLUGINS.md first, then look at the examples in examples/plugins.
2. Ask me anything you need to know about what I want. Then make the plugin in a new folder of its own, outside the Cuelight code, with `npm run plugin -- create <folder>`. Don't change Cuelight itself.
3. Ask for as little access as the plugin needs in plugin.json.
4. Test it with `npm run plugin -- check <folder>`, look at the pictures it draws with `npm run plugin -- preview <folder>`, and fix whatever is wrong or doesn't look good.
5. Tell me how to try it in Cuelight (Settings > Plugins > From a folder I'm working in) and how to share it as a GitHub link.

The plugin I want:
```

## Make one yourself

You need [Node.js](https://nodejs.org) 22.18 or newer and Cuelight's code:

```bash
git clone https://github.com/spoonancer/cuelight.git
cd cuelight
npm install
```

| Command | Does |
| --- | --- |
| `npm run plugin -- create ../my-plugin` | Starts a plugin that already works |
| `npm run plugin -- check ../my-plugin` | Finds mistakes: missing files, settings that break it, frames that don't come out the same twice |
| `npm run plugin -- preview ../my-plugin` | Draws six moments of each visual into `../my-plugin/preview` |
| `npm run plugin -- pack ../my-plugin` | Makes one `.cuelight-plugin` file to send to someone |

To try it, open **Settings > Plugins > From a folder I'm working in** and choose the folder. Cuelight loads it again each time you save a file.

A plugin looks like this. Only `plugin.json` is required.

```text
my-plugin/
  plugin.json      what it is and what it may do
  visuals.js       draws its layers and effects
  script.js        runs its commands and assistant tools
  panel.html       a panel
  assets/          pictures, fonts and other files it uses
  README.md
```

`visuals.js` and `script.js` each have to be a single JavaScript module. They can't import other files, so bundle them first if you use libraries.

## plugin.json

```json
{
  "cuelight": 1,
  "id": "my-plugin",
  "name": "My plugin",
  "version": "1.0.0",
  "about": "What it adds, in one sentence.",
  "author": "Your name",
  "visuals": "visuals.js",
  "layers": [
    {
      "id": "badge",
      "name": "Badge",
      "about": "A round badge with a word in it",
      "width": 480, "height": 480, "duration": 4,
      "fields": [
        { "key": "text", "kind": "text", "label": "Text", "default": "New" },
        { "key": "color", "kind": "color", "label": "Color", "default": "#ffbe55" }
      ]
    }
  ]
}
```

| Name | What it is |
| --- | --- |
| `cuelight` | Always `1`, the version of this format |
| `id` | Lowercase letters, numbers and dashes. Never change it, because projects refer to it |
| `name`, `version`, `about`, `author`, `homepage` | Shown to people. Raise `version` for each release, as `1.2.3` |
| `visuals` | The file that draws `layers` and `effects` |
| `script` | A file that runs commands and tools, sealed off from the computer |
| `background` | The same, as a program on the computer. See [Background code](#background-code) |
| `layers` | New kinds of things for the timeline: `id`, `name`, `about`, `width`, `height`, `duration`, `fields`. `"full": true` fills the picture and ignores the camera |
| `effects` | Changes to how a layer looks: `id`, `name`, `about`, `fields`, `when` (`always`, `enter` or `exit`) and `duration` for the last two |
| `panels` | `id`, `name`, `file` (an HTML page), `width`, `height` |
| `commands` | `id`, `name`, and at most one of `panel` (opens it), `edits` (a list of edits) or `in` (`script` or `background`) |
| `tools` | For the assistant: `id`, `name`, `about`, `input` (fields), `in`, and `"changes": false` if it only reads |
| `access` | What it may do. See below |

The assistant reads `about`. Say what a thing is good for, not only what it is.

### Fields

Fields are settings. Cuelight builds the controls for them, and checks the values before your code gets them. Every field has a `key`, a `kind`, and usually a `label` and a `default`.

| Kind | Value | Also takes |
| --- | --- | --- |
| `number` | Number | `min`, `max`, `step`. With both limits it becomes a slider |
| `text`, `long` | Text on one line, or several | |
| `color` | A color such as `#ffbe55` | |
| `choice` | One of `options` | `options`: a list of texts, or of `{ "value", "label" }` |
| `switch` | `true` or `false` | |
| `picture` | An image from the project | Your code gets the picture itself, in `f.pictures` |
| `any` | Anything | Only for the input of tools |

For the input of a tool, `"optional": true` lets the assistant leave a field out.

### Access

Without `access`, a plugin only draws and shows panels. Ask for as little as you can, and use `why` to explain it. People see both before they add your plugin, and are asked again if a new version wants more.

```json
"access": {
  "project": true,
  "edit": true,
  "save": true,
  "websites": ["api.example.com", "*.example.org"],
  "why": "It looks up the weather for the city you type."
}
```

| Name | Allows |
| --- | --- |
| `project` | Reading the open project |
| `edit` | Reading and changing it, and importing files |
| `save` | Saving new files in the exports folder, and exporting |
| `websites` | Using these websites, through `cuelight.fetch` |

## Drawing: layers and effects

`visuals.js` exports `layers` and `effects`. Each entry has the same id as in `plugin.json`.

```js
export const layers = {
  badge: {
    // Runs once, if you need it. What it returns is f.setup from then on.
    async setup({ asset, canvas }) { return { logo: await asset('logo.png') } },
    draw(ctx, f) {
      const size = f.easeOut(f.time / 0.5)
      ctx.translate(f.w / 2, f.h / 2)
      ctx.scale(size, size)
      ctx.fillStyle = f.props.color
      ctx.beginPath()
      ctx.arc(0, 0, f.w * 0.42, 0, Math.PI * 2)
      ctx.fill()
    },
  },
}
```

`ctx` is a normal [canvas](https://developer.mozilla.org/docs/Web/API/CanvasRenderingContext2D). It is clear at the start of every frame, and already sized so that you draw from `0, 0` to `f.w, f.h` at any export quality.

### The one rule

**The same time always has to give the same picture.** People scrub backward and jump around, and the export draws every frame again. So work everything out from `f.time`. Don't remember anything between frames, look at the clock, or count frames yourself. `Math.random()` is safe, because it starts over for every frame. `npm run plugin -- check` tests this.

### What `f` holds

| Name | What it is |
| --- | --- |
| `w`, `h` | The size to draw in |
| `time`, `duration` | Seconds since the layer started, and how long it lasts |
| `progress` | 0 to 1 through the layer. For an effect with `enter` or `exit`: how much of the layer is there, so 1 is fully there |
| `frame`, `fps` | The number of the frame, and frames per second |
| `props` | The settings from your fields |
| `pictures` | The images of `picture` fields, or `null` when none is chosen |
| `style` | The colors of the project's style: `primary`, `accent`, `bg`, `text` |
| `stage` | The size of the whole picture, `{ w, h }` |
| `random(i)` | A number from 0 to 1 that is always the same for the same `i` |
| `ease(k)`, `easeOut(k)` | Smooth movement from 0 to 1 |
| `mix(a, b, k)`, `clamp(v, low, high)` | Between two numbers, and kept within limits |
| `setup` | What `setup` returned |
| `pixels`, `canvas` | The real size in pixels `{ w, h }`, and the canvas itself |

`asset(name)` in `setup` gives a file from `assets/`: pictures and JSON come ready to use, text files as text, and everything else as bytes. Fonts in `assets/` are loaded for you, named after their file: `assets/Bungee.ttf` is `ctx.font = '80px Bungee'`.

### Effects

An effect gets the layer as `f.picture`, on a clear picture as large as the stage. `f.box` says where the layer is: `x` and `y` of its middle, `w`, `h` and `rotation`. Draw the changed picture, and everything you leave out disappears.

```js
export const effects = {
  fade: { draw(ctx, f) { ctx.globalAlpha = f.progress; ctx.drawImage(f.picture, 0, 0, f.w, f.h) } },
}
```

### The graphics card

Add `context: 'webgl'` or `context: 'webgl2'` next to `draw`, and `ctx` is a WebGL context. Leave the result in premultiplied alpha, which is also how `f.picture` arrives. Its first row is the top one, and `UNPACK_FLIP_Y_WEBGL` has no effect on it, so flip the picture in your shader. The [glitch example](../examples/plugins/glitch/visuals.js) shows how. The maker commands can't run WebGL, so look at it in Cuelight.

A frame has about 16 milliseconds in the preview. A picture that takes more than 8 seconds is stopped, and the plugin is turned off if that happens twice.

## Scripts, commands and assistant tools

`script.js` runs out of sight and does the work behind commands, tools and panels.

```js
export const commands = {
  // What it returns is shown to the person.
  async tidy({ time, selection }, cuelight) { return 'Done.' },
}
export const tools = {
  // The input is what the assistant filled in. What it returns goes back to the assistant.
  async count_layers(input, cuelight) { return (await cuelight.project()).layers.length },
}
export const calls = {
  // Panels run these with cuelight.call('name', input).
  async read(input, cuelight) { return {} },
}
// Runs once, when the script starts.
export async function start(cuelight) {}
```

A script starts when it is first needed. Tools in a script need the Cuelight window to be open.

A command that always makes the same edits needs no code at all:

```json
"commands": [{ "id": "title", "name": "Add my title", "edits": [
  { "op": "add_layer", "layer": { "type": "text", "text": "Hello", "size": 120, "start": "$playhead", "duration": 3, "x": "$centerX", "y": "$centerY" } }
] }],
"access": { "edit": true }
```

It can use `$playhead`, `$width`, `$height`, `$centerX`, `$centerY` and `$duration`.

Edits are the same ones the assistant makes. `shared/guide.ts` describes all of them, and `shared/schema.ts` lists every kind of layer. To add your own visual, use `{ "type": "plugin", "use": "my-plugin/badge", "props": { "text": "Hi" }, "w": 480, "h": 480 }`.

## Panels

A panel is an HTML page. People can move it, resize it and pop it out like any other. Plain buttons, inputs and text already look like the rest of the editor, in every theme. For your own styles, use these colors: `--background`, `--button`, `--hover`, `--line`, `--text`, `--muted`, `--field`, `--accent`, `--on-accent`, `--bad`.

```html
<button class="primary" id="go">Add a badge</button>
<script type="module">
  document.getElementById('go').onclick = () => cuelight.addLayer({ type: 'plugin', use: 'my-plugin/badge', w: 480, h: 480 })
</script>
```

Scripts, styles and pictures from the plugin's folder work. Nothing loads from the internet, and storage and cookies are off, so use `cuelight.store`. A panel starts over when it moves to another window. Give every input a label, and make sure it still fits at 180 pixels wide.

## The cuelight object

Scripts, panels and background code all get the same `cuelight`. In a panel it is already there. Everything returns a promise.

| Call | Does | Access |
| --- | --- | --- |
| `project()` | Gives the whole project: `settings`, `layers`, `audio`, `camera`, `markers`, `assets` | `project` |
| `edit(edits, label)` | Makes edits, as one step to undo | `edit` |
| `addLayer(layer)` | Adds a layer at the playhead | `edit` |
| `importFile(name, data)` | Adds a picture, sound or video to the project, and gives its `id` | `edit` |
| `frame(time, width)` | A picture of the video, as a `data:` link | `project` |
| `selection()`, `select(ids)` | What is selected | `project` |
| `time()`, `seek(t)`, `play()`, `pause()` | The playhead | |
| `saveFile(name, data)` | Saves a new file in the exports folder, and gives its name | `save` |
| `exportVideo(options)` | Exports, and gives the file's name when it is done | `save` |
| `pickFile({ accept })` | Lets the person choose a file: `{ name, data }` or `null`. Call it from a click in a panel | |
| `asset(name)` | The bytes of a file in `assets/` | |
| `fetch(url, options)` | Like the normal one, with `ok`, `status`, `text()`, `json()` and `bytes()` | `websites` |
| `store.get(key)`, `store.set(key, value)` | Remembers up to 5 MB for your plugin | |
| `notify(text, isProblem)` | Shows a message | |
| `openPanel(id)` | Opens one of your panels | |
| `call(name, input)` | Runs something from `calls` in your script or background file | |
| `on(event, run)` | Hears about `time`, `playing`, `project` and `selection`. The last two need `project` | |

Don't put keys or passwords in a plugin. Ask the person for theirs, and keep it with `store`. It is saved as plain text on their computer, so say so.

## Background code

Use `background` when a plugin needs something the sealed files can't do: other programs, files on the computer, or a device. It exports `commands`, `tools`, `calls` and `start` just like a script, but runs in Node.js.

It can do anything an app can do, so people get a clear warning, and many will say no. Use it only when nothing else works. Everything it needs has to be in the plugin's folder, because nothing is installed for it.

## Share it

1. Run `npm run plugin -- check` once more.
2. Put the folder in a public GitHub repository. `plugin.json` can be at the top, or in a folder.
3. Share the link. For a plugin in a folder, open that folder on GitHub and copy the address.

Add the topic `cuelight-plugin` to the repository so people can [find it](https://github.com/topics/cuelight-plugin). To release a new version, raise `version` and push. Cuelight tells people about it, and they choose when to update.

## What keeps people safe

- Layers, effects, scripts and panels run sealed off from the editor. They can't open files, reach the internet or see the project by themselves. They can only ask, and Cuelight refuses what the person didn't agree to.
- Websites have to be named, and can't point to the person's own network unless that address is named.
- An assistant can't add plugins or agree to anything.
- **Background code is different.** It runs with the same rights as any app. Only add such a plugin if you trust who made it.
- No one checks plugins before they are shared. Read what one asks for, and look at its code if you're not sure.

If you find a way around any of this, please [report it privately](https://github.com/spoonancer/cuelight/security).

## License

Cuelight is under the [GNU General Public License, version 3](../LICENSE), and so are the examples. If you share a changed version of Cuelight, or a plugin built from one of the examples, you have to share its source code under the same license.
