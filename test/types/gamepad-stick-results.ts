import { expectTypeOf } from "vitest";

import {
  DEFAULT_GAMEPAD_STICK_PIPELINE,
  GamepadInput,
  type GamepadStick,
  type GamepadStickBindingOptions,
  type GamepadStickPipeline,
  type GamepadStickProcessor,
  type GamepadStickSmoother,
  type GamepadStickTransform,
  type limitGamepadStickMagnitude,
} from "../../src/index.ts";

declare const pipeline: GamepadStickPipeline;
declare const sample: GamepadStick;

// @ts-expect-error A pipeline may return the caller's original sample.
pipeline.process(sample).x = 1;

expectTypeOf<GamepadStickProcessor["process"]>().returns.toEqualTypeOf<
  Readonly<GamepadStick>
>();
expectTypeOf<GamepadStickTransform>().returns.toEqualTypeOf<
  Readonly<GamepadStick>
>();
expectTypeOf<typeof limitGamepadStickMagnitude>().returns.toEqualTypeOf<
  Readonly<GamepadStick>
>();
expectTypeOf<GamepadInput["stick"]>().returns.toEqualTypeOf<
  Readonly<GamepadStick>
>();
expectTypeOf<
  GamepadStickSmoother["update"]
>().returns.toEqualTypeOf<GamepadStick>();

const swapAxes = {
  process: ({ x, y }) => ({ x: y, y: x }),
} satisfies GamepadStickProcessor;
const input = new GamepadInput({ stickPipeline: swapAxes });
const binding = { pipeline: swapAxes } satisfies GamepadStickBindingOptions;
input.stick(0, 1, binding.pipeline);
expectTypeOf(
  DEFAULT_GAMEPAD_STICK_PIPELINE.invert("y"),
).toEqualTypeOf<GamepadStickPipeline>();
