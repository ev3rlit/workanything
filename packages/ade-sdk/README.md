# @workanything/ade-sdk

Node 22+, TypeScript with NodeNext or Bundler module resolution. ES modules. No runtime dependencies. From a WorkAnything checkout run `task test:ade-sdk` to build and test the archive in an empty, offline consumer directory. Install the generated local file with `npm install /path/to/workanything-ade-sdk-0.1.0.tgz`. No registry upload is needed.

## Motion in a renderer

The optional animation of a live object should follow the user's device and operating system. Read the effective preference from `workAnything.channels.motion`. It starts conservatively with motion reduced until the host sends its first value. It never exposes the settings store or enables another channel.

```ts
const { motion } = workAnything.channels
const render = () => draw({ animate: !motion.getSnapshot() })
const unsubscribe = motion.subscribe(render)
render()
// Call unsubscribe() when the view is removed.
```

React renderers can use `useSyncExternalStore(motion.subscribe, motion.getSnapshot)`. Always update measured values. Suppress decorative transitions when the preference is true.

## Canvas extensions

Use the [meter example](examples/meter.ts) and [renderer](examples/renderer.ts). The example takes a number, scales it and publishes a new number. Build the renderer as standalone JavaScript, then pass the JavaScript text to `create`. Install the resulting JSON through the extension manager. The task writes this example to `.analysis/canvas-ade/meter.json`. Choose the extension on the canvas, connect its ports, select each connection and approve it for the current session. Unplugging removes that approval.

`defineObject` in `@workanything/ade-sdk/object` constructs an iframe package from fields, defaults, an optional JSON Schema and migrations, versioned channels and an HTML entry. The host validates inputs on installation. The renderer runs in a sandbox without Node or network access. The host injects `window.workAnything` with `ready`, `read`, `asset`, `onState`, `patch(changes, expectedRevision)` and `channels`. Use `RendererApi<FieldsData<typeof fields>, typeof ports>` as its type. The connection grants access only to a declared port. Every document edit still requires the current revision, write permission and a valid payload.

- Use the snapshot's `editing` flag to reveal controls only during interaction. Escape returns to the canvas unless a nested control consumes the key. Keep the preview useful when read-only and check `readOnly` independently before enabling changes.
- Inputs can subscribe to a number, series, text or flag. The latest state is delivered on subscription. A pulse is a numeric event and is never replayed. Clear your display on a status without a packet.
- Publish values with `await channels.publish(name, value)`. Use `await channels.clear(name)` when the state is unavailable. Retain and call the cleanup function returned by `subscribe`.
- A setNumber output handles a request from a setNumber input. Use `await channels.handle(name, handler)` and `await channels.request(name, value, {id, signal, timeoutMs})`. A handler may fail, be cancelled or time out. Check its signal before side effects. A command does not grant document access. Use a separate revision-checked patch for edits.
- The bridge accepts 20 messages per second and 64 KiB per message including its envelope. Throttle rapid changes and coalesce repeated values. A sandbox handler must finish within the bridge deadline. The host isolates canvas sessions and drops transient values and approvals on close.

## Trusted hosts

The [standalone example](examples/consumer.ts) uses `ChannelHost` from `@workanything/ade-sdk/host`. A host mounts only allowed object IDs, configures explicit links and provides an authorization callback. Call `refresh()` immediately when access changes and `dispose()` on close. Never give a renderer the host instance.

Use `definePorts` with `standard` or supply `state`, `event`, `command` with versioned contracts and parsers that accept unknown input. The sender and receiver both validate a separate JSON copy. State may specify a positive TTL in milliseconds. Multiple producers on one input or a cyclic route suspend delivery. Every command needs a live route, valid response, deadline and current authorization. A bounded cache rejects duplicate request IDs within the same stream and link. This is local session messaging. Durable writes require their own idempotency key and the document's change API.

When a suspended page becomes visible or is restored from history, call `host.refresh()` before reading cached data. The canvas host already handles these transitions. An expired state reports `stale` without a packet. A fresh publication reconnects the meter. Deadlines use both wall time and elapsed time, so background timer throttling or moving the clock back cannot extend them. A trusted handler must call `ctx.assertCurrent()` immediately before committing a change after any wait. Dropping a late reply cannot reverse an earlier side effect.

A trusted host can animate a connection with `host.watchActivity(link.id, kind => draw(kind))`. It returns a cleanup function. A successful data delivery emits `state` or `event` once per link, even when two controls subscribe. Mounting and replaying retained state are silent. A command emits `request` towards its handler. A valid response emits `reply` in the other direction. The callback receives only the kind, never the data. Activity neither grants access nor writes a log.

## Portable tools

Import `defineTool`, `readTool`, `toolFields` and `experienceCurve` from `@workanything/ade-sdk/tool`. For example, `defineTool("experience","Progression",{values:{base:100,growth:1.25,levels:100}})` returns a versioned JSON recipe. Save it to a file and import it in the canvas tool builder. Use `experienceCurve(recipe)` for the same rows in an independent app. The default level cost is `round(base * growth ** (level - 1))`. Cumulative values sum the rounded costs. Unsafe integers are rejected.

Recipes for experience, easing, probability, items, formula, conversion, palette, sprites and manager contain a title and constrained settings. Project data, grant state, credentials and source object IDs stay outside the exported recipe. Expressions are scalar math parsed and checked again in the host. Imported recipes do not execute user JavaScript.

## Versioned packages for the canvas shelf

Use `@workanything/ade-sdk/catalog` to prepare a portable definition. Run this in a local Node.js project with the SDK installed. Open the resulting file in **확장 보관함** and review the definition and permissions before installing it.

```ts
import {writeFile} from "node:fs/promises";
import {packageFile} from "@workanything/ade-sdk/catalog";

const pack = await packageFile({
  id: "studio.percent", title: "Percentage", version: "1.0.0",
  component: {kind: "integration", scale: 100, offset: 0},
});
await writeFile("percent.wa-pack.json", JSON.stringify(pack, null, 2));
```

- `object` carries a tool recipe. An `agent` carries its role, instructions, skills and criteria. A `skill` contains Markdown that you can place on the canvas or attach to a selected agent.
- `template` creates a parameter, formula and chart with explicit links. A `workflow` takes a portable graph with local input aliases. Use the shelf to export an existing function so it can be rebound. The host rejects stored agent responses and execution grants. A `domain` bundles up to twelve definitions of these five kinds.
- A `renderer` consumes a number on `value`. An `inspector` also requests changes on `apply`. An `integration` publishes a linear transformation on `result`. These three use a host-provided sandbox. Approve individual connections after placement. For your own HTML entry, use the extension manager and `defineObject`.
- Each ID and semantic version identifies one release. New placements bind to a specific release. Removing an installation preserves existing canvas data. Native objects keep their settings and sandbox objects show a fallback until their version is available again.
- Files contain an edition and a SHA-256 digest of its canonical JSON. The digest detects changes. It cannot establish the author's identity. Inspect any instructions, constants and text you include in a publication. The host checks the complete schema and graph again before use. Personal installs stay on the current host. Team installs use the configured server's extension registry.


## HTML objects

Use `channelScript(declaration)` from `@workanything/ade-sdk/object` to generate one data block for your HTML. Include it before your application script. `HtmlApi<typeof declaration>` describes the optional `window.workAnything` global in this opaque frame. It exposes the channel API and its version. Templates can opt into local React and `ReactDOM.createRoot` with `<!--wa:react-->`. Compile any JSX or TypeScript ahead of time.

```ts
import { channelScript, type HtmlApi } from "@workanything/ade-sdk/object";
const declaration = {version: 1, inputs: {radius: "number"}, outputs: {area: "number"}} as const;
const dataBlock = channelScript(declaration);

function mount(api?: HtmlApi<typeof declaration>) {
  return api?.channels.subscribe("radius", ({packet}) => {
    const request = packet
      ? api.channels.publish("area", Math.PI * packet.value ** 2)
      : api.channels.clear("area");
    void request.catch(console.error);
  });
}
```

The declaration is limited to 8 KiB. Explicit runs receive a private MessagePort. Previews receive no channel API. Ask the user to grant the specific connections from the selected object's connection menu. A command request and a state subscription require separate approvals. Stop publishing when disconnected. New runs require new grants. The HTML bridge permits up to 64 messages per second and 32 outstanding client requests. Keep live measurements below this rate and batch readings into series when useful.

### Procedural scalar fields

```ts
import {compileScalarGraph} from "@workanything/ade-sdk/graph"
const program = compileScalarGraph({
  nodes: [{id:"axis", op:"v"}, {id:"bands", op:"wave", inputs:["axis"]}],
  output: "bands"
}, 4)
const intensity = program.sample(0, 1 / 16) // 1
```

The graph accepts up to 32 nodes. `program.glsl` reads `vec2 waUv` and defines `float waMask`. Intermediate values are limited to ±1000, the mask to [0,1]. Only validated numeric constants and fixed operators enter the shader. `program.active` names nodes that reach the output.

## Ordered decisions

The `@workanything/ade-sdk/decision` entry point has no browser or renderer dependency. It validates a data table once, then evaluates snapshots without interpreting user code.

```ts
import {compileDecision} from "@workanything/ade-sdk/decision"

const thermostat = compileDecision({
  rules: [
    {id:"cool", from:"off", all:[{field:"temperature",op:"lt",value:18}], then:"heat"},
    {id:"hold", from:"heat", all:[{field:"temperature",op:"lt",value:21}], then:"heat"}
  ],
  otherwise:"off"
}, {actions:["heat","off"], fields:{temperature:[-40,60]}})

const first = thermostat.decide({temperature:17},"off")
const next = thermostat.decide({temperature:20},first.action)
```

A rule optionally restricts the previous state. All conditions must hold. The first match wins, with index `rules.length` for the fallback. A decision never chains into a second transition on the same call. The host owns the state and chooses when to advance it. Use `program.fields` for the required numeric inputs. Bounds constrain thresholds. Missing inputs and non-finite readings throw `DecisionError`. A table has up to 24 ordered rules with 1–6 comparisons per rule and at most 64 declared fields and 64 actions.

## Numeric inputs

Declare a finite interval once to give the canvas a useful parameter when the inlet is dragged into open space. The receiver reports `invalid` outside the closed interval and the inspector reflects the same status. The increment applies to the created slider. Continuous values inside the interval remain valid.

```ts
import { definePorts, numericInput } from "@workanything/ade-sdk"

const speed = { title: "Speed", unit: "m/s", min: 0.1, max: 8, step: 0.05, value: 3.2 }
const ports = definePorts({ inputs: { speed: numericInput(speed) }, outputs: {} })
const channels = { version: 1, inputs: { speed: "number" }, controls: { speed } } as const
```

Use `ports` for a mounted TypeScript object and `channels` for an HTML declaration or extension manifest. The map is optional and accepts only declared number inputs. A control never grants write or execution access. No default value is published until the input has a real source.


### Image responses

The `images` entry point prepares a response containing titles, creation prompts and SHA-256 digests. Give the original images to the recipient alongside the response. There is no endpoint, file path, automatic transfer or write grant in the response.

```ts
import { imageReply, readImageSet } from "@workanything/ade-sdk/images"

async function compare(leaf: Blob, light: Blob) {
  const reply = await imageReply("Forest guide", [
    { title: "Spring", prompt: "Green leaves", file: leaf },
    { title: "Evening", prompt: "Amber lantern", file: light }
  ])
  const manifest = readImageSet(reply.text)
  if (!manifest) throw Error("Check the image set")
  return JSON.stringify(reply)
}
```

Each blob must have a PNG, JPEG or WebP MIME type. Use 1–8 files with distinct titles and content, up to 32 MiB each and 64 MiB total. Save the returned JSON as the input of `wa ade answer` for the reviewed request. WorkAnything checks the selected files against the manifest independently of their order, decodes them, and creates a linked art object for each image. The result card also shows the first eligible original if the requester explicitly included a visual reference on this canvas.

