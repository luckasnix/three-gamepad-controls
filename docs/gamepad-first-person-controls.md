# GamepadFirstPersonControls

A ready-to-use `GamepadControls` subclass that maps gamepad inputs to [Three.js FirstPersonControls](https://threejs.org/docs/#FirstPersonControls) - first-person movement and camera look - all driven by analog sticks and triggers.

Built on top of `GamepadControls`, it inherits the full [Web Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API) lifecycle (connect/disconnect events, per-frame polling, and `dispose()`), so you only need to instantiate it and drop `update()` into your render loop. Gamepad input is additive with keyboard/mouse input - both sources work simultaneously.

All bindings and speeds are configurable via the `options` parameter.

## Default Bindings

| Input | Action |
| --- | --- |
| Left stick | Move forward / backward / strafe in the XZ plane |
| Left trigger (analog) | Move up along Y |
| Right trigger (analog) | Move down along Y |
| Right stick | Look (yaw and pitch) |

Every binding is remappable via the `options` parameter.

## Constructor

`new GamepadFirstPersonControls(controls, options?)`

| Parameter | Type | Description |
| --- | --- | --- |
| `controls` | `FirstPersonControls` | __Required.__ The Three.js `FirstPersonControls` instance to wrap. |
| `options` | `Partial<GamepadFirstPersonControlsOptions>` | Optional configuration. Any property not provided falls back to its default. |

### `options`

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `gamepadIndex` | `number` | `undefined` | Browser-assigned reusable slot ([`MIN_GAMEPAD_INDEX`](./core.md#min_gamepad_index) to [`MAX_GAMEPAD_INDEX`](./core.md#max_gamepad_index)). When omitted, adopts the lowest connected index and keeps that slot until its loss is observed, even if a lower index connects later; an explicit slot never falls back. Invalid values throw `RangeError`; a replacement may later reuse the same slot. |
| `moveSpeed` | `number` | `1.0` | Multiplier on `FirstPersonControls.movementSpeed` for translation, applied after combined movement normalization. |
| `lookSpeed` | `number` | `1.0` | Multiplier on `FirstPersonControls.lookSpeed` for camera look. |
| `moveStick` | `GamepadStickBindingOptions` | Left stick + default pipeline | Axes and stateless pipeline for yaw-based movement in XZ. |
| `lookStick` | `GamepadStickBindingOptions` | Right stick + default pipeline | Axes and stateless pipeline for camera look. |
| `buttonDeadzone` | `number` | `0.1` | Dead zone threshold for the analog movement buttons. |
| `buttonMoveUp` | `number` | `6` | Button index for moving up along Y - analog trigger value (left trigger). |
| `buttonMoveDown` | `number` | `7` | Button index for moving down along Y - analog trigger value (right trigger). |

`moveSpeed` and `lookSpeed` multiply `FirstPersonControls`' own `movementSpeed` and `lookSpeed`, so adjusting those properties affects both input sources at once. Gamepad look respects `lookVertical`, and forward movement respects `heightSpeed`, `heightCoef`, `heightMin`, and `heightMax`.

Each stick binding accepts optional `xAxis`, `yAxis`, and `pipeline` fields. They merge independently with the action default, so `{ lookStick: { pipeline } }` keeps the right-stick axes. Pipelines do not affect the scalar trigger actions. See [Stick Processing](./gamepad-stick-processing.md).

## Movement and native input

Stick movement follows the native W/S/A/D keyboard frame: forward, backward, and strafe use the yaw stored by `FirstPersonControls` in the XZ plane. Triggers follow its R/F climb direction along Y. With an untransformed camera parent, these are world XZ and world Y. Camera pitch and roll do not tilt the movement axes. Like the native keyboard implementation, the wrapper adds these deltas directly to `controls.object.position`; it does not convert them through a transformed camera parent.

Each trigger must be strictly above `buttonDeadzone` before the filtered values are subtracted, so equal active triggers cancel. The wrapper then combines the processed stick's strafe and forward/backward values with the resulting climb value. When this three-component intention has magnitude greater than `1`, all components are divided by that magnitude, preserving direction. Intentions with magnitude at or below `1` retain their partial analog intensity. This normalization also applies to custom movement pipeline output and leaves the pipeline's result unchanged.

For example, full forward movement combined with full climb uses `1 / Math.sqrt(2)` for each component. Full strafe, forward and climb use `1 / Math.sqrt(3)` each. With unit speeds, `heightSpeed` disabled, `dampingFactor = 1` and a one-second delta, both combinations move a total distance of `1`. Combining three values of `0.5` leaves each value at `0.5`.

`delta`, `movementSpeed`, and `moveSpeed` are applied after normalization. Forward movement also applies `heightSpeed` using the frame's initial Y position, clamped between `heightMin` and `heightMax`, before any trigger climb. This height gain uses the normalized forward value and `moveSpeed` and does not apply to backward movement, strafe, or climb. Speed and height gains can increase the final displacement beyond unit length; the unit limit applies to the input intention.

Movement is applied before gamepad look, using the yaw at the start of the frame. Keep calling `gamepadControls.update(delta)` before `controls.update(delta)`: native keyboard and pointer input remain additive, with pointer movement retaining its own direction along the full camera look vector. The wrapper normalizes only gamepad movement; it does not normalize the sum with native input or change native movement state.

## Damping and lifecycle

Set `firstPersonControls.dampingFactor` to tune both movement and look. At `0.1`, each update closes 10% of the gap between the current and requested velocity. From rest, a held stick reaches 10% of its requested speed on the first update and 19% on the second. Centering the stick brings its target to zero and the camera eases to a stop. Set the factor to `1` for immediate response. A factor of `0` holds the existing velocity, including rest.

Each gamepad wrapper stores its own translation in scene units per second and its turn rates in degrees per second. It filters these once per enabled update, then multiplies them by `delta` in seconds. Smoothing therefore depends on the number of updates. Changes to speed, height gains and vertical look permissions affect the next target. Turning off `lookVertical` lets existing pitch velocity decay under the current damping factor. The stick pipelines remain stateless.

`gamepadFirstPersonControls.update(0)` still reads both sticks and advances movement and look damping. It leaves the camera position, orientation and native look angles unchanged, even with vertical constraints or camera roll. A separate call to `firstPersonControls.update(0)` can still reorient the camera.

Pausing the wrapper or disabling the native control freezes gamepad velocities. On resume they continue from the saved values using the current input. An observed disconnection or disposal clears them. A new camera starts with fresh gamepad velocities, and consecutive snapshots of the same connected slot preserve its motion.

## Auto-forward and input composition

Call `gamepadFirstPersonControls.update(delta)` **before** `firstPersonControls.update(delta)` with the same frame delta. An applied backward gamepad displacement suppresses only the automatic forward target in the next native update. With `dampingFactor = 1`, partial stick deflection produces proportional retreat, and neutral input resumes automatic movement if `autoForward` is still enabled. The native automatic movement follows the full look direction; gamepad retreat stays in the yaw-based XZ plane even when looking up or down.

While the wrapper is installed, calling `firstPersonControls.update()` without a delta passes zero seconds to the native control. Always pass the frame delta in seconds to `gamepadFirstPersonControls.update(delta)`.

The wrapper checks the filtered forward/backward displacement along the heading at the start of the frame. This includes inversions introduced by pipelines or gains. Reversing the stick can leave a few frames of retreat while the camera slows and changes direction. Strafe, climb and look have independent contributions.

When the longitudinal target returns to zero, the wrapper ends residual retreat at 0.1% of its speed at release. At a constant factor of `0.1`, a straight retreat ends on the 66th neutral update. Strafe and climb continue independently. On that same frame the native control can resume automatic forward movement if `autoForward` is enabled.

Keyboard and pointer movement remain additive, with their native direction, normalization, speed and damping. A held manual forward command can still oppose gamepad retreat. Accumulated native forward velocity can also carry the camera forward briefly while the automatic target is suspended.

Suppression is consumed by one native call, including a call with zero delta or disabled native controls. A new wrapper update drops any unconsumed request. Wrapper pause (including frames that call only the native update), native disable, observed gamepad disconnection, and `dispose()` release the intervention. Polling-only loss remains unobserved while the wrapper is paused; browser disconnection events remain active. A pending request belongs to the gamepad snapshot and camera that received the movement and does not transfer to a replacement destination.

The wrapper installs an update adapter only on the supplied native instance. During a suppressed native update, `autoForward` temporarily reads as `false`; assignments made during that call are retained, including an explicit assignment of `false`. Cleanup restores the property's descriptor and current configuration in `finally`, preserving later application property replacements. The original native update still computes manual targets and applies native damping and look.

`dispose()` is idempotent and restores the original update method only if the application has not replaced it. The wrapper does not dispose the native control, and reuse after disposal is unsupported. Recursive wrapper/native calls through the adapter during pipelines or native updates are ignored. Both stick pipelines are read and permissions are rechecked before applying input; a callback that pauses, disposes, disconnects, or changes the destination cancels that input frame. Applications sharing a native control or destination must coordinate their updates.

## Properties

`FirstPersonControls.enabled = false` blocks all new gamepad movement and look while the wrapper continues polling. Pausing only the wrapper leaves the native keyboard/mouse behavior independent. See [Native input permissions](./gamepad-controls.md#native-input-permissions).

Inherits all properties from [`GamepadControls`](./gamepad-controls.md#properties).

## Events

Inherits all events from [`GamepadControls`](./gamepad-controls.md#events).

## Types

| Type | Description |
| --- | --- |
| `GamepadFirstPersonControlsOptions` | Type of the `options` parameter accepted by the `GamepadFirstPersonControls` constructor. |

## Usage

```ts
import { Timer } from "three";
import { FirstPersonControls } from "three/addons/controls/FirstPersonControls.js";
import { GamepadFirstPersonControls } from "three-gamepad-controls";

const firstPersonControls = new FirstPersonControls(
  camera,
  renderer.domElement,
);
firstPersonControls.movementSpeed = 5;
firstPersonControls.lookSpeed = 0.005;
const gamepadFirstPersonControls = new GamepadFirstPersonControls(
  firstPersonControls,
);

gamepadFirstPersonControls.addEventListener("connected", (event) => {
  console.log("Gamepad connected:", event.gamepad.id);
});

const timer = new Timer();

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  const delta = timer.getDelta();
  // Apply gamepad movement and synchronize the native look state first.
  gamepadFirstPersonControls.update(delta);
  // Then apply native input, coordinated auto-forward, and native inertia.
  firstPersonControls.update(delta);
  renderer.render(scene, camera);
});

// Clean up when the controls are no longer needed.
renderer.setAnimationLoop(null);
gamepadFirstPersonControls.dispose();
firstPersonControls.dispose();
timer.dispose();
```
