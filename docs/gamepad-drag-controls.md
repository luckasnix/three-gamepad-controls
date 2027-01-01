# GamepadDragControls

A ready-to-use `GamepadControls` subclass that maps gamepad inputs to [Three.js DragControls](https://threejs.org/docs/#DragControls) - hover, grab/drop, drag, and rotate - using the center of the viewport as a logical reticle.

Built on top of `GamepadControls`, it inherits the full [Web Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API) lifecycle (connect/disconnect events, per-frame polling, and `dispose()`), so you only need to instantiate it and drop `update()` into your render loop.

Unlike mouse-driven `DragControls`, this wrapper does not render or move a cursor. It raycasts from NDC `(0, 0)`, emits native `DragControls` events from the wrapped instance, and uses a grab/drop flow: press the select button once to grab the centered object, then press it again to drop.

All bindings and speed multipliers are configurable via the `options` parameter.

## Default Bindings

| Input | Action |
| --- | --- |
| South face button | Grab / drop the object under the center reticle |
| Left stick | Drag selected object in camera view space |
| Right stick | Rotate selected object in camera view space |

Every binding is remappable via the `options` parameter.

No visual reticle is rendered by the library. Draw your own center marker in the application if users need a visible target.

## Constructor

`new GamepadDragControls(controls, options?)`

| Parameter | Type | Description |
| --- | --- | --- |
| `controls` | `DragControls` | __Required.__ The Three.js `DragControls` instance to wrap. |
| `options` | `Partial<GamepadDragControlsOptions>` | Optional configuration. Any property not provided falls back to its default. |

### `options`

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `gamepadIndex` | `number` | `undefined` | Browser-assigned reusable slot ([`MIN_GAMEPAD_INDEX`](./core.md#min_gamepad_index) to [`MAX_GAMEPAD_INDEX`](./core.md#max_gamepad_index)). When omitted, adopts the lowest connected index and keeps that slot until its loss is observed, even if a lower index connects later; an explicit slot never falls back. Invalid values throw `RangeError`; a replacement may later reuse the same slot. |
| `dragSpeed` | `number` | `1.0` | Effective viewport widths/heights per second at full processed input on each axis. |
| `rotateSpeed` | `number` | `1.0` | Multiplier on `DragControls.rotateSpeed` for rotation. |
| `dragStick` | `GamepadStickBindingOptions` | Left stick + default pipeline | Axes and stateless pipeline for dragging. |
| `rotateStick` | `GamepadStickBindingOptions` | Right stick + default pipeline | Axes and stateless pipeline for object rotation. |
| `buttonSelect` | `number` | `0` | Button index for grab / drop (south face button). |

Gamepad input respects `DragControls.enabled`, `objects`, `recursive`, `transformGroup`, `raycaster`, and `rotateSpeed`. When `transformGroup` is `true`, this wrapper selects the outermost `Group` in the intersected object's parent chain. This differs from the native pointer implementation, whose group behavior is limited to the configured draggable-object list.

Each stick binding accepts optional `xAxis`, `yAxis`, and `pipeline` fields and merges them independently with the action default. The select button is not processed by either stick pipeline. See [Stick Processing](./gamepad-stick-processing.md).

## Translation and projection

Dragging moves in the camera-facing plane. With `dragSpeed: 1`, a processed horizontal input of `1` moves one effective viewport width per second; a processed vertical input of `-1` moves one effective viewport height upward per second. Smaller processed inputs retain their analog intensity. The same command produces the same normalized screen displacement at perspective zoom `1` and `2`.

Perspective movement uses the selected position's camera-space depth and the current projection, including zoom, aspect ratio, and `setViewOffset()` crops. Orthographic movement uses the projected viewport dimensions independently of depth. Crop offsets locate the view window; they are not added to the selected object's position. Camera world matrices, including parents, are refreshed before raycasting and movement. Dragging uses world-space view directions; rotation retains the native `DragControls` convention based on camera-local axes.

If the parent's world matrix cannot be inverted (for example, because one scale component is zero), or if the new world or local position is non-finite, the wrapper skips translation for that frame. The object stays selected and keeps its local position. Translation resumes from the last valid world position without accumulating skipped input. Rotation still works and can emit `drag` on its own.

The application must call `updateProjectionMatrix()` after directly changing `zoom`, `fov`, `aspect`, or other projection properties. The wrapper reads the published projection on every movement update, so changing zoom during a grab adjusts world-space speed without releasing or repositioning the selected object.

```ts
camera.zoom = 2;
camera.updateProjectionMatrix();
```

## Properties

When `update()` observes `DragControls.enabled === false`, the wrapper releases its selection and clears hover. It rechecks permissions before grabbing an object and after `dragstart`, `drag`, and a button-triggered `dragend`. The wrapper consumes any select press it observes while the native control is disabled. Grabbing an object after re-enabling requires a new press.

Setting only `GamepadDragControls.enabled` to `false` pauses updates and preserves any current selection and hover. Pausing the wrapper in `dragend` keeps the existing hover. See [Native input permissions](./gamepad-controls.md#native-input-permissions).

Inherits all properties from [`GamepadControls`](./gamepad-controls.md#properties).

## Events

Inherits all events from [`GamepadControls`](./gamepad-controls.md#events).

The wrapped `DragControls` instance continues to dispatch its native events:

| Event | Description |
| --- | --- |
| `hoveron` | Fired when the center reticle ray moves onto a draggable object. |
| `hoveroff` | Fired when the reticle leaves the hovered object or the wrapper clears hover on native disable, gamepad disconnection, or disposal. |
| `dragstart` | Fired when a gamepad press grabs an object. |
| `drag` | Fired once per frame when gamepad input changes the selected object's local position or orientation, even when both change. |
| `dragend` | Fired when a gamepad press drops an object, when the wrapped controls are disabled, when the gamepad disconnects, or when the wrapper is disposed. |

Dropping an object normally leaves hover unchanged. If the `dragend` listeners leave `DragControls.enabled` set to `false`, the wrapper emits `hoveroff` once before that `update()` returns. The event identifies the originally hovered object, even when `dragend` identifies its group. After re-enabling, the next raycast emits `hoveron` if the same object is still under the reticle. Holding select does not start another drag.

The object stays selected when stick input leaves its position and orientation unchanged. For example, `update(0)` emits no `drag`. With `dragSpeed: 0`, rotation alone can still trigger the event. With either rotation speed set to zero, translation alone can still trigger it.

If you use the same sticks for camera navigation and dragging, pause the camera gamepad control on `dragstart` and re-enable it on `dragend`.

## Types

| Type | Description |
| --- | --- |
| `GamepadDragControlsOptions` | Type of the `options` parameter accepted by the `GamepadDragControls` constructor. |

## Usage

```ts
import { Timer } from "three";
import { DragControls } from "three/addons/controls/DragControls.js";
import { GamepadDragControls } from "three-gamepad-controls";

const dragControls = new DragControls(objects, camera, renderer.domElement);
// The wrapper raycasts from the viewport center; provide a visual reticle if needed.
const gamepadDragControls = new GamepadDragControls(dragControls);

dragControls.addEventListener("dragstart", (event) => {
  console.log("Grabbed:", event.object.name);
  // Pause any camera gamepad controls that share these sticks.
});

dragControls.addEventListener("dragend", () => {
  // Re-enable shared camera gamepad controls here.
});

const timer = new Timer();

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  const delta = timer.getDelta();
  gamepadDragControls.update(delta);
  renderer.render(scene, camera);
});

// Clean up when the controls are no longer needed.
renderer.setAnimationLoop(null);
gamepadDragControls.dispose();
dragControls.dispose();
timer.dispose();
```
