# Gamepad Stick Processing

The library processes two-dimensional stick input with an ordered, stateless pipeline. A pipeline keeps transformations such as deadzones, response curves, and inversion independent from `GamepadInput` and lets each input action use its own processing policy.

```text
raw { x, y }
  -> stage 1
  -> stage 2
  -> ...
  -> processed { x, y }
```

Stages run exactly in the configured order. The pipeline does not reorder them, catch exceptions, clamp values, or normalize custom results.

## Creating a pipeline

To invert vertical look and keep the default protection against stick drift, append `invert("y")` to the library's default pipeline. The Pointer Lock look binding uses the right stick by default.

```ts
import {
  DEFAULT_GAMEPAD_STICK_PIPELINE,
  GamepadPointerLockControls,
} from "three-gamepad-controls";

const invertedLook = DEFAULT_GAMEPAD_STICK_PIPELINE.invert("y");
const controls = new GamepadPointerLockControls(pointerLockControls, {
  lookStick: { pipeline: invertedLook },
});
```

The default pipeline is equivalent to `gamepadStickPipeline().deadzone()`. It applies an axial deadzone of `0.1` without rescaling. With `invertedLook`, a vertical reading of `0.04` becomes zero and a reading of `0.5` becomes `-0.5`.

To measure raw input for calibration or set your own deadzone, start with the empty pipeline returned by `gamepadStickPipeline()`. Each fluent method returns a new frozen pipeline, so you can reuse the raw and calibrated versions independently.

```ts
import { gamepadStickPipeline } from "three-gamepad-controls";

const raw = gamepadStickPipeline({ mode: "radial" });
const normalizedStick = raw.deadzone(0.12, { rescale: true });
const movementPipeline = normalizedStick.responseCurve("quadratic");
const lookPipeline = normalizedStick.responseCurve("cubic");
const invertedCalibratedLook = lookPipeline.invert("y");
```

A pipeline implements `GamepadStickProcessor`. Call `process()` directly to compare the raw and calibrated readings for the same sample.

```ts
const sample = { x: 0, y: 0.04 };
const measured = raw.process(sample); // { x: 0, y: 0.04 }
const look = invertedCalibratedLook.process(sample); // { x: 0, y: 0 }
```

`process()` returns `Readonly<GamepadStick>`. In the example above, `measured` and `sample` are the same object. A custom transform can also return its own frozen object. TypeScript lets you read either component directly and rejects assignments to it. If you need to edit a component, copy the result first:

```ts
const editable = { ...measured };
editable.y = 0; // sample.y is still 0.04.
```

## Processing modes

`GamepadStickProcessingMode` is the shared `"axial" | "radial"` geometry used by processing stages that operate on either stick components or vector magnitude:

- `"axial"` transforms X and Y independently and can change vector direction.
- `"radial"` transforms magnitude once and preserves vector direction.

The `mode` passed to `gamepadStickPipeline()` becomes the default for every compatible stage. It defaults to `"axial"`. A stage-specific `mode` has higher precedence:

```ts
const mixedPipeline = gamepadStickPipeline({ mode: "radial" })
  .deadzone(0.12)
  .responseCurve("quadratic", { mode: "axial" });
```

The deadzone above is radial, while the response curve is axial. Inversion and custom processors do not use the pipeline mode.

The mode only determines how a compatible stage interprets the stick value. It does not create a dead zone or discard input by itself.

![Comparison of axial mode, which processes X and Y independently, and radial mode, which processes magnitude while preserving direction.](../assets/stick-processing-modes.webp "Axial and radial gamepad-stick processing modes")

## Fluent methods

### `deadzone(threshold?, options?)`

| Parameter | Type | Default | Description |
| --- | --- | --- | --- |
| `threshold` | `number` | `0.1` | Finite neutral-region threshold. Calling `deadzone()` with `NaN`, `Infinity`, or `-Infinity` throws a `RangeError`. |
| `options.mode` | `"axial" \| "radial"` | Pipeline mode | Processes components independently or processes vector magnitude. |
| `options.rescale` | `boolean` | `false` | Remaps the remaining component range or magnitude to start at zero. |
| `options.maxInput` | `number` | `1` when rescaling | Input magnitude that produces full output. Supplying a value requires `rescale: true`. |

Axial mode applies the threshold independently to X and Y. Radial mode compares `Math.hypot(x, y)` with the threshold and, when rescaling, preserves direction while remapping magnitude.

With rescaling enabled, magnitudes up to and including `threshold` produce zero. Between `threshold` and `maxInput`, the output magnitude is `(m - threshold) / (maxInput - threshold)`. At or above `maxInput`, the output magnitude is one. Supplying `maxInput` requires finite bounds satisfying `0 ≤ threshold < maxInput ≤ 1`. Invalid calibration throws a `RangeError` when calling `deadzone()`.

Omitting `maxInput` or passing `undefined` uses the original behavior. A rescaled threshold of `1` closes the entire range. With rescaling disabled, a magnitude exactly at the threshold passes through.

The diagram uses non-negative magnitude, so the same response applies to an axial component or to radial vector magnitude, depending on the configured mode.

![Deadzone response graphs comparing unchanged and rescaled output outside the threshold.](../assets/stick-deadzone.webp "Gamepad stick deadzone response with and without rescaling")

#### Calibrating a look stick in the browser

Read the connected stick through an empty pipeline. First release it and observe its radial magnitude at rest to choose a threshold above the drift. Then move it to the physical stop several times in each of the four cardinal directions and along each diagonal. Record the magnitudes separately. A single radial `maxInput` works best when the measured travel is similar in every direction. If the readings differ, a lower maximum makes the longer directions reach full output earlier.

```ts
import {
  GAMEPAD_AXIS,
  GamepadInput,
  gamepadStickPipeline,
} from "three-gamepad-controls";

const input = new GamepadInput();
const raw = gamepadStickPipeline({ mode: "radial" });
const calibrated = raw.deadzone(0.1, { rescale: true, maxInput: 0.9 });
const { RightX, RightY } = GAMEPAD_AXIS;

// Call once per frame while measuring the look stick.
const sampleLookStick = () => {
  input.update();
  if (input.connected) {
    const measured = input.stick(RightX, RightY, raw);
    const look = input.stick(RightX, RightY, calibrated);
    console.log(Math.hypot(measured.x, measured.y), Math.hypot(look.x, look.y));
  }
};
```

With these bounds, a raw magnitude of `0.50` produces `0.50`, and a physical stop at `0.90` produces `1`. To give the look action finer control near the center, use `calibrated.responseCurve("quadratic")` for its pipeline. The same midpoint then produces `0.25`.

### `responseCurve(curve, options?)`

| Parameter | Type | Default | Description |
| --- | --- | --- | --- |
| `curve` | `"linear" \| "quadratic" \| "cubic"` | Required | Transforms normalized component or magnitude values. |
| `options.mode` | `"axial" \| "radial"` | Pipeline mode | Processes components independently or processes vector magnitude. |

The built-in response curves map magnitudes in the normalized `[0, 1]` range:

| Response curve | Formula | Output at `0.5` |
| --- | --- | --- |
| `"linear"` | `m` | `0.5` |
| `"quadratic"` | `m²` | `0.25` |
| `"cubic"` | `m³` | `0.125` |

Axial mode preserves each component's sign while applying the response curve to its magnitude independently. Radial mode applies the response curve to `Math.hypot(x, y)` and scales both components by the same amount, preserving direction. Component or vector magnitudes above `1` remain unchanged.

![Response graphs for linear, quadratic, and cubic response curves showing their output at an input magnitude of 0.5.](../assets/stick-response-curves.webp "Built-in gamepad stick response curves")

### `invert(axis)`

`GamepadStickInversionAxis` is the `"x" | "y" | "both"` selection accepted by `invert()`. The selected components are negated. Inversion preserves canonical zero and does not produce `-0` for neutral components.

![Three coordinate diagrams showing how inverting X, Y, or both components reflects a gamepad stick vector.](../assets/stick-inversion.webp "Gamepad stick axis inversion")

```ts
import { DEFAULT_GAMEPAD_STICK_PIPELINE } from "three-gamepad-controls";

const invertedLook = DEFAULT_GAMEPAD_STICK_PIPELINE.invert("y");
```

If your game already has a calibrated look pipeline, use `lookPipeline.invert("y")` to keep its deadzone and response curve.

### `transform(operation)`

`GamepadStickTransform` is the callback type accepted by `transform()`. Use it for a one-off pure transformation. The callback receives the current readonly stick value and must return a complete `{ x, y }` result:

```ts
const swappedAxes = gamepadStickPipeline().transform(({ x, y }) => ({
  x: y,
  y: x,
}));
```

The callback result is passed directly to the next stage. Out-of-range values and thrown errors remain the caller's responsibility.

### `pipe(processor)`

Use `transform(fn)` to append a function. Use `pipe(processor)` to append an object with a `process(value)` method, including another pipeline.

```ts
const normalizedStick = gamepadStickPipeline({ mode: "radial" })
  .deadzone(0.12, { rescale: true })
  .responseCurve("cubic");

const lookPipeline = gamepadStickPipeline()
  .pipe(normalizedStick)
  .transform(({ x, y }) => ({ x: y, y: x }))
  .invert("y");
```

`GamepadStickProcessor` is the low-level extension contract:

```ts
type GamepadStickProcessor = {
  process(value: Readonly<GamepadStick>): Readonly<GamepadStick>;
};
```

The same contract applies when you pass a processor directly to a reader or an action binding. Implement `process(value)` as a pure function of its input. Return a complete stick and keep the input intact. Effects that track previous frames belong to the action that owns them.

## Limiting movement magnitude

`limitGamepadStickMagnitude(value, max = 1)` caps the length of a 2D vector while preserving its direction. Values at or below the limit retain their analog intensity, and the function can return the input object itself. Its return type is `Readonly<GamepadStick>`. With the default limit, a full diagonal has length `1` and a half-deflected cardinal direction has length `0.5`.

```ts
import {
  GamepadPointerLockControls,
  gamepadStickPipeline,
  limitGamepadStickMagnitude,
} from "three-gamepad-controls";

const limited = limitGamepadStickMagnitude({ x: 0.3, y: -0.4 }, 0.25);
// limited is approximately { x: 0.15, y: -0.20 }.

const movement = gamepadStickPipeline()
  .deadzone(0.15)
  .transform(limitGamepadStickMagnitude);

const controls = new GamepadPointerLockControls(pointerLockControls, {
  moveStick: { pipeline: movement },
});
```

The function accepts a readonly stick and a finite maximum greater than or equal to zero. A zero maximum returns `{ x: 0, y: 0 }`. A negative or non-finite maximum, or a non-finite component, throws `RangeError`. Place the limiter after any gain that should count toward the cap.

## Using a pipeline with GamepadInput

Set an instance default with `stickPipeline`. It accepts any `GamepadStickProcessor`, including the look pipeline built above.

```ts
const input = new GamepadInput({
  stickPipeline: lookPipeline,
});

const look = input.stick(GAMEPAD_AXIS.RightX, GAMEPAD_AXIS.RightY);
```

Pass a third argument to replace the instance default for one read:

```ts
const movement = input.stick(
  GAMEPAD_AXIS.LeftX,
  GAMEPAD_AXIS.LeftY,
  movementPipeline,
);
```

The processor selected for a read receives the raw axes. To combine processing steps, compose them first with `transform()` or `pipe()`. Scalar `axis()` reads use `axisDeadzone`.

## Action bindings

`GamepadStickBindingOptions` groups the axes and pipeline for a two-dimensional input action. Its `xAxis`, `yAxis`, and `pipeline` fields are optional so callers can override only the parts they need. `GamepadStickBinding` represents the corresponding fully resolved configuration.

```ts
import {
  DEFAULT_GAMEPAD_STICK_PIPELINE,
  GAMEPAD_AXIS,
  type GamepadStickBinding,
  type GamepadStickBindingOptions,
  resolveGamepadStickBinding,
} from "three-gamepad-controls";

const DEFAULT_LOOK_STICK: GamepadStickBinding = {
  xAxis: GAMEPAD_AXIS.RightX,
  yAxis: GAMEPAD_AXIS.RightY,
  pipeline: DEFAULT_GAMEPAD_STICK_PIPELINE,
};

type GameInputOptions = {
  lookStick?: GamepadStickBindingOptions;
};

const options: GameInputOptions = {
  lookStick: {
    pipeline: lookPipeline,
  },
};

const lookStick = resolveGamepadStickBinding(
  DEFAULT_LOOK_STICK,
  options.lookStick,
);

const look = input.stick(lookStick.xAxis, lookStick.yAxis, lookStick.pipeline);
```

`resolveGamepadStickBinding(defaults, options?)` resolves each field independently. An omitted or `undefined` field inherits the action's default. A supplied processor replaces the entire default pipeline for that action.

In TypeScript, the resolved `lookStick.pipeline` has type `GamepadStickProcessor`, which exposes `process()`. If your code called `lookStick.pipeline.invert("y")`, keep the pipeline returned by the factory and call `lookPipeline.invert("y")` on it. When you only have the resolved binding, start a new pipeline with its processor:

```ts
const invertedLook = gamepadStickPipeline().pipe(lookStick.pipeline).invert("y");
```

## Stateful processing

Keep effects that depend on previous frames, such as smoothing and acceleration, in the action that owns their timing and reset behavior. The same stateless stick pipeline can then serve multiple actions and players.

### Smoothing a stick over time

`GamepadStickSmoother` reduces fluctuations in a processed stick reading. Its required `halfLifeSeconds` option sets how long the output takes to cover half the remaining distance to a steady target. From rest, holding the stick fully right with a half-life of `0.05` produces X values of `0.5` after 50 ms and `0.75` after 100 ms. A longer half-life gives a slower response. The same elapsed time gives the same response at 30, 60, or 120 frames per second while the target is constant.

Create one smoother per player and action. Advance it once per frame, after reading the stick and before applying look sensitivity.

```ts
import {
  GAMEPAD_AXIS,
  GamepadInput,
  GamepadStickSmoother,
  gamepadStickPipeline,
} from "three-gamepad-controls";

const lookPipeline = gamepadStickPipeline({ mode: "radial" }).deadzone(0.12);
const input = new GamepadInput({ gamepadIndex: 0 });
const look = new GamepadStickSmoother({ halfLifeSeconds: 0.05 });
const resetLook = () => look.reset();
input.addEventListener("disconnected", resetLook);

const updateLook = (deltaSeconds: number, radiansPerSecond: number) => {
  input.update();
  if (!input.enabled || !input.connected) {
    return;
  }

  const target = input.stick(
    GAMEPAD_AXIS.RightX,
    GAMEPAD_AXIS.RightY,
    lookPipeline,
  );
  const direction = look.update(target, deltaSeconds);
  const angle = radiansPerSecond * deltaSeconds;
  rotateCamera(-direction.x * angle, -direction.y * angle);
  drawStickIndicator(direction);
};

const disposeLook = () => {
  input.removeEventListener("disconnected", resetLook);
  input.dispose();
  look.reset();
};
```

`rotateCamera` and `drawStickIndicator` are application callbacks that consume the same frame's result. Each positive-time call to `update(target, deltaSeconds)` advances the filter. The returned `{ x, y }` is an independent snapshot that consumers can retain or modify.

When the processed target is exactly zero on both axes, the next positive-time update returns `(0, 0)` immediately. If one axis stays active, both components continue to approach their targets. An update with zero elapsed time holds the current output, even at neutral. Stick components may take any finite value, including values outside `[-1, 1]` from a custom transform. An invalid half-life (non-finite or at most zero), a non-finite component, or a negative or non-finite interval throws `RangeError` before changing the filter's state.

During a pause, skip filter updates and resume with the elapsed time of the current frame. Keep the disconnection listener active so a replacement gamepad starts from rest even when it reuses the same slot. When the player leaves, stop calling `updateLook`, call `disposeLook`, and release the player's references. [Observed connection lifecycle](./multiple-gamepads.md#observed-connection-lifecycle)
