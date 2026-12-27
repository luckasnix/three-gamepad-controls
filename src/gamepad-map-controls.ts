import type { MapControls } from "three/addons/controls/MapControls.js";

import { GAMEPAD_AXIS } from "./core.ts";
import {
  GamepadOrbitControls,
  type GamepadOrbitControlsOptions,
} from "./gamepad-orbit-controls.ts";
import {
  DEFAULT_GAMEPAD_STICK_PIPELINE,
  type GamepadStickBinding,
  resolveGamepadStickBinding,
} from "./gamepad-stick-processing.ts";

const DEFAULT_PAN_STICK: GamepadStickBinding = {
  xAxis: GAMEPAD_AXIS.LeftX,
  yAxis: GAMEPAD_AXIS.LeftY,
  pipeline: DEFAULT_GAMEPAD_STICK_PIPELINE,
};

const DEFAULT_ROTATE_STICK: GamepadStickBinding = {
  xAxis: GAMEPAD_AXIS.RightX,
  yAxis: GAMEPAD_AXIS.RightY,
  pipeline: DEFAULT_GAMEPAD_STICK_PIPELINE,
};

/**
 * Adds gamepad support to Three.js `MapControls`.
 *
 * Pan is the primary action (left stick by default), matching `MapControls`'
 * mouse conventions. All options from {@link GamepadOrbitControlsOptions} are available.
 *
 * Call `update()` inside the render loop **before** `MapControls.update()`.
 * Gamepad interaction events, pause semantics, combined native/wrapper speeds,
 * and automatic-rotation suspension are inherited from {@link GamepadOrbitControls}.
 */
export class GamepadMapControls extends GamepadOrbitControls {
  /**
   * @param controls - A Three.js `MapControls` instance.
   * @param options - Optional overrides for the default behavior.
   *                  Any property not provided falls back to its default value.
   */
  constructor(
    controls: MapControls,
    options?: Partial<GamepadOrbitControlsOptions>,
  ) {
    super(controls, {
      ...options,
      panStick: resolveGamepadStickBinding(
        DEFAULT_PAN_STICK,
        options?.panStick,
      ),
      rotateStick: resolveGamepadStickBinding(
        DEFAULT_ROTATE_STICK,
        options?.rotateStick,
      ),
    });
  }
}
