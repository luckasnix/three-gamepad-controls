# GamepadMapControls

A ready-to-use `GamepadControls` subclass that maps gamepad inputs to [Three.js MapControls](https://threejs.org/docs/#MapControls) — orbit, pan, and dolly — designed for bird's-eye map navigation where **pan is the primary action**.

Built on top of `GamepadControls`, it inherits the full [Web Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API) lifecycle (connect/disconnect events, per-frame polling, and `dispose()`), so you only need to instantiate it and drop `update()` into your render loop.

Compared to [`GamepadOrbitControls`](./gamepad-orbit-controls.md), the left and right stick assignments are swapped: left stick pans the map and right stick orbits. This matches the `MapControls` mouse conventions (`LEFT = PAN`, `RIGHT = ROTATE`). Note that `MapControls` pans in world space (orthogonal to `camera.up`) rather than screen space.

All bindings and speed multipliers are configurable via the `options` parameter.

## Default Bindings

| Input | Action |
| --- | --- |
| Left stick | Pan (translate camera + target) |
| Right stick | Orbit (rotate around target) |
| Left trigger (analog) | Zoom out (dolly out) |
| Right trigger (analog) | Zoom in (dolly in) |

Every binding is remappable via the `options` parameter.

## Constructor

`new GamepadMapControls(controls, options?)`

| Parameter | Type | Description |
| --- | --- | --- |
| `controls` | `MapControls` | __Required.__ The Three.js `MapControls` instance to wrap. |
| `options` | `Partial<GamepadOrbitControlsOptions>` | Optional configuration. Any property not provided falls back to its default. |

### `options`

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `gamepadIndex` | `number` | `undefined` | Browser-assigned reusable slot ([`MIN_GAMEPAD_INDEX`](./core.md#min_gamepad_index) to [`MAX_GAMEPAD_INDEX`](./core.md#max_gamepad_index)). When omitted, adopts the lowest connected index and keeps that slot until its loss is observed, even if a lower index connects later; an explicit slot never falls back. Invalid values throw `RangeError`; a replacement may later reuse the same slot. |
| `rotateSpeed` | `number` | `1.0` | Multiplier on `MapControls.rotateSpeed`. |
| `panSpeed` | `number` | `1.0` | Multiplier on `MapControls.panSpeed`. |
| `zoomSpeed` | `number` | `1.0` | Multiplier on `MapControls.zoomSpeed`. |
| `panStick` | `GamepadStickBindingOptions` | Left stick + default pipeline | Axes and stateless pipeline for panning. |
| `rotateStick` | `GamepadStickBindingOptions` | Right stick + default pipeline | Axes and stateless pipeline for orbit rotation. |
| `buttonDeadzone` | `number` | `0.1` | Dead zone threshold for analog dolly triggers. |
| `buttonDollyIn` | `number` | `7` | Button index for zoom in — analog trigger value (right trigger). |
| `buttonDollyOut` | `number` | `6` | Button index for zoom out — analog trigger value (left trigger). |

Native speeds multiply the corresponding wrapper options, exactly as in Orbit. Zero effective speed blocks that action.

Each stick binding accepts optional `xAxis`, `yAxis`, and `pipeline` fields. Each field you omit or set to `undefined` keeps its Map default. For example, `panStick: { xAxis: undefined }` still uses the left stick's horizontal axis. Setting only `pipeline` replaces the default processing and keeps both axes for that action. Pipelines do not process dolly triggers. See [Stick Processing](./gamepad-stick-processing.md).

## Properties

Map inherits Orbit's independent `enabled`, `enableRotate`, `enablePan`, and `enableZoom` gates with its swapped stick bindings. See [Native input permissions](./gamepad-controls.md#native-input-permissions).

Inherits all properties from [`GamepadControls`](./gamepad-controls.md#properties).

## Automatic rotation and input composition

Map inherits [Orbit's automatic-rotation composition](./gamepad-orbit-controls.md#automatic-rotation-and-input-composition). Accepted pan, rotation, or dolly suspends new automatic rotation throughout the frame, including the public operations' synchronous updates and the following native update. Call `gamepadMapControls.update(delta)` before `mapControls.update(delta)` every frame.

Neutral input releases suspension on the next wrapper update, even with residual damping. Geometric limits retain valid intent; blocked input, zero effective gains, zero frame delta, and damping alone do not sustain suspension. Pausing releases suppression without ending the retained gamepad session. Disconnection, observed native disable, destination changes, disposal, and failed updates also release it.

The current `autoRotate` and `autoRotateSpeed` settings, application changes in callbacks, and native pointer rules remain intact. This behavior uses Map's configured bindings and works with either camera projection and either `screenSpacePanning` setting. The instance's native update adaptation is restored on disposal when still owned; later application replacements are preserved.

## Events

Inherits all events from [`GamepadControls`](./gamepad-controls.md#events).

Map inherits the [Orbit interaction lifecycle](./gamepad-orbit-controls.md#events). Gamepad `start` and `end` are dispatched on the wrapped `MapControls` instance; native operations remain responsible for `change`. The same rules apply to damping, pause, cancellation, synchronous callbacks, and interleaved mouse/gamepad events.

## Types

| Type | Description |
| --- | --- |
| `GamepadOrbitControlsOptions` | Type of the `options` parameter. Shared with [`GamepadOrbitControls`](./gamepad-orbit-controls.md). |

## Usage

```ts
import { Timer } from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import { GamepadMapControls } from "three-gamepad-controls";

const mapControls = new MapControls(camera, renderer.domElement);
// Optional: pauses automatically while accepted gamepad input is applied.
mapControls.autoRotate = true;
const gamepadMapControls = new GamepadMapControls(mapControls);

gamepadMapControls.addEventListener("connected", (event) => {
  console.log("Gamepad connected:", event.gamepad.id);
});

const timer = new Timer();

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  const delta = timer.getDelta();
  // Apply gamepad input through MapControls' public operations.
  gamepadMapControls.update(delta);
  // Continue the native damping and automatic movement update.
  mapControls.update(delta);
  renderer.render(scene, camera);
});

// Clean up when the controls are no longer needed.
renderer.setAnimationLoop(null);
gamepadMapControls.dispose();
mapControls.dispose();
timer.dispose();
```
