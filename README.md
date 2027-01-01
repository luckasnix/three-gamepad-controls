# Three.js Gamepad Controls

![Three.js Gamepad Controls logo featuring a white gamepad with black geometric outlines above the wordmark.](assets/logo.svg "Three.js Gamepad Controls logo")

Gamepad support for [Three.js](https://threejs.org) controls, built on top of [Web Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API).

> [!WARNING]
> This library has not reached version 1.0.0 and should not yet be considered stable. Until 1.0.0, minor releases may include breaking changes.

## 🏗️ Architecture

![GamepadInput provides button, axis, and stick readings to applications and Three.js wrappers. Individual actions can apply button hysteresis or stick smoothing.](./assets/architecture-diagram.webp "Three.js Gamepad Controls architecture")

Use [`GamepadInput`](./docs/gamepad-input.md) directly for gameplay and menus, or use a ready-made or custom [`GamepadControls`](./docs/gamepad-controls.md) wrapper for Three.js. Each wrapper owns a `GamepadInput` instance that selects and polls a gamepad through its internal `GamepadManager`. Both APIs expose connection events and [haptic feedback](./docs/haptic-feedback.md).

`stick()` passes two raw axes to a stateless `GamepadStickProcessor`. You can supply a custom processor or compose an ordered `GamepadStickPipeline`. Each [stick action](./docs/gamepad-controls.md#stick-action-bindings) in a wrapper can use its own axes and processor.

For actions that track input across frames, use [`GamepadStickSmoother`](./docs/gamepad-stick-processing.md#stateful-processing) to smooth the result of `stick()` or [`GamepadButtonHysteresis`](./docs/gamepad-input.md#trigger-actions-with-hysteresis) to apply separate press and release thresholds to `buttonValue()`. Keep a separate instance for each action.

## 📦 Installation

npm:

```bash
npm i three three-gamepad-controls
npm i -D @types/three # optional: for TypeScript projects
```

pnpm:

```bash
pn add three three-gamepad-controls
pn add -D @types/three # optional: for TypeScript projects
```

Yarn:

```bash
yarn add three three-gamepad-controls
yarn add -D @types/three # optional: for TypeScript projects
```

Deno:

When using `deno.json`, Deno stores dependencies in `imports` and does not separate `devDependencies`; `-D` only applies when writing to `package.json`.

```bash
# deno.json
deno add three @types/three three-gamepad-controls
```

```bash
# package.json
deno add --package-json three three-gamepad-controls
deno add --package-json -D @types/three # optional: for TypeScript projects
```

Bun:

```bash
bun add three three-gamepad-controls
bun add -d @types/three # optional: for TypeScript projects
```

## 🔗 Compatibility

| Three.js | Three.js Gamepad Controls |
| --- | --- |
| `0.184.x` | `<=0.22.x` |
| `0.185.x` | `0.23.x` |
| `0.186.x` | `0.24.x`, `0.25.x` |
| `0.187.x` | `0.26.x`, `0.27.x`, `0.28.x`, `0.29.x` |
| `0.188.x` | `0.30.x` |

## 📖 Documentation

- [Core](./docs/core.md) — The fundamental building blocks.
- [GamepadInput](./docs/gamepad-input.md) - Low-level reader for gamepad buttons, axes, sticks, and transitions.
- [Input Modes](./docs/input-modes.md) - Choose when keyboard/mouse and gamepad drive gameplay or Three.js controls.
- [Gamepad Stick Processing](./docs/gamepad-stick-processing.md) - Stateless pipelines, action bindings, and per-action stick smoothing.
- [Haptic Feedback](./docs/haptic-feedback.md) - Optional gamepad vibration effects with graceful degradation.
- [Multiple Gamepads](./docs/multiple-gamepads.md) - Assign different gamepads to controls, players, and gameplay inputs.
- [GamepadControls](./docs/gamepad-controls.md) — Abstract base class for custom gamepad controls.
- [GamepadArcballControls](./docs/gamepad-arcball-controls.md) - Gamepad support for `ArcballControls`.
- [GamepadDragControls](./docs/gamepad-drag-controls.md) - Gamepad support for `DragControls`.
- [GamepadFirstPersonControls](./docs/gamepad-first-person-controls.md) — Gamepad support for `FirstPersonControls`.
- [GamepadFlyControls](./docs/gamepad-fly-controls.md) — Gamepad support for `FlyControls`.
- [GamepadMapControls](./docs/gamepad-map-controls.md) — Gamepad support for `MapControls`.
- [GamepadOrbitControls](./docs/gamepad-orbit-controls.md) — Gamepad support for `OrbitControls`.
- [GamepadPointerLockControls](./docs/gamepad-pointer-lock-controls.md) — Gamepad support for `PointerLockControls`.
- [GamepadTrackballControls](./docs/gamepad-trackball-controls.md) — Gamepad support for `TrackballControls`.
- [GamepadTransformControls](./docs/gamepad-transform-controls.md) — Gamepad support for `TransformControls`.

## 📄 License

Licensed under the [MIT License](./LICENSE.md).
