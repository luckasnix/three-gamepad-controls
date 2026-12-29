import {
  Camera,
  Group,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Vector3,
} from "three";
import {
  TransformControls,
  type TransformControlsMode,
} from "three/addons/controls/TransformControls.js";
import { describe, expect, vi } from "vitest";

import {
  createGamepad,
  createGamepadButtons,
} from "../test/fixtures/gamepad.ts";
import {
  type GamepadPollingFixture,
  gamepadTest,
} from "../test/fixtures/gamepad-browser.ts";
import {
  type GamepadStick,
  gamepadStickPipeline,
} from "./gamepad-stick-processing.ts";
import {
  GamepadTransformControls,
  type GamepadTransformControlsOptions,
} from "./gamepad-transform-controls.ts";

type TransformAxis = NonNullable<TransformControls["axis"]>;

type RuntimeTransformControls = TransformControls & {
  minX: number;
  object: Object3D | undefined;
};

type TransformControlsFixtureOptions = {
  attach?: boolean;
  camera?: Camera;
  object?: Object3D;
};

const createTransformControls = (options?: TransformControlsFixtureOptions) => {
  const camera = options?.camera ?? new PerspectiveCamera(60, 2, 0.1, 1000);
  const object = options?.object ?? new Object3D();
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  object.updateMatrixWorld();
  const controls = new TransformControls(camera, null);
  if (options?.attach !== false) {
    controls.attach(object);
  }
  const change = vi.fn();
  const mouseDown = vi.fn();
  const mouseUp = vi.fn();
  const objectChange = vi.fn();
  controls.addEventListener("change", change);
  controls.addEventListener("mouseDown", mouseDown);
  controls.addEventListener("mouseUp", mouseUp);
  controls.addEventListener("objectChange", objectChange);
  return {
    camera,
    change,
    controls: controls as RuntimeTransformControls,
    mouseDown,
    mouseUp,
    object,
    objectChange,
    reset: vi.spyOn(controls, "reset"),
  };
};

type TransformControlsFixture = ReturnType<typeof createTransformControls>;

const DEFAULT_BUTTONS = {
  axisComposite: 13,
  axisNext: 5,
  axisPrevious: 4,
  axisX: 15,
  axisY: 12,
  axisZ: 14,
  reset: 9,
  rotate: 1,
  scale: 2,
  toggleSpace: 3,
  translate: 0,
} as const;

let controlsInstances: GamepadTransformControls[];
let polling: GamepadPollingFixture;
let timestamp: number;

const createControls = (
  transformControls: TransformControls,
  options?: Partial<GamepadTransformControlsOptions>,
): GamepadTransformControls => {
  const controls = new GamepadTransformControls(transformControls, options);
  controlsInstances.push(controls);
  return controls;
};

const updateInput = (
  controls: GamepadTransformControls,
  options?: {
    axes?: readonly number[];
    buttons?: GamepadButton[];
    deltaTime?: number;
  },
): void => {
  timestamp += 1;
  polling.gamepads[0] = createGamepad(0, {
    axes: options?.axes,
    buttons: options?.buttons,
    timestamp,
  });
  controls.update(options?.deltaTime ?? 0.1);
};

const pressButton = (
  controls: GamepadTransformControls,
  button: number,
): void => {
  updateInput(controls);
  updateInput(controls, {
    buttons: createGamepadButtons([button, true]),
  });
};

const selectMode = (
  controls: GamepadTransformControls,
  mode: TransformControlsMode,
): void => {
  const button = {
    rotate: DEFAULT_BUTTONS.rotate,
    scale: DEFAULT_BUTTONS.scale,
    translate: DEFAULT_BUTTONS.translate,
  }[mode];
  pressButton(controls, button);
};

const selectAxis = (
  controls: GamepadTransformControls,
  mode: TransformControlsMode,
  axis: TransformAxis,
): void => {
  selectMode(controls, mode);
  if (axis === "X" || axis === "Y" || axis === "Z") {
    pressButton(
      controls,
      {
        X: DEFAULT_BUTTONS.axisX,
        Y: DEFAULT_BUTTONS.axisY,
        Z: DEFAULT_BUTTONS.axisZ,
      }[axis],
    );
    return;
  }
  const compositePresses = {
    E: 1,
    XY: 1,
    XYZ: mode === "translate" ? 4 : 1,
    XYZE: 2,
    XZ: 3,
    YZ: 2,
  }[axis];
  for (let index = 0; index < compositePresses; index += 1) {
    pressButton(controls, DEFAULT_BUTTONS.axisComposite);
  }
};

const expectTransformEvents = (
  transformFixture: TransformControlsFixture,
): void => {
  expect(transformFixture.mouseDown).toHaveBeenCalledOnce();
  expect(transformFixture.change).toHaveBeenCalled();
  expect(transformFixture.objectChange).toHaveBeenCalled();
};

gamepadTest.beforeEach(({ gamepadPolling }) => {
  controlsInstances = [];
  polling = gamepadPolling;
  timestamp = 0;
});

gamepadTest.afterEach(() => {
  for (const controls of controlsInstances) {
    controls.dispose();
  }
});

describe("GamepadTransformControls construction", () => {
  gamepadTest("removes the native mouseDown listener on disposal", () => {
    const { controls } = createTransformControls();
    const add = vi.spyOn(controls, "addEventListener");
    const wrapper = createControls(controls);
    const listener = add.mock.calls.find(([type]) => type === "mouseDown")?.[1];
    expect(listener).toBeDefined();
    const remove = vi.spyOn(controls, "removeEventListener");
    wrapper.dispose();
    expect(remove).toHaveBeenCalledWith("mouseDown", listener);
  });

  gamepadTest("forwards gamepad selection options to the base controls", () => {
    const transformFixture = createTransformControls();
    expect(() =>
      createControls(transformFixture.controls, { gamepadIndex: -1 }),
    ).toThrow("gamepadIndex must be an integer");
  });

  gamepadTest(
    "merges partial stick bindings over the transform-specific axes",
    () => {
      const transformFixture = createTransformControls();
      const transform = vi.fn((_value: Readonly<GamepadStick>) => ({
        x: 0,
        y: 0,
      }));
      const controls = createControls(transformFixture.controls, {
        transformStick: {
          xAxis: 4,
          pipeline: gamepadStickPipeline().transform(transform),
        },
      });
      updateInput(controls, {
        axes: [0, -0.25, 0, 0, 0.5],
      });
      expect(transform).toHaveBeenCalledExactlyOnceWith({
        x: 0.5,
        y: -0.25,
      });
      expect(transformFixture.object.position).toEqual(new Vector3());
    },
  );
});

describe("GamepadTransformControls mode and axis selection", () => {
  gamepadTest("selects each mode and restores its remembered axis", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    pressButton(controls, DEFAULT_BUTTONS.axisY);
    expect(transformFixture.controls.axis).toBe("Y");
    selectMode(controls, "rotate");
    pressButton(controls, DEFAULT_BUTTONS.axisZ);
    expect(transformFixture.controls.mode).toBe("rotate");
    expect(transformFixture.controls.axis).toBe("Z");
    selectMode(controls, "scale");
    expect(transformFixture.controls.mode).toBe("scale");
    expect(transformFixture.controls.axis).toBe("X");
    selectMode(controls, "translate");
    expect(transformFixture.controls.mode).toBe("translate");
    expect(transformFixture.controls.axis).toBe("Y");
    selectMode(controls, "rotate");
    expect(transformFixture.controls.axis).toBe("Z");
  });

  gamepadTest.for(
    (["translate", "rotate", "scale"] as const).flatMap((mode) =>
      (["X", "Y", "Z"] as const).map((axis) => ({ mode, axis })),
    ),
  )(
    "restores $axis when reselecting or returning to $mode",
    ({ mode, axis }, { onTestFinished }) => {
      const { controls, mouseDown, mouseUp } = createTransformControls();
      const wrapper = createControls(controls);
      selectAxis(wrapper, mode, axis);
      updateInput(wrapper);
      const external = axis === "X" ? "Y" : "X";
      controls.axis = external;
      updateInput(wrapper);
      expect(controls.axis).toBe(external);

      const modeChanged = vi.fn();
      const axisChanged = vi.fn();
      controls.addEventListener("mode-changed", modeChanged);
      controls.addEventListener("axis-changed", axisChanged);
      onTestFinished(() => {
        controls.removeEventListener("mode-changed", modeChanged);
        controls.removeEventListener("axis-changed", axisChanged);
      });
      const buttons = createGamepadButtons([DEFAULT_BUTTONS[mode], true]);
      updateInput(wrapper, { buttons });
      expect(controls.axis).toBe(axis);
      expect(axisChanged).toHaveBeenCalledOnce();
      expect(modeChanged).not.toHaveBeenCalled();

      controls.axis = external;
      updateInput(wrapper, { buttons });
      expect(controls.axis).toBe(external);
      selectAxis(wrapper, mode === "rotate" ? "translate" : "rotate", external);
      selectMode(wrapper, mode);
      expect(controls.axis).toBe(axis);
      expect(modeChanged).toHaveBeenCalledTimes(2);
      expect(controls.dragging).toBe(false);
      expect(mouseDown).not.toHaveBeenCalled();
      expect(mouseUp).not.toHaveBeenCalled();
    },
  );

  gamepadTest(
    "keeps the reset origin when reselecting the active mode and axis",
    () => {
      const { controls, mouseDown, mouseUp, object } =
        createTransformControls();
      const wrapper = createControls(controls);
      const axes = [1, 0, 0, 0];
      const origin = object.position.clone();
      updateInput(wrapper, { axes });
      const setMode = vi.spyOn(controls, "setMode");
      updateInput(wrapper, {
        axes,
        buttons: createGamepadButtons([DEFAULT_BUTTONS.translate, true]),
      });
      expect(setMode).not.toHaveBeenCalled();
      expect(object.position.x).toBeGreaterThan(origin.x);
      updateInput(wrapper, {
        axes,
        buttons: createGamepadButtons([DEFAULT_BUTTONS.reset, true]),
        deltaTime: 0,
      });
      expect(object.position).toEqual(origin);
      expect(mouseDown).toHaveBeenCalledOnce();
      expect(mouseUp).not.toHaveBeenCalled();
    },
  );

  gamepadTest("toggles between world and local transform space", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    pressButton(controls, DEFAULT_BUTTONS.toggleSpace);
    expect(transformFixture.controls.space).toBe("local");
    pressButton(controls, DEFAULT_BUTTONS.toggleSpace);
    expect(transformFixture.controls.space).toBe("world");
  });

  gamepadTest("cycles composite axes independently in every mode", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    for (const axis of ["XY", "YZ", "XZ", "XYZ", "XY"] as const) {
      pressButton(controls, DEFAULT_BUTTONS.axisComposite);
      expect(transformFixture.controls.axis).toBe(axis);
    }
    selectMode(controls, "rotate");
    for (const axis of ["E", "XYZE", "E"] as const) {
      pressButton(controls, DEFAULT_BUTTONS.axisComposite);
      expect(transformFixture.controls.axis).toBe(axis);
    }
    selectMode(controls, "scale");
    pressButton(controls, DEFAULT_BUTTONS.axisComposite);
    expect(transformFixture.controls.axis).toBe("XYZ");
    pressButton(controls, DEFAULT_BUTTONS.axisComposite);
    expect(transformFixture.controls.axis).toBe("XYZ");
  });

  gamepadTest(
    "cycles all visible axes in both directions with wrapping",
    () => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      pressButton(controls, DEFAULT_BUTTONS.axisPrevious);
      expect(transformFixture.controls.axis).toBe("XYZ");
      pressButton(controls, DEFAULT_BUTTONS.axisNext);
      expect(transformFixture.controls.axis).toBe("X");
      pressButton(controls, DEFAULT_BUTTONS.axisNext);
      expect(transformFixture.controls.axis).toBe("Y");
    },
  );

  gamepadTest(
    "skips hidden axes and clears the selection when none remain",
    () => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      transformFixture.controls.showX = false;
      updateInput(controls, { axes: [0, -1] });
      expect(transformFixture.controls.axis).toBe("Y");
      pressButton(controls, DEFAULT_BUTTONS.axisX);
      expect(transformFixture.controls.axis).toBe("Y");
      transformFixture.controls.showY = false;
      transformFixture.controls.showZ = false;
      updateInput(controls, { axes: [0, -1] });
      expect(transformFixture.controls.axis).toBeNull();
      pressButton(controls, DEFAULT_BUTTONS.axisNext);
      expect(transformFixture.controls.axis).toBeNull();
      transformFixture.controls.showX = true;
      updateInput(controls, {
        buttons: createGamepadButtons([DEFAULT_BUTTONS.axisPrevious, true]),
      });
      expect(transformFixture.controls.axis).toBe("X");
    },
  );

  gamepadTest("skips hidden planes while cycling composite axes", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    transformFixture.controls.showXY = false;
    updateInput(controls);
    pressButton(controls, DEFAULT_BUTTONS.axisComposite);
    expect(transformFixture.controls.axis).toBe("YZ");
    transformFixture.controls.showYZ = false;
    pressButton(controls, DEFAULT_BUTTONS.axisComposite);
    expect(transformFixture.controls.axis).toBe("XZ");
    transformFixture.controls.showXZ = false;
    pressButton(controls, DEFAULT_BUTTONS.axisComposite);
    expect(transformFixture.controls.axis).toBeNull();
  });

  gamepadTest("applies custom button bindings", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls, {
      buttonAxisY: 6,
      buttonRotate: 7,
      buttonToggleSpace: 8,
    });
    updateInput(controls);
    pressButton(controls, 7);
    pressButton(controls, 6);
    pressButton(controls, 8);
    expect(transformFixture.controls.mode).toBe("rotate");
    expect(transformFixture.controls.axis).toBe("Y");
    expect(transformFixture.controls.space).toBe("local");
  });
});

describe("GamepadTransformControls explicit visibility", () => {
  gamepadTest.for([
    { flag: "showE", allowed: "XYZE" },
    { flag: "showXYZE", allowed: "E" },
    { flag: "showXY", allowed: "E" },
    { flag: "showYZ", allowed: "E" },
  ] as const)(
    "cycles only permitted rotation composites with $flag disabled",
    ({ flag, allowed }) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      fixture.controls.setMode("rotate");
      fixture.controls[flag] = false;
      updateInput(wrapper);
      pressButton(wrapper, DEFAULT_BUTTONS.axisPrevious);
      expect(fixture.controls.axis).toBe(allowed);
      pressButton(wrapper, DEFAULT_BUTTONS.axisNext);
      expect(fixture.controls.axis).toBe("X");
      pressButton(wrapper, DEFAULT_BUTTONS.axisComposite);
      expect(fixture.controls.axis).toBe(allowed);
      pressButton(wrapper, DEFAULT_BUTTONS.axisComposite);
      expect(fixture.controls.axis).toBe(allowed);
    },
  );

  gamepadTest.for(["E", "XYZE"] as const)(
    "does not restore a hidden remembered %s axis on a mode change",
    (axis) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      selectAxis(wrapper, "rotate", axis);
      selectMode(wrapper, "translate");
      fixture.controls[axis === "E" ? "showE" : "showXYZE"] = false;
      selectMode(wrapper, "rotate");
      expect(fixture.controls.axis).toBe("X");
    },
  );

  gamepadTest(
    "restores a visible plane and falls back when it is hidden",
    () => {
      const { controls } = createTransformControls();
      const wrapper = createControls(controls);
      selectAxis(wrapper, "translate", "XY");
      controls.axis = "Z";
      selectMode(wrapper, "translate");
      expect(controls.axis).toBe("XY");
      controls.showXY = false;
      controls.axis = "Z";
      selectMode(wrapper, "translate");
      expect(controls.axis).toBe("X");
    },
  );

  gamepadTest.for(["translate", "rotate", "scale"] as const)(
    "keeps %s neutral when every axis is explicitly hidden",
    (mode) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      fixture.controls.setMode(mode);
      fixture.controls.showX = false;
      fixture.controls.showY = false;
      fixture.controls.showZ = false;
      fixture.controls.axis = "X";
      updateInput(wrapper);
      expect(fixture.controls.axis).toBe("X");
      for (const button of [DEFAULT_BUTTONS[mode], 15, 12, 14, 13, 4, 5]) {
        fixture.controls.axis = "X";
        pressButton(wrapper, button);
        expect(fixture.controls.axis).toBeNull();
      }
      fixture.controls.axis = "X";
      updateInput(wrapper, { axes: [1, -1] });
      expect(fixture.controls.axis).toBeNull();
      expect(fixture.controls.dragging).toBe(false);
      expect(fixture.mouseDown).not.toHaveBeenCalled();
      expect(fixture.object.position).toEqual(new Vector3());
      expect(fixture.object.quaternion.angleTo(new Quaternion())).toBe(0);
      expect(fixture.object.scale).toEqual(new Vector3(1, 1, 1));
    },
  );

  gamepadTest.for(["axis-changed", "change"] as const)(
    "stops selection before acquisition when %s hides its candidate",
    (event) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      const dragging: boolean[] = [];
      fixture.controls.addEventListener("dragging-changed", () => {
        dragging.push(fixture.controls.dragging);
      });
      updateInput(wrapper);
      const hide = () => {
        fixture.controls.removeEventListener(event, hide);
        fixture.controls.showX = false;
        wrapper.update(0.1);
      };
      fixture.controls.addEventListener(event, hide);
      updateInput(wrapper, {
        axes: [1, -1],
        buttons: createGamepadButtons([15, true], [12, true]),
      });
      expect(fixture.controls.axis).toBe("X");
      expect(dragging).toEqual([]);
      expect(fixture.mouseDown).not.toHaveBeenCalled();
      expect(fixture.object.position).toEqual(new Vector3());
      updateInput(wrapper, { axes: [1, -1] });
      expect(fixture.controls.axis).toBe("Y");
      expect(fixture.object.position.y).toBeGreaterThan(0);
    },
  );

  gamepadTest(
    "rechecks the remembered axis after mouseUp hides it during reselection",
    ({ onTestFinished }) => {
      const { controls, mouseDown, mouseUp } = createTransformControls();
      const wrapper = createControls(controls);
      const axes = [1, -1, 0, 0];
      updateInput(wrapper, { axes });
      expect(controls.axis).toBe("X");
      controls.axis = "Z";
      const hide = () => {
        controls.showX = false;
      };
      controls.addEventListener("mouseUp", hide);
      onTestFinished(() => controls.removeEventListener("mouseUp", hide));
      updateInput(wrapper, {
        axes,
        buttons: createGamepadButtons([DEFAULT_BUTTONS.translate, true]),
      });
      expect(controls.axis).toBe("Y");
      expect(mouseUp).toHaveBeenCalledOnce();
      expect(mouseDown).toHaveBeenCalledTimes(2);
    },
  );

  gamepadTest("revalidates an explicit axis after mouseUp hides it", () => {
    const fixture = createTransformControls();
    const wrapper = createControls(fixture.controls);
    updateInput(wrapper, { axes: [1, -1] });
    const before = fixture.object.position.clone();
    fixture.controls.addEventListener("mouseUp", () => {
      fixture.controls.showY = false;
      wrapper.update(0.1);
    });
    updateInput(wrapper, {
      axes: [1, -1],
      buttons: createGamepadButtons([12, true]),
    });
    expect(fixture.controls.axis).toBe("X");
    expect(fixture.controls.dragging).toBe(false);
    expect(fixture.object.position).toEqual(before);
    expect(fixture.mouseDown).toHaveBeenCalledOnce();
    expect(fixture.mouseUp).toHaveBeenCalledOnce();
  });

  gamepadTest.for([
    { button: 5, flag: "showY", visible: false, expected: "Z" },
    { button: 5, flag: "showY", visible: true, expected: "Y" },
    { button: 4, flag: "showXYZE", visible: false, expected: "E" },
    { button: 13, flag: "showE", visible: false, expected: "XYZE" },
  ] as const)(
    "refreshes cycle $button after mouseUp sets $flag to $visible",
    ({ button, flag, visible, expected }) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      fixture.controls.setMode("rotate");
      fixture.controls.axis = "X";
      fixture.controls[flag] = !visible;
      updateInput(wrapper, { axes: [1, -1] });
      const refresh = () => {
        fixture.controls.removeEventListener("mouseUp", refresh);
        fixture.controls[flag] = visible;
        wrapper.update(0.1);
      };
      fixture.controls.addEventListener("mouseUp", refresh);
      updateInput(wrapper, {
        axes: [1, -1],
        buttons: createGamepadButtons([button, true]),
      });
      expect(fixture.controls.axis).toBe(expected);
      expect(fixture.controls.dragging).toBe(true);
      expect(fixture.mouseUp).toHaveBeenCalledOnce();
      expect(fixture.mouseDown).toHaveBeenCalledTimes(2);
    },
  );

  gamepadTest.for([
    { mode: "translate", axis: "XYZ", flag: "showXY" },
    { mode: "rotate", axis: "E", flag: "showE" },
    { mode: "rotate", axis: "XYZE", flag: "showXYZE" },
    { mode: "scale", axis: "XYZ", flag: "showYZ" },
  ] as const)(
    "ends hidden $axis in $mode before capturing the fallback reset origin",
    ({ mode, axis, flag }) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      fixture.controls.setMode(mode);
      fixture.controls.axis = axis;
      const events: string[] = [];
      fixture.controls.addEventListener("mouseDown", () => events.push("down"));
      fixture.controls.addEventListener("mouseUp", () => events.push("up"));
      updateInput(wrapper, { axes: [0.5, -0.5] });
      const before = {
        position: fixture.object.position.clone(),
        quaternion: fixture.object.quaternion.clone(),
        scale: fixture.object.scale.clone(),
      };
      fixture.controls[flag] = false;
      updateInput(wrapper, { axes: [0.5, -0.5], deltaTime: 0 });
      expect(events).toEqual(["down", "up", "down"]);
      expect(fixture.controls.axis).toBe("X");
      expect(fixture.object.position).toEqual(before.position);
      expect(fixture.object.quaternion.angleTo(before.quaternion)).toBeLessThan(
        1e-7,
      );
      expect(fixture.object.scale).toEqual(before.scale);
      expect(fixture.reset).not.toHaveBeenCalled();
      updateInput(wrapper, { axes: [0.5, -0.5] });
      updateInput(wrapper, {
        axes: [0.5, -0.5],
        buttons: createGamepadButtons([9, true]),
        deltaTime: 0,
      });
      expect(fixture.object.position).toEqual(before.position);
      expect(fixture.object.quaternion.angleTo(before.quaternion)).toBeLessThan(
        1e-7,
      );
      expect(fixture.object.scale).toEqual(before.scale);
      updateInput(wrapper);
      updateInput(wrapper);
      expect(events).toEqual(["down", "up", "down", "up"]);
    },
  );

  gamepadTest.for(["mouseDown", "change", "objectChange"] as const)(
    "ends E exactly once when its %s callback hides it",
    (event) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      fixture.controls.setMode("rotate");
      fixture.controls.axis = "E";
      updateInput(wrapper);
      if (event !== "mouseDown") {
        updateInput(wrapper, { axes: [0.5, -0.5] });
      }
      const before = fixture.object.quaternion.clone();
      fixture.objectChange.mockClear();
      const hide = () => {
        fixture.controls.removeEventListener(event, hide);
        fixture.controls.showE = false;
        wrapper.update(0.1);
      };
      fixture.controls.addEventListener(event, hide);
      updateInput(wrapper, { axes: [0.5, -0.5] });
      expect(fixture.controls.dragging).toBe(false);
      expect(fixture.mouseUp).toHaveBeenCalledOnce();
      expect(fixture.mouseDown).toHaveBeenCalledOnce();
      expect(fixture.objectChange).toHaveBeenCalledTimes(
        event === "objectChange" ? 1 : 0,
      );
      const angle = fixture.object.quaternion.angleTo(before);
      if (event === "mouseDown") {
        expect(angle).toBeLessThan(1e-7);
      } else {
        expect(angle).toBeGreaterThan(0);
      }
      updateInput(wrapper);
      wrapper.dispose();
      expect(fixture.mouseUp).toHaveBeenCalledOnce();
    },
  );

  gamepadTest(
    "clears a cycle whose mouseUp callback hides every candidate",
    () => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      updateInput(wrapper, { axes: [1, -1] });
      const before = fixture.object.position.clone();
      fixture.controls.addEventListener("mouseUp", () => {
        fixture.controls.showX = false;
        fixture.controls.showY = false;
        fixture.controls.showZ = false;
      });
      updateInput(wrapper, {
        axes: [1, -1],
        buttons: createGamepadButtons([5, true]),
      });
      expect(fixture.controls.axis).toBeNull();
      expect(fixture.controls.dragging).toBe(false);
      expect(fixture.object.position).toEqual(before);
      expect(fixture.mouseDown).toHaveBeenCalledOnce();
      expect(fixture.mouseUp).toHaveBeenCalledOnce();
    },
  );
});

describe("GamepadTransformControls interaction lifecycle", () => {
  gamepadTest.for(["external", "button"] as const)(
    "recaptures each mode, space and axis segment changed by %s",
    (source) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      const events: string[] = [];
      fixture.controls.addEventListener("mouseDown", (e) =>
        events.push(`down:${e.mode}`),
      );
      fixture.controls.addEventListener("mouseUp", (e) =>
        events.push(`up:${e.mode}`),
      );
      updateInput(wrapper);
      const axes = [0.5, -0.5];
      updateInput(wrapper, { axes });
      const changes = [
        {
          button: 12,
          change: () => {
            fixture.controls.axis = "Y";
          },
          mode: "translate",
        },
        {
          button: 3,
          change: () => fixture.controls.setSpace("local"),
          mode: "translate",
        },
        {
          button: 1,
          change: () => fixture.controls.setMode("rotate"),
          mode: "rotate",
        },
      ];
      let previousMode = "translate";
      for (const { button, change, mode } of changes) {
        const position = fixture.object.position.clone();
        const quaternion = fixture.object.quaternion.clone();
        const scale = fixture.object.scale.clone();
        if (source === "external") {
          change();
        }
        updateInput(wrapper, {
          axes,
          buttons:
            source === "button" ? createGamepadButtons([button, true]) : [],
        });
        expect(events.slice(-2)).toEqual([
          `up:${previousMode}`,
          `down:${mode}`,
        ]);
        updateInput(wrapper, { axes });
        updateInput(wrapper, {
          axes,
          buttons: createGamepadButtons([9, true]),
          deltaTime: 0,
        });
        expect(fixture.object.position).toEqual(position);
        expect(fixture.object.quaternion.angleTo(quaternion)).toBeLessThan(
          1e-7,
        );
        expect(fixture.object.scale).toEqual(scale);
        previousMode = mode;
      }
      updateInput(wrapper);
      expect(events).toEqual([
        "down:translate",
        "up:translate",
        "down:translate",
        "up:translate",
        "down:translate",
        "up:translate",
        "down:rotate",
        "up:rotate",
      ]);
    },
  );

  gamepadTest(
    "cycles from external selection and falls back to remembered acquisition",
    () => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      updateInput(wrapper);
      fixture.controls.axis = "Y";
      pressButton(wrapper, 5);
      expect(fixture.controls.axis).toBe("Z");
      fixture.controls.axis = null;
      updateInput(wrapper, { axes: [0, -1] });
      expect(fixture.controls.axis).toBe("Z");
      updateInput(wrapper);
      fixture.controls.axis = "Y";
      updateInput(wrapper, {
        axes: [1, 0],
        buttons: createGamepadButtons(
          [DEFAULT_BUTTONS.translate, true],
          [DEFAULT_BUTTONS.axisX, true],
        ),
      });
      expect(fixture.controls.axis).toBe("X");
      expect(fixture.object.position.x).toBeGreaterThan(0);
    },
  );

  gamepadTest.for(["axis-changed", "dragging-changed", "mouseDown"] as const)(
    "aborts acquisition when %s replaces the object",
    (event) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      const replacement = new Object3D();
      replacement.position.x = 100;
      updateInput(wrapper);
      const replace = () => {
        fixture.controls.removeEventListener(event, replace);
        fixture.controls.attach(replacement);
      };
      fixture.controls.addEventListener(event, replace);
      updateInput(wrapper, { axes: [1, 0] });
      expect(fixture.object.position.x).toBe(0);
      expect(replacement.position.x).toBe(100);
      expect(fixture.controls.dragging).toBe(false);
      expect(fixture.mouseUp).toHaveBeenCalledTimes(
        event === "mouseDown" ? 1 : 0,
      );
      updateInput(wrapper, { axes: [1, 0] });
      expect(replacement.position.x).toBe(100);
      updateInput(wrapper);
      updateInput(wrapper, { axes: [1, 0] });
      expect(replacement.position.x).toBeGreaterThan(100);
    },
  );

  gamepadTest.for(["mode", "space", "axis", "detach", "release"] as const)(
    "aborts movement when mouseDown changes %s",
    (change) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      const invalidate = () => {
        fixture.controls.removeEventListener("mouseDown", invalidate);
        if (change === "mode") {
          fixture.controls.setMode("rotate");
        } else if (change === "space") {
          fixture.controls.setSpace("local");
        } else if (change === "axis") {
          fixture.controls.axis = "Y";
        } else if (change === "detach") {
          fixture.controls.detach();
        } else {
          fixture.controls.dragging = false;
        }
      };
      fixture.controls.addEventListener("mouseDown", invalidate);
      updateInput(wrapper, { axes: [1, -1] });
      expect(fixture.object.position).toEqual(new Vector3());
      expect(fixture.object.quaternion.angleTo(new Quaternion())).toBe(0);
      expect(fixture.mouseDown).toHaveBeenCalledOnce();
      expect(fixture.mouseUp).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ mode: "translate" }),
      );
      expect(fixture.controls.dragging).toBe(false);
      expect(fixture.objectChange).not.toHaveBeenCalled();
    },
  );

  gamepadTest.for([
    { event: "mode-changed", button: DEFAULT_BUTTONS.rotate },
    { event: "space-changed", button: DEFAULT_BUTTONS.toggleSpace },
    { event: "axis-changed", button: DEFAULT_BUTTONS.translate },
  ] as const)(
    "stops later buttons when $event changes selection",
    ({ event, button }, { onTestFinished }) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      updateInput(wrapper);
      const change = () => {
        fixture.controls.removeEventListener(event, change);
        fixture.controls.axis = "Y";
      };
      fixture.controls.addEventListener(event, change);
      onTestFinished(() => fixture.controls.removeEventListener(event, change));
      updateInput(wrapper, {
        axes: [1, 0],
        buttons: createGamepadButtons(
          [button, true],
          [DEFAULT_BUTTONS.axisZ, true],
        ),
      });
      expect(fixture.controls.axis).toBe("Y");
      expect(fixture.controls.dragging).toBe(false);
      expect(fixture.mouseDown).not.toHaveBeenCalled();
      expect(fixture.object.position).toEqual(new Vector3());
    },
  );

  gamepadTest.for(["change", "objectChange"] as const)(
    "closes the segment when a movement %s listener detaches the object",
    (event) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      updateInput(wrapper, { axes: [1, 0] });
      const detach = () => {
        fixture.controls.removeEventListener(event, detach);
        fixture.controls.detach();
      };
      fixture.controls.addEventListener(event, detach);
      updateInput(wrapper, { axes: [1, 0] });
      expect(fixture.mouseUp).toHaveBeenCalledOnce();
      expect(fixture.controls.dragging).toBe(false);
      const position = fixture.object.position.clone();
      updateInput(wrapper, { axes: [1, 0] });
      expect(fixture.object.position).toEqual(position);
    },
  );

  gamepadTest.for(["replace", "mode", "pause", "dispose"] as const)(
    "does not apply movement after reset requests %s",
    (action) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      const replacement = new Object3D();
      replacement.position.x = 100;
      updateInput(wrapper);
      updateInput(wrapper, { axes: [1, 0] });
      const stop = () => {
        fixture.controls.removeEventListener("objectChange", stop);
        if (action === "replace") {
          fixture.controls.attach(replacement);
        } else if (action === "mode") {
          fixture.controls.setMode("rotate");
        } else if (action === "pause") {
          wrapper.enabled = false;
        } else {
          wrapper.dispose();
        }
      };
      fixture.controls.addEventListener("objectChange", stop);
      updateInput(wrapper, {
        axes: [1, 0],
        buttons: createGamepadButtons([9, true]),
      });
      expect(fixture.object.position).toEqual(new Vector3());
      expect(replacement.position.x).toBe(100);
      expect(fixture.controls.dragging).toBe(action === "pause");
      if (action === "pause") {
        wrapper.enabled = true;
        updateInput(wrapper, { axes: [1, 0], deltaTime: 0 });
        expect(fixture.object.position).toEqual(new Vector3());
      }
    },
  );

  gamepadTest.for(["replace", "axis", "release", "dispose"] as const)(
    "preserves listener state when mouseUp requests %s",
    (action) => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      const replacement = new Object3D();
      updateInput(wrapper, { axes: [1, 0] });
      const before = fixture.object.position.clone();
      const stop = () => {
        expect(fixture.controls.dragging).toBe(true);
        if (action === "replace") {
          fixture.controls.attach(replacement);
        } else if (action === "axis") {
          fixture.controls.axis = "Y";
        } else if (action === "release") {
          fixture.controls.dragging = false;
        } else {
          wrapper.dispose();
        }
        wrapper.update(0.1);
      };
      fixture.controls.addEventListener("mouseUp", stop);
      updateInput(wrapper, {
        axes: [1, 0],
        buttons: createGamepadButtons([1, true]),
      });
      expect(fixture.object.position).toEqual(before);
      expect(replacement.position).toEqual(new Vector3());
      expect(fixture.mouseUp).toHaveBeenCalledOnce();
      expect(fixture.controls.mode).toBe("translate");
      expect(fixture.controls.axis).toBe(action === "axis" ? "Y" : "X");
    },
  );

  gamepadTest("does not acquire recursively or apply a frame twice", () => {
    const fixture = createTransformControls();
    const wrapper = createControls(fixture.controls);
    fixture.controls.addEventListener("mouseDown", () => wrapper.update(0.1));
    updateInput(wrapper, { axes: [1, 0] });
    const first = fixture.object.position.x;
    expect(fixture.mouseDown).toHaveBeenCalledOnce();
    updateInput(wrapper, { axes: [1, 0] });
    expect(fixture.object.position.x).toBeCloseTo(first * 2);
  });

  gamepadTest(
    "ends before movement when mouseDown hides the selected axis",
    () => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      fixture.controls.addEventListener("mouseDown", () => {
        fixture.controls.showX = false;
      });
      updateInput(wrapper, { axes: [1, 0] });
      expect(fixture.object.position).toEqual(new Vector3());
      expect(fixture.mouseUp).toHaveBeenCalledOnce();
      expect(fixture.controls.dragging).toBe(false);
    },
  );

  gamepadTest("requires a fresh acquisition after detach and reattach", () => {
    const fixture = createTransformControls();
    const wrapper = createControls(fixture.controls);
    updateInput(wrapper, { axes: [1, 0] });
    fixture.controls.detach();
    updateInput(wrapper, { axes: [1, 0] });
    const before = fixture.object.position.clone();
    fixture.controls.attach(fixture.object);
    updateInput(wrapper, { axes: [1, 0] });
    expect(fixture.object.position).toEqual(before);
    updateInput(wrapper);
    updateInput(wrapper, { axes: [1, 0] });
    expect(fixture.object.position.x).toBeGreaterThan(before.x);
    updateInput(wrapper, {
      axes: [1, 0],
      buttons: createGamepadButtons([9, true]),
      deltaTime: 0,
    });
    expect(fixture.object.position).toEqual(before);
  });

  gamepadTest("preserves an external axis during neutral frames", () => {
    const fixture = createTransformControls();
    const wrapper = createControls(fixture.controls);
    updateInput(wrapper);
    expect(fixture.controls.axis).toBeNull();
    fixture.controls.axis = "Y";
    updateInput(wrapper);
    expect(fixture.controls.axis).toBe("Y");
    updateInput(wrapper, { axes: [0, -1] });
    expect(fixture.object.position.y).toBeGreaterThan(0);
    expect(fixture.object.position.x).toBe(0);
  });

  gamepadTest(
    "ends with the original mode after an external mode change",
    () => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      updateInput(wrapper, { axes: [1, 0] });
      fixture.controls.setMode("rotate");
      updateInput(wrapper);
      expect(fixture.mouseUp).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ mode: "translate" }),
      );
    },
  );

  gamepadTest(
    "requires neutral input before acquiring a replacement object",
    () => {
      const fixture = createTransformControls();
      const wrapper = createControls(fixture.controls);
      updateInput(wrapper, { axes: [1, 0] });
      const before = fixture.object.position.clone();
      const replacement = new Object3D();
      replacement.position.x = 100;
      fixture.controls.attach(replacement);
      updateInput(wrapper, { axes: [1, 0] });
      expect(replacement.position.x).toBe(100);
      expect(fixture.object.position).toEqual(before);
      expect(fixture.controls.dragging).toBe(false);
      expect(fixture.mouseUp).toHaveBeenCalledOnce();
      updateInput(wrapper);
      updateInput(wrapper, { axes: [1, 0] });
      expect(replacement.position.x).toBeGreaterThan(100);
      updateInput(wrapper, {
        axes: [1, 0],
        buttons: createGamepadButtons([9, true]),
        deltaTime: 0,
      });
      expect(replacement.position.x).toBe(100);
    },
  );

  gamepadTest(
    "dispatches native-style events from stick press to release",
    () => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      updateInput(controls, { axes: [1, 0] });
      expect(transformFixture.controls.dragging).toBe(true);
      expectTransformEvents(transformFixture);
      expect(transformFixture.mouseDown).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "translate", type: "mouseDown" }),
      );
      updateInput(controls);
      expect(transformFixture.controls.dragging).toBe(false);
      expect(transformFixture.controls.axis).toBe("X");
      expect(transformFixture.mouseUp).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ mode: "translate", type: "mouseUp" }),
      );
    },
  );

  gamepadTest("resets an active transformation to its captured start", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    updateInput(controls, { axes: [1, 0] });
    expect(transformFixture.object.position.x).toBeGreaterThan(0);
    updateInput(controls, {
      axes: [1, 0],
      buttons: createGamepadButtons([DEFAULT_BUTTONS.reset, true]),
      deltaTime: 0,
    });
    expect(transformFixture.reset).toHaveBeenCalledOnce();
    expect(transformFixture.object.position).toEqual(new Vector3());
    expect(transformFixture.controls.dragging).toBe(true);
  });

  gamepadTest("ignores reset while no transformation is active", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    pressButton(controls, DEFAULT_BUTTONS.reset);
    expect(transformFixture.reset).not.toHaveBeenCalled();
  });

  gamepadTest(
    "ends an active transformation when controls are disabled",
    () => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      updateInput(controls, { axes: [1, 0] });
      transformFixture.controls.enabled = false;
      updateInput(controls, { axes: [1, 0] });
      expect(transformFixture.controls.dragging).toBe(false);
      expect(transformFixture.controls.axis).toBeNull();
      expect(transformFixture.mouseUp).toHaveBeenCalledOnce();
    },
  );

  gamepadTest(
    "ends an active transformation when the object is detached",
    () => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      updateInput(controls, { axes: [1, 0] });
      transformFixture.controls.detach();
      updateInput(controls, { axes: [1, 0] });
      expect(transformFixture.controls.dragging).toBe(false);
      expect(transformFixture.controls.axis).toBeNull();
      expect(transformFixture.mouseUp).toHaveBeenCalledOnce();
    },
  );

  gamepadTest("ends an active transformation on gamepad disconnection", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    updateInput(controls, { axes: [1, 0] });
    polling.setGamepads([]);
    controls.update(0.1);
    expect(transformFixture.controls.dragging).toBe(false);
    expect(transformFixture.controls.axis).toBeNull();
    expect(transformFixture.mouseUp).toHaveBeenCalledOnce();
  });

  gamepadTest("ends an active transformation on disposal", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    updateInput(controls, { axes: [1, 0] });
    controls.dispose();
    expect(transformFixture.controls.dragging).toBe(false);
    expect(transformFixture.controls.axis).toBeNull();
    expect(transformFixture.mouseUp).toHaveBeenCalledOnce();
  });
});

describe("GamepadTransformControls translation", () => {
  gamepadTest.each([10, 12])(
    "keeps translation finite and forward when the object's camera-space depth is nonpositive (z = %s)",
    (z) => {
      const transformFixture = createTransformControls();
      transformFixture.object.position.z = z;
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      updateInput(controls, { axes: [1, 0] });
      const position = transformFixture.object.position;
      expect(position.toArray().every(Number.isFinite)).toBe(true);
      expect(position.x).toBeGreaterThan(0);
      expect(position.x).toBeLessThan(1e-10);
      expect(position.z).toBe(z);
    },
  );

  gamepadTest.each([
    ["X", [1, 0], [true, false, false]],
    ["Y", [0, -1], [false, true, false]],
    ["Z", [1, 0], [false, false, true]],
    ["XY", [1, -1], [true, true, false]],
    ["YZ", [0, -1], [false, true, true]],
    ["XZ", [1, 0], [true, false, true]],
    ["XYZ", [1, -1], [true, true, false]],
  ] as const)(
    "translates along the %s selection",
    (axis, axes, changedComponents) => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      selectAxis(controls, "translate", axis);
      updateInput(controls, { axes });
      const position = transformFixture.object.position;
      expect(position.x !== 0).toBe(changedComponents[0]);
      expect(position.y !== 0).toBe(changedComponents[1]);
      expect(position.z !== 0).toBe(changedComponents[2]);
      expectTransformEvents(transformFixture);
    },
  );

  gamepadTest("uses local object orientation for local translation", () => {
    const transformFixture = createTransformControls();
    transformFixture.object.rotateZ(Math.PI / 2);
    transformFixture.object.updateMatrixWorld();
    transformFixture.controls.setSpace("local");
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    updateInput(controls, { axes: [0, -1] });
    expect(transformFixture.object.position.x).toBeCloseTo(0);
    expect(transformFixture.object.position.y).toBeGreaterThan(0);
  });

  gamepadTest("applies translation snapping and position bounds", () => {
    const transformFixture = createTransformControls();
    transformFixture.controls.translationSnap = 2;
    transformFixture.controls.minX = -1;
    transformFixture.controls.maxX = 3;
    const controls = createControls(transformFixture.controls, {
      translateSpeed: 10,
    });
    updateInput(controls);
    updateInput(controls, { axes: [1, 0] });
    expect(transformFixture.object.position.x).toBe(3);
  });

  gamepadTest("keeps continuous translation when snap is not positive", () => {
    const transformFixture = createTransformControls();
    transformFixture.controls.translationSnap = 0;
    const controls = createControls(transformFixture.controls, {
      translateSpeed: 0.1,
    });
    updateInput(controls);
    updateInput(controls, { axes: [1, 0] });
    expect(transformFixture.object.position.x).toBeGreaterThan(0);
    expect(transformFixture.object.position.x).not.toBe(
      Math.round(transformFixture.object.position.x),
    );
  });

  gamepadTest("snaps selected components in local transform space", () => {
    const transformFixture = createTransformControls();
    transformFixture.object.rotateZ(Math.PI / 4);
    transformFixture.object.updateMatrixWorld();
    transformFixture.controls.translationSnap = 1;
    transformFixture.controls.setSpace("local");
    const inverseStartQuaternion = transformFixture.object.quaternion
      .clone()
      .invert();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    selectAxis(controls, "translate", "YZ");
    updateInput(controls, { axes: [1, -1] });
    const localPosition = transformFixture.object.position
      .clone()
      .applyQuaternion(inverseStartQuaternion);
    expect(localPosition.y).toBeCloseTo(Math.round(localPosition.y));
    expect(localPosition.z).toBeCloseTo(Math.round(localPosition.z));
  });

  gamepadTest(
    "does not dispatch changes for input perpendicular to the axis",
    () => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      updateInput(controls, { axes: [0, 1] });
      expect(transformFixture.controls.dragging).toBe(true);
      expect(transformFixture.object.position).toEqual(new Vector3());
      expect(transformFixture.objectChange).not.toHaveBeenCalled();
    },
  );

  gamepadTest("converts translation through a transformed parent", () => {
    const parent = new Group();
    const object = new Object3D();
    parent.position.set(3, 4, 5);
    parent.rotation.z = Math.PI / 2;
    parent.scale.set(2, 3, 4);
    parent.add(object);
    parent.updateMatrixWorld(true);
    const transformFixture = createTransformControls({ object });
    transformFixture.controls.translationSnap = 1;
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    updateInput(controls, { axes: [1, 0] });
    expect(object.position.length()).toBeGreaterThan(0);
    const worldPosition = object.getWorldPosition(new Vector3());
    expect(worldPosition.x).toBe(Math.round(worldPosition.x));
  });

  gamepadTest("handles zero parent scale without non-finite movement", () => {
    const parent = new Group();
    const object = new Object3D();
    parent.scale.set(0, 0, 0);
    parent.add(object);
    parent.updateMatrixWorld(true);
    const transformFixture = createTransformControls({ object });
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    selectAxis(controls, "translate", "XYZ");
    updateInput(controls, { axes: [1, -1] });
    expect(object.position.toArray().every(Number.isFinite)).toBe(true);
  });

  gamepadTest.each([
    new OrthographicCamera(-4, 4, 3, -3, 0.1, 100),
    new Camera(),
  ])("translates with a %s", (camera) => {
    const transformFixture = createTransformControls({ camera });
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    updateInput(controls, { axes: [1, 0] });
    expect(transformFixture.object.position.x).toBeGreaterThan(0);
  });
});

describe("GamepadTransformControls rotation", () => {
  gamepadTest.each([
    ["X", [0, 1]],
    ["Y", [1, 0]],
    ["Z", [1, 0]],
    ["E", [1, 0]],
    ["XYZE", [1, -0.5]],
  ] as const)("rotates around the %s selection", (axis, axes) => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    selectAxis(controls, "rotate", axis);
    updateInput(controls, { axes });
    expect(transformFixture.object.quaternion.equals(new Quaternion())).toBe(
      false,
    );
    expectTransformEvents(transformFixture);
  });

  gamepadTest("applies local rotation with snapping", () => {
    const transformFixture = createTransformControls();
    transformFixture.object.rotateZ(Math.PI / 4);
    transformFixture.object.updateMatrixWorld();
    transformFixture.controls.rotationSnap = Math.PI / 2;
    transformFixture.controls.setSpace("local");
    const initialQuaternion = transformFixture.object.quaternion.clone();
    const controls = createControls(transformFixture.controls, {
      rotateSpeed: 2,
    });
    updateInput(controls);
    selectAxis(controls, "rotate", "X");
    updateInput(controls, { axes: [0, 1], deltaTime: 0.3 });
    expect(transformFixture.object.quaternion.equals(initialQuaternion)).toBe(
      false,
    );
  });

  gamepadTest("rotates correctly under a transformed parent", () => {
    const parent = new Group();
    const object = new Object3D();
    parent.rotation.set(0.25, -0.5, 0.75);
    parent.add(object);
    parent.updateMatrixWorld(true);
    const transformFixture = createTransformControls({ object });
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    selectAxis(controls, "rotate", "E");
    updateInput(controls, { axes: [1, 0] });
    expect(object.quaternion.equals(new Quaternion())).toBe(false);
  });

  gamepadTest("keeps unsnapped rotation when snap is not positive", () => {
    const transformFixture = createTransformControls();
    transformFixture.controls.rotationSnap = 0;
    const controls = createControls(transformFixture.controls, {
      rotateSpeed: 0.1,
    });
    updateInput(controls);
    selectAxis(controls, "rotate", "Z");
    updateInput(controls, { axes: [1, 0] });
    expect(transformFixture.object.quaternion.z).not.toBe(0);
  });
});

describe("GamepadTransformControls scale", () => {
  gamepadTest.each([
    ["X", [1, 0], [true, false, false]],
    ["Y", [0, -1], [false, true, false]],
    ["Z", [1, 0], [false, false, true]],
    ["XYZ", [1, 0], [true, true, true]],
  ] as const)(
    "scales along the %s selection",
    (axis, axes, changedComponents) => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      selectAxis(controls, "scale", axis);
      updateInput(controls, { axes });
      const scale = transformFixture.object.scale;
      expect(scale.x !== 1).toBe(changedComponents[0]);
      expect(scale.y !== 1).toBe(changedComponents[1]);
      expect(scale.z !== 1).toBe(changedComponents[2]);
      expectTransformEvents(transformFixture);
    },
  );

  gamepadTest("applies scale snapping without collapsing to zero", () => {
    const transformFixture = createTransformControls();
    transformFixture.object.scale.set(0.1, 1, 1);
    transformFixture.object.updateMatrixWorld();
    transformFixture.controls.scaleSnap = 0.5;
    const controls = createControls(transformFixture.controls, {
      scaleSpeed: 0.1,
    });
    updateInput(controls);
    selectAxis(controls, "scale", "X");
    updateInput(controls, { axes: [-1, 0] });
    expect(transformFixture.object.scale.x).toBe(0.5);
  });

  gamepadTest("keeps continuous scale when snap is not positive", () => {
    const transformFixture = createTransformControls();
    transformFixture.controls.scaleSnap = 0;
    const controls = createControls(transformFixture.controls, {
      scaleSpeed: 0.25,
    });
    updateInput(controls);
    selectAxis(controls, "scale", "X");
    updateInput(controls, { axes: [1, 0] });
    expect(transformFixture.object.scale.x).toBeCloseTo(Math.exp(0.025));
  });

  gamepadTest("snaps every component during uniform scale", () => {
    const transformFixture = createTransformControls();
    transformFixture.object.scale.setScalar(0.7);
    transformFixture.object.updateMatrixWorld();
    transformFixture.controls.scaleSnap = 0.5;
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    selectAxis(controls, "scale", "XYZ");
    updateInput(controls, { axes: [1, 0] });
    expect(transformFixture.object.scale).toEqual(new Vector3(1, 1, 1));
  });

  gamepadTest("snaps a selected scale axis other than X", () => {
    const transformFixture = createTransformControls();
    transformFixture.object.scale.set(1, 0.7, 1);
    transformFixture.object.updateMatrixWorld();
    transformFixture.controls.scaleSnap = 0.5;
    const controls = createControls(transformFixture.controls);
    updateInput(controls);
    selectAxis(controls, "scale", "Y");
    updateInput(controls, { axes: [0, -1] });
    expect(transformFixture.object.scale).toEqual(new Vector3(1, 1, 1));
  });

  gamepadTest(
    "does not dispatch changes for zero projected scale input",
    () => {
      const transformFixture = createTransformControls();
      const controls = createControls(transformFixture.controls);
      updateInput(controls);
      selectAxis(controls, "scale", "X");
      updateInput(controls, { axes: [0, 1] });
      expect(transformFixture.controls.dragging).toBe(true);
      expect(transformFixture.object.scale).toEqual(new Vector3(1, 1, 1));
      expect(transformFixture.objectChange).not.toHaveBeenCalled();
    },
  );

  gamepadTest("ignores non-finite scale factors", () => {
    const transformFixture = createTransformControls();
    const controls = createControls(transformFixture.controls, {
      scaleSpeed: Number.POSITIVE_INFINITY,
    });
    updateInput(controls);
    selectAxis(controls, "scale", "XYZ");
    updateInput(controls, { axes: [1, 0] });
    expect(transformFixture.object.scale).toEqual(new Vector3(1, 1, 1));
    expect(transformFixture.objectChange).not.toHaveBeenCalled();
  });
});
