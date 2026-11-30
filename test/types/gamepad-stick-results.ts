import { expectTypeOf } from "vitest";

import type {
  GamepadInput,
  GamepadStick,
  GamepadStickPipeline,
  GamepadStickProcessor,
  GamepadStickSmoother,
  GamepadStickTransform,
  limitGamepadStickMagnitude,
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
