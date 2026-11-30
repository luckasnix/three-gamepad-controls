# GamepadInput

Gamepad input state reader for gameplay, menus, and custom interactions.

To let players choose which device drives gameplay, see [Choosing between keyboard/mouse and gamepad](./input-modes.md#gameplay-with-gamepadinput).

`GamepadInput` uses the same [Web Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API) lifecycle as the [Three.js](https://threejs.org) control wrappers, but it does not wrap a Three.js control. Use it when you want direct button, axis, or stick state in your own application code.

`GamepadInput` owns its internal gamepad manager. Applications create and update only `GamepadInput`; `GamepadManager` is not part of the public API.

The input module uses native `EventTarget` and has no Three.js dependency. The package entry point and control wrappers depend on Three.js.

## Constructor

`new GamepadInput(options?)`

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `axisDeadzone` | `number` | `0.1` | Default dead zone threshold for scalar `axis()` reads. |
| `stickPipeline` | `GamepadStickProcessor` | `DEFAULT_GAMEPAD_STICK_PIPELINE` | Default processor for `stick()` reads. Accepts a pipeline or an object with a `process(value)` method. |
| `gamepadIndex` | `number` | `undefined` | Browser-assigned gamepad slot to select. When omitted, adopts the lowest connected index and keeps that slot until its loss is observed, even if a lower index connects later. |

Configure stick processing defaults once when creating the input:

```ts
import { GamepadInput, gamepadStickPipeline } from "three-gamepad-controls";

const lookPipeline = gamepadStickPipeline({ mode: "radial" })
  .deadzone(0.15, { rescale: true })
  .responseCurve("cubic");

const gamepadInput = new GamepadInput({
  axisDeadzone: 0.05,
  stickPipeline: lookPipeline,
});
```

`gamepadIndex` must be an integer from [`MIN_GAMEPAD_INDEX`](./core.md#min_gamepad_index) through [`MAX_GAMEPAD_INDEX`](./core.md#max_gamepad_index); any other value throws a `RangeError`. An explicit index never falls back to another gamepad. See [Multiple Gamepads](./multiple-gamepads.md) for slot reuse, lifecycle, and multi-player examples.

`axisDeadzone` affects only `axis()` reads. To swap the two raw axes on every `stick()` read, pass a processor directly.

```ts
import { GamepadInput, type GamepadStickProcessor } from "three-gamepad-controls";

const swapAxes = {
  process: ({ x, y }) => ({ x: y, y: x }),
} satisfies GamepadStickProcessor;

const input = new GamepadInput({ stickPipeline: swapAxes });
```

This processor receives the raw axes, including small values near the center. To keep the library's default deadzone before swapping, use `DEFAULT_GAMEPAD_STICK_PIPELINE.pipe(swapAxes)`. See [Stick Processing](./gamepad-stick-processing.md).

## Properties

| Property | Type | Description |
| --- | --- | --- |
| `enabled` | `boolean` | When `false`, polling through `update()` is paused; stored state and browser listeners remain active. |
| `gamepad` | `Gamepad \| null` | The active gamepad snapshot, or `null`. |
| `connected` | `boolean` | Whether a gamepad is currently active. |
| `mapping` | `GamepadMappingType \| null` | Mapping reported by the active gamepad. |
| `rawGamepad` | `Gamepad \| null` | Alias for the active raw gamepad snapshot. |
| `vibrationSupported` | `boolean` | Whether the active gamepad exposes the current vibration API. |

## Methods

### `update()`

Polls the gamepad and refreshes current and previous button state. Call this once per frame before reading buttons, axes, or sticks.

While disabled, `update()` does not poll or refresh state. Browser connection and disconnection events still run; a connection event may poll and adopt a gamepad. A loss visible only through polling is observed after resuming. On resume, buttons are compared with the last observed state: a newly held press or release creates its corresponding transition, but a complete click between observations is not reconstructed. Adoption always seeds held buttons without a synthetic press. See [Pause, resume, and disposal](./multiple-gamepads.md#pause-resume-and-disposal).

### `dispose()`

Removes this input's window-level gamepad listeners, clears stored state, and sets `enabled` to `false`. It does not emit `disconnected` or affect other inputs. Repeated disposal is safe; reuse after disposal is unsupported, so create a new instance when needed.

### `isPressed(button)`

Returns whether a button is currently pressed.

### `wasPressed(button)`

Returns whether the latest observed button state changed from released to pressed.

Paused updates retain the last result until the next observation or cleanup. This is a snapshot comparison, not a queued click event.

### `wasReleased(button)`

Returns whether the latest observed button state changed from pressed to released. Disconnecting a gamepad clears state without producing artificial release transitions.

Paused updates retain the last result until the next observation or cleanup.

### `buttonValue(button)`

Returns the current analog value for a button. Digital pressed buttons fall back to `1`, and unavailable buttons return `0`.

For actions that need configurable press and release thresholds, see [Trigger actions with hysteresis](#trigger-actions-with-hysteresis).

### `axis(axis, options?)`

Returns an axis value after scalar dead zone processing. Pass `options.deadzone` to replace `axisDeadzone` for one read. Stick pipelines never affect `axis()`.

### `stick(xAxis, yAxis, pipeline?)`

Reads the two raw axes as `{ x, y }` and calls the selected processor's `process()` method once. Pass a processor as the third argument to replace the instance's `stickPipeline` for one read. The next call that omits the argument uses the instance default again.

To invert vertical look with the library's default axial deadzone of `0.1`, use `DEFAULT_GAMEPAD_STICK_PIPELINE.invert("y")`. If you configured a custom `lookPipeline` as in the constructor example, derive the inversion from that pipeline to keep its calibration.

```ts
const invertedLook = lookPipeline.invert("y");
const look = gamepadInput.stick(
  GAMEPAD_AXIS.RightX,
  GAMEPAD_AXIS.RightY,
  invertedLook,
);
```

`stick()` returns the processor's result directly, which can be a shared object. Its TypeScript type, `Readonly<GamepadStick>`, allows reading `look.x` and `look.y`. If your code writes to either component, make a copy with `const editable = { ...look }` and write to that copy.

For calibration, pass an empty `gamepadStickPipeline()` to see what the stick reports at rest. To set your own deadzone, start from the same empty pipeline and append `.deadzone(...)`.

```ts
const rawLook = gamepadInput.stick(
  GAMEPAD_AXIS.RightX,
  GAMEPAD_AXIS.RightY,
  gamepadStickPipeline(),
);
```

Pipeline order is exactly the fluent call order. The library does not reorder stages, catch processor exceptions, or normalize custom processor results.

### `playVibrationEffect(type, parameters?)`

Plays an effect through the active gamepad's primary vibration actuator. It returns a `Promise<GamepadHapticsResult | null>` and resolves to `null` when vibration is unavailable or temporarily cannot be played.

### `resetVibration()`

Stops the active vibration effect. It returns a `Promise<GamepadHapticsResult | null>` and resolves to `null` when no supported actuator is available.

See [Haptic Feedback](./haptic-feedback.md) for effect parameters, graceful degradation behavior, and examples.

## Events

| Event | Detail | Description |
| --- | --- | --- |
| `connected` | `{ gamepad: Gamepad }` | Fired when a gamepad is adopted as active. |
| `disconnected` | `{ gamepad: Gamepad }` | Fired on a browser disconnection event for the active slot or when polling observes that slot missing or disconnected. The payload is the previously active snapshot. |

`GamepadInput` extends the native [`EventTarget`](https://developer.mozilla.org/en-US/docs/Web/API/EventTarget). Both notifications are non-bubbling, non-cancelable `CustomEvent` objects. `GamepadInputEventMap` maps event names to their typed `CustomEvent` objects, and the gamepad snapshot is available at `event.detail.gamepad`. Listeners run synchronously after input state has been updated; `event.target` and `event.currentTarget` identify the input during the callback.

```ts
const subscriptions = new AbortController();

gamepadInput.addEventListener(
  "connected",
  (event) => {
    console.log("Gamepad ready:", event.detail.gamepad.id);
  },
  { signal: subscriptions.signal },
);

gamepadInput.addEventListener(
  "disconnected",
  (event) => {
    console.log("Gamepad lost:", event.detail.gamepad.id);
  },
  { once: true },
);

// Remove listeners associated with this signal.
subscriptions.abort();
```

Listeners support native options (`capture`, `once`, `passive`, and `signal`), callback functions, and objects with `handleEvent`. Remove a listener with the same callback or object and matching `capture` option. `dispose()` removes the input's browser gamepad listeners; consumers manage their own subscriptions with `removeEventListener` or an abort signal.

Registering the same event type, listener, and capture flag more than once does not duplicate the subscription. A regular callback's `this` is the input; a listener object's `this` is the listener object. Passing `null` or removing an unregistered listener is a no-op. Both listener methods also accept arbitrary event names using the standard `EventTarget` types.

`dispatchEvent()` accepts an `Event` instance and returns `false` when a cancelable event is canceled, otherwise `true`. Exceptions thrown by listeners are reported by the browser without propagating to the caller; other listeners continue to run.

Removing a listener during dispatch prevents its pending invocation, while newly added listeners wait for a later dispatch. `stopImmediatePropagation()` prevents subsequent listeners from running. After dispatch, `event.target` identifies the input and `event.currentTarget` is `null`.

[`GamepadControls`](./gamepad-controls.md#events) emits Three.js event objects, with the gamepad snapshot at `event.gamepad`.

Continuous snapshots in the same connected slot do not emit another `connected` or `disconnected`, even when their object reference, `id`, or `timestamp` changes. This does not guarantee detection of a physical replacement without an observed loss. After loss, adoption waits until a subsequent update; a single polling update never reports both transitions. See [Observed connection lifecycle](./multiple-gamepads.md#observed-connection-lifecycle).

## Usage

### Character movement

Use `GamepadInput` directly when input drives gameplay rather than a Three.js controls wrapper. The following example lets the player choose between the left stick and the D-pad to move across the XZ plane, supports a held sprint button, and starts a jump on a button transition:

```ts
import { Timer, Vector3 } from "three";
import {
  GAMEPAD_AXIS,
  GAMEPAD_BUTTON,
  GamepadInput,
  gamepadStickPipeline,
  limitGamepadStickMagnitude,
} from "three-gamepad-controls";

// Update this from the player's movement settings.
let movementSource: "stick" | "dpad" = "stick";
const dpadButtons = {
  up: GAMEPAD_BUTTON.DPadUp,
  down: GAMEPAD_BUTTON.DPadDown,
  left: GAMEPAD_BUTTON.DPadLeft,
  right: GAMEPAD_BUTTON.DPadRight,
};

const movementPipeline = gamepadStickPipeline()
  .deadzone(0.15)
  .transform(limitGamepadStickMagnitude);
const gamepadInput = new GamepadInput({
  stickPipeline: movementPipeline,
});
const timer = new Timer();
const movement = new Vector3();

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  const delta = timer.getDelta();

  // Poll before reading buttons or axes.
  gamepadInput.update();

  const direction =
    movementSource === "stick"
      ? gamepadInput.stick(GAMEPAD_AXIS.LeftX, GAMEPAD_AXIS.LeftY)
      : limitGamepadStickMagnitude({
          x:
            gamepadInput.buttonValue(dpadButtons.right) -
            gamepadInput.buttonValue(dpadButtons.left),
          y:
            gamepadInput.buttonValue(dpadButtons.down) -
            gamepadInput.buttonValue(dpadButtons.up),
        });

  // Up is negative Y for both sources and maps to forward (-Z).
  movement.set(direction.x, 0, direction.y);

  const speed = gamepadInput.isPressed(GAMEPAD_BUTTON.RightShoulder) ? 8 : 4;

  player.position.addScaledVector(movement, speed * delta);

  if (gamepadInput.wasPressed(GAMEPAD_BUTTON.South)) {
    startJump();
  }

  renderer.render(scene, camera);
});

// Clean up when the input is no longer needed.
renderer.setAnimationLoop(null);
gamepadInput.dispose();
timer.dispose();
```

Set `movementSource` to `"stick"` or `"dpad"` from the player's settings. Each frame polls once, reads only the selected movement source, and applies speed and elapsed seconds once through the shared displacement calculation. The stick keeps its movement pipeline; the D-pad composes button values directly, without applying the stick's dead zone.

The four `GAMEPAD_BUTTON.DPad*` indices follow the Web Gamepad API's `standard` mapping. For another button layout, replace the values in `dpadButtons` with that device's indices. `buttonValue()` preserves analog pressure and returns `1` for a digital pressed button whose value is zero. Missing buttons or a disconnected input return zero.

Both sources cap diagonal magnitude at one while preserving partial intensity. D-pad up produces `(0, -1)`, up and right produce approximately `(0.7071, -0.7071)`, and a right-button pressure of `0.4` produces `(0.4, 0)`. Equal left and right pressures cancel; holding up at the same time still produces `(0, -1)`. Negative Y maps to forward movement along -Z.

Use `stick()` or `buttonValue()` for continuous movement, `isPressed()` for held actions such as sprinting, and `wasPressed()` for one-shot transitions such as starting a jump or moving one menu item per D-pad press. Vertical movement, collision handling, and jump physics remain application responsibilities; `startJump()` represents that integration point.

For first-person movement with climb and descent, the First Person wrapper limits the combined 3D vector after adding vertical input from the triggers. See [First Person movement](./gamepad-first-person-controls.md#movement-and-native-input).

### Trigger actions with hysteresis

`GamepadButtonHysteresis` turns the pressure from `buttonValue()` into an action with its own press and release points. Both points are absolute pressures and must be finite numbers satisfying `0 <= releasePoint < pressPoint <= 1`. With a press point of `0.6` and release point of `0.4`, an action activates at 60% pressure or higher and releases at 40% or lower. Between the two points, it keeps its previous state. `GamepadInput.isPressed()` continues to follow the browser's digital button state.

Create one detector per action and player. This example uses the standard left trigger on the player's assigned gamepad slot.

```ts
import {
  GAMEPAD_BUTTON,
  GamepadButtonHysteresis,
  GamepadInput,
} from "three-gamepad-controls";

const input = new GamepadInput({ gamepadIndex: 0 });
const aim = new GamepadButtonHysteresis({
  pressPoint: 0.6,
  releasePoint: 0.4,
});

const resetAim = () => {
  aim.reset();
  setAiming(false);
};
input.addEventListener("disconnected", resetAim);

// Call from the application's frame loop.
const updateAim = () => {
  input.update();
  if (!input.enabled || !input.connected) {
    return;
  }

  aim.update(input.buttonValue(GAMEPAD_BUTTON.LeftTrigger));
  setAiming(aim.isPressed);
  if (aim.wasPressed) {
    playAimFeedback();
  }
};

// Stop calling updateAim and run this when the input owner shuts down.
const disposeAimInput = () => {
  input.removeEventListener("disconnected", resetAim);
  input.dispose();
  resetAim();
};
```

`setAiming()` and `playAimFeedback()` are application callbacks for the held state and the press transition. The detector also exposes `wasReleased` for the release transition. Reading any of the three properties leaves them available to other consumers of that frame. Each valid `update(value)` records a new observation and replaces the previous transition, even when the value repeats. Invalid configuration or pressure outside `[0, 1]`, including non-finite values, throws `RangeError` before changing the detector state.

The first sample sets the held state without a press or release transition. Skipping updates while paused preserves the latest observation. `reset()` clears all three properties and restores first-sample behavior. Resetting on an observed disconnection lets a held trigger initialize silently on a replacement gamepad, even if it reuses the same slot. See [Observed connection lifecycle](./multiple-gamepads.md#observed-connection-lifecycle).
