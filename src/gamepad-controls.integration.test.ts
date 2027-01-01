import {
  type Controls,
  EventDispatcher,
  Group,
  MathUtils,
  type Object3D,
  PerspectiveCamera,
  Plane,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
import { ArcballControls } from "three/addons/controls/ArcballControls.js";
import {
  DragControls,
  type DragControlsEventMap,
} from "three/addons/controls/DragControls.js";
import { FirstPersonControls } from "three/addons/controls/FirstPersonControls.js";
import { FlyControls } from "three/addons/controls/FlyControls.js";
import { MapControls } from "three/addons/controls/MapControls.js";
import {
  OrbitControls,
  type OrbitControlsEventMap,
} from "three/addons/controls/OrbitControls.js";
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";
import { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { describe, expect, vi } from "vitest";

import {
  createGamepad,
  createGamepadButtons,
  type GamepadFixtureOptions,
} from "../test/fixtures/gamepad.ts";
import {
  dispatchGamepadEvent,
  type GamepadPollingFixture,
} from "../test/fixtures/gamepad-browser.ts";
import {
  type Cleanup,
  collectEvents,
  createFrameDriver,
  createPairedFrame,
  createThreeEnvironment,
  disposeObjectResources,
  integrationTest,
} from "../test/fixtures/three-controls.ts";
import { GamepadArcballControls } from "./gamepad-arcball-controls.ts";
import type {
  GamepadControls,
  GamepadControlsEventMap,
} from "./gamepad-controls.ts";
import { GamepadDragControls } from "./gamepad-drag-controls.ts";
import {
  GamepadFirstPersonControls,
  type GamepadFirstPersonControlsOptions,
} from "./gamepad-first-person-controls.ts";
import {
  GamepadFlyControls,
  type GamepadFlyControlsOptions,
} from "./gamepad-fly-controls.ts";
import { GamepadMapControls } from "./gamepad-map-controls.ts";
import { GamepadOrbitControls } from "./gamepad-orbit-controls.ts";
import { GamepadPointerLockControls } from "./gamepad-pointer-lock-controls.ts";
import { gamepadStickPipeline } from "./gamepad-stick-processing.ts";
import { GamepadTrackballControls } from "./gamepad-trackball-controls.ts";
import { GamepadTransformControls } from "./gamepad-transform-controls.ts";

const kinds = [
  "orbit",
  "map",
  "trackball",
  "arcball",
  "fly",
  "firstPerson",
  "pointerLock",
  "drag",
  "transform",
] as const;
type Kind = (typeof kinds)[number];
// Runtime helpers omitted or declared as DOM events by @types/three r186.
type TransformWithSnapshots = TransformControls & { pointStart: Vector3 };
type ArcballWithFocus = ArcballControls & {
  focus(point: Vector3, size: number): void;
};
const transformPointer = (y: number, button: number): PointerEvent =>
  ({ x: 0, y, button }) as PointerEvent;
const delta = 0.1;
const strength = 0.5;

const pose = (object: Object3D) => ({
  position: object.position.clone(),
  quaternion: object.quaternion.clone(),
  scale: object.scale.clone(),
});
const expectPose = (
  object: Object3D,
  expected: ReturnType<typeof pose>,
): void => {
  expect(object.position.distanceTo(expected.position)).toBeLessThan(1e-8);
  expect(object.quaternion.angleTo(expected.quaternion)).toBeLessThan(1e-7);
  expect(object.scale.distanceTo(expected.scale)).toBeLessThan(1e-8);
};

// Construction stays here: the shared fixture does not encode wrapper semantics.
const createScenario = (
  kind: Kind,
  cleanup: Cleanup,
  polling: GamepadPollingFixture,
  projection: "perspective" | "orthographic" = "perspective",
) => {
  const environment = createThreeEnvironment(cleanup, projection);
  const { camera, element, mesh, scene, syncMatrices } = environment;
  const elementListeners = {
    add: vi.spyOn(element, "addEventListener"),
    remove: vi.spyOn(element, "removeEventListener"),
  };
  const options = { gamepadIndex: 3 };
  let nativeControls: Controls | undefined;
  const native = <T extends Controls>(controls: T): T => {
    nativeControls = controls;
    cleanup.add("native", () => controls.dispose());
    return controls;
  };
  let wrapper: GamepadControls;
  let focusRaycaster: Raycaster | undefined;
  let nativeEvents: {
    type: string;
    source: string;
    data: { position: number[]; object?: string };
  }[] = [];
  let updateNative: ((dt: number) => void) | undefined;
  switch (kind) {
    case "orbit": {
      const controls = native(new OrbitControls(camera, element));
      controls.enableDamping = false;
      controls.autoRotate = false;
      nativeEvents = collectEvents<
        OrbitControlsEventMap,
        "change",
        { position: number[] }
      >(cleanup, controls, ["change"], camera.uuid, () => ({
        position: camera.position.toArray(),
      }));
      wrapper = new GamepadOrbitControls(controls, options);
      updateNative = (dt) => {
        controls.update(dt);
      };
      break;
    }
    case "map": {
      const controls = native(new MapControls(camera, element));
      controls.enableDamping = false;
      controls.autoRotate = false;
      wrapper = new GamepadMapControls(controls, options);
      updateNative = (dt) => {
        controls.update(dt);
      };
      break;
    }
    case "trackball": {
      const controls = native(new TrackballControls(camera, element));
      controls.staticMoving = true;
      controls.rotateSpeed = 1;
      wrapper = new GamepadTrackballControls(controls, options);
      updateNative = () => controls.update();
      break;
    }
    case "arcball": {
      const controls = native(new ArcballControls(camera, element, scene));
      // Arcball removes its gizmos but does not dispose their geometry/material.
      // Capture the added roots through the scene, without private-field access.
      const gizmos = scene.children.filter((child) => child !== mesh);
      for (const root of gizmos) {
        cleanup.add("resource", () => disposeObjectResources(root));
      }
      controls.enableAnimations = false;
      controls.rotateSpeed = 1;
      wrapper = new GamepadArcballControls(controls, options);
      focusRaycaster = controls.getRaycaster();
      break;
    }
    case "fly": {
      const controls = native(new FlyControls(camera, element));
      controls.movementSpeed = 4;
      controls.autoForward = false;
      wrapper = new GamepadFlyControls(controls, options);
      updateNative = (dt) => controls.update(dt);
      break;
    }
    case "firstPerson": {
      const controls = native(new FirstPersonControls(camera, element));
      controls.movementSpeed = 4;
      controls.autoForward = false;
      controls.dampingFactor = 1;
      wrapper = new GamepadFirstPersonControls(controls, options);
      updateNative = (dt) => controls.update(dt);
      break;
    }
    case "pointerLock": {
      const controls = native(new PointerLockControls(camera, element));
      wrapper = new GamepadPointerLockControls(controls, {
        ...options,
        moveSpeed: 4,
      });
      break;
    }
    case "drag": {
      const controls = native(new DragControls([mesh], camera, element));
      nativeEvents = collectEvents<
        DragControlsEventMap,
        "dragstart" | "drag" | "dragend",
        { position: number[]; object: string }
      >(
        cleanup,
        controls,
        ["dragstart", "drag", "dragend"],
        "drag-native",
        (event) => ({
          object: event.object.uuid,
          position: event.object.position.toArray(),
        }),
      );
      wrapper = new GamepadDragControls(controls, options);
      break;
    }
    case "transform": {
      const controls = native(new TransformControls(camera, element));
      controls.attach(mesh);
      const helper = controls.getHelper();
      scene.add(helper);
      // Native dispose owns helper GPU resources; this callback only detaches it.
      cleanup.add("resource", () => helper.removeFromParent());
      wrapper = new GamepadTransformControls(controls, options);
      break;
    }
  }
  cleanup.add("wrapper", () => wrapper.dispose());
  const events = collectEvents<
    GamepadControlsEventMap,
    "connected" | "disconnected",
    { index: number; id: string }
  >(cleanup, wrapper, ["connected", "disconnected"], kind, (event) => ({
    index: event.gamepad.index,
    id: event.gamepad.id,
  }));
  const frame = createFrameDriver(polling, syncMatrices, wrapper, updateNative);
  const step = (
    selected: GamepadFixtureOptions = {},
    other: GamepadFixtureOptions = {},
  ) =>
    frame(
      [
        [0, other],
        [3, selected],
      ],
      delta,
    );
  step();
  const object = kind === "drag" || kind === "transform" ? mesh : camera;
  const initial = pose(object);
  const prepareAction = (): void => {
    if (kind === "drag") {
      step({ buttons: createGamepadButtons([0, true]) });
    }
    if (kind === "transform") {
      step({ buttons: createGamepadButtons([15, true]) });
    }
  };
  const active = {
    axes: kind === "map" ? [0, 0, strength, 0] : [strength, 0, 0, 0],
  };
  const expected = pose(object);
  if (["orbit", "map", "trackball", "arcball"].includes(kind)) {
    const rotation = new Quaternion().setFromAxisAngle(
      new Vector3(0, 1, 0),
      -strength * delta * Math.PI,
    );
    expected.position.applyQuaternion(rotation);
    expected.quaternion.premultiply(rotation);
  } else if (kind === "drag" || kind === "transform") {
    const height =
      projection === "perspective" ? 20 * Math.tan(Math.PI / 6) : 12;
    const width = (height * 4) / 3;
    expected.position.x +=
      strength * delta * (kind === "drag" ? width : (width + height) / 2);
  } else {
    expected.position.x += strength * delta * 4;
  }
  if (nativeControls === undefined) {
    throw new Error("Missing native control");
  }
  return {
    ...environment,
    nativeControls,
    elementListeners,
    nativeEvents,
    focusRaycaster,
    wrapper,
    events,
    object,
    initial,
    expected,
    step,
    active,
    prepareAction,
  };
};

const createFirstPersonMovementScenario = (
  cleanup: Cleanup,
  {
    lat,
    lon,
    roll = 0,
    height = 0,
  }: {
    lat: number;
    lon: number;
    roll?: number;
    height?: number;
  },
) => {
  const environment = createThreeEnvironment(cleanup);
  const { camera, element } = environment;
  camera.position.y = height;
  camera.lookAt(
    new Vector3()
      .setFromSphericalCoords(
        1,
        MathUtils.degToRad(90 - lat),
        MathUtils.degToRad(lon),
      )
      .add(camera.position),
  );
  camera.rotateZ(MathUtils.degToRad(roll));
  const controls = new FirstPersonControls(camera, element);
  cleanup.add("native", () => controls.dispose());
  controls.movementSpeed = 4;
  controls.dampingFactor = 1;
  controls.autoForward = false;
  environment.syncMatrices();
  return {
    ...environment,
    controls,
  };
};

// Read the native reference before constructing the gamepad control, because
// FirstPersonControls subscribes to keyboard events on the shared window.
const readFirstPersonKeyboardMovement = (
  controls: FirstPersonControls,
  code: string | readonly string[],
): Vector3 => {
  const position = controls.object.position.clone();
  const codes = typeof code === "string" ? [code] : code;
  for (const code of codes) {
    window.dispatchEvent(new KeyboardEvent("keydown", { code }));
  }
  try {
    controls.update(0.25);
  } finally {
    for (const code of codes) {
      window.dispatchEvent(new KeyboardEvent("keyup", { code }));
    }
  }
  const displacement = controls.object.position.clone().sub(position);
  controls.dispose();
  return displacement;
};

const createFlyAutoForwardScenario = (
  cleanup: Cleanup,
  gamepadIndex = 0,
  options?: Partial<GamepadFlyControlsOptions>,
) => {
  const environment = createThreeEnvironment(cleanup);
  const native = new FlyControls(environment.camera, environment.element);
  cleanup.add("native", () => native.dispose());
  native.movementSpeed = 4;
  native.rollSpeed = 2;
  native.autoForward = true;
  // Auto-forward is cached by the native keyboard/pointer handlers.
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW" }));
  const wrapper = new GamepadFlyControls(native, { ...options, gamepadIndex });
  cleanup.add("wrapper", () => wrapper.dispose());
  return {
    ...environment,
    native,
    wrapper,
  };
};

describe("Fly auto-forward composition", () => {
  integrationTest(
    "moves backward proportionally and resumes auto-forward on neutral input",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup);
      const frame = createFrameDriver(
        gamepadPolling,
        scenario.syncMatrices,
        scenario.wrapper,
        (dt) => scenario.native.update(dt),
      );
      for (const [axis, expected] of [
        [0, -1],
        [0.5, 0.5],
        [1, 1],
        [0, -1],
      ]) {
        const before = scenario.camera.position.z;
        frame([[0, { axes: [0, axis, 0, 0] }]], 0.25);
        expect(scenario.camera.position.z - before).toBeCloseTo(expected);
        expect(scenario.native.autoForward).toBe(true);
      }
    },
  );

  integrationTest.for([
    { name: "deadzone", axes: [0, 0.05, 0, 0] },
    { name: "strafe", axes: [0.5, 0, 0, 0] },
    { name: "vertical", axes: [0, 0, 0, 0], up: true },
    { name: "look and roll", axes: [0, 0, 0.5, 0.5], roll: true },
    { name: "zero gain", axes: [0, 0.5, 0, 0], moveSpeed: 0 },
    { name: "zero native speed", axes: [0, 0.5, 0, 0], nativeSpeed: 0 },
    { name: "zero delta", axes: [0, 0.5, 0, 0], dt: 0 },
    { name: "zero pipeline", axes: [0, 0.5, 0, 0], zeroPipeline: true },
  ])(
    "does not retain suppression for $name",
    (testCase, { cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup, 0, {
        ...(testCase.moveSpeed === undefined
          ? {}
          : { moveSpeed: testCase.moveSpeed }),
        moveStick: testCase.zeroPipeline
          ? {
              pipeline: gamepadStickPipeline().transform(() => ({
                x: 0,
                y: 0,
              })),
            }
          : undefined,
      });
      scenario.native.movementSpeed = testCase.nativeSpeed ?? 4;
      gamepadPolling.publishFrame([
        0,
        {
          axes: testCase.axes,
          buttons: createGamepadButtons(
            [6, testCase.up ?? false, testCase.up ? 0.5 : 0],
            [4, testCase.roll ?? false],
          ),
        },
      ]);
      scenario.wrapper.update(testCase.dt ?? 0.25);
      // Restore a normal native frame without another gamepad application.
      scenario.native.movementSpeed = 4;
      const expected = scenario.camera.clone().translateZ(-1);
      scenario.native.update(0.25);
      expectPose(scenario.camera, pose(expected));
    },
  );

  integrationTest.for(["pipeline", "gain"] as const)(
    "uses the effective backward direction after %s inversion",
    (inversion, { cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(
        cleanup,
        0,
        inversion === "pipeline"
          ? { moveStick: { pipeline: gamepadStickPipeline().invert("y") } }
          : { moveSpeed: -1 },
      );
      gamepadPolling.publishFrame([0, { axes: [0, -0.5, 0, 0] }]);
      const before = scenario.camera.position.z;
      scenario.wrapper.update(0.25);
      scenario.native.update(0.25);
      expect(scenario.camera.position.z - before).toBeCloseTo(0.5);
    },
  );

  integrationTest.for([
    { keys: [], nativeZ: 0 },
    { keys: ["KeyW"], nativeZ: -1 },
    { keys: ["KeyS"], nativeZ: 1 },
    { keys: ["KeyW", "KeyS"], nativeZ: 0 },
  ])(
    "preserves manual keyboard contributions $keys",
    ({ keys, nativeZ }, { cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup);
      cleanup.add("listener", () => {
        for (const code of keys) {
          window.dispatchEvent(new KeyboardEvent("keyup", { code }));
        }
      });
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      for (const code of keys) {
        window.dispatchEvent(new KeyboardEvent("keydown", { code }));
      }
      const before = scenario.camera.position.z;
      scenario.wrapper.update(0.25);
      scenario.native.update(0.25);
      expect(scenario.camera.position.z - before).toBeCloseTo(0.5 + nativeZ);
      // Release during the next backward frame, before the external update.
      scenario.wrapper.update(0.25);
      for (const code of keys) {
        window.dispatchEvent(new KeyboardEvent("keyup", { code }));
      }
      const afterWrapper = scenario.camera.position.z;
      scenario.native.update(0.25);
      expect(scenario.camera.position.z).toBeCloseTo(afterWrapper);
      scenario.native.update(0.25);
      expect(scenario.camera.position.z - afterWrapper).toBeCloseTo(-1);
    },
  );

  integrationTest.for([0, 2])(
    "preserves pointer button %s pressed between updates",
    (button, { cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup);
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      scenario.element.dispatchEvent(
        new PointerEvent("pointerdown", { button }),
      );
      const before = scenario.camera.position.z;
      scenario.native.update(0.25);
      expect(scenario.camera.position.z - before).toBeCloseTo(
        button === 0 ? -1 : 1,
      );
      scenario.wrapper.update(0.25);
      scenario.element.dispatchEvent(new PointerEvent("pointerup", { button }));
      const afterWrapper = scenario.camera.position.z;
      scenario.native.update(0.25);
      expect(scenario.camera.position.z).toBeCloseTo(afterWrapper);
      scenario.native.update(0.25);
      expect(scenario.camera.position.z - afterWrapper).toBeCloseTo(-1);
    },
  );

  integrationTest.for([
    "pause without wrapper update",
    "pause with wrapper update",
    "native disable",
    "disconnect event",
    "disconnect polling",
    "dispose",
    "replace object",
    "neutral",
    "zero native delta",
  ] as const)(
    "releases suppression on %s between updates",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup);
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      if (
        action === "pause without wrapper update" ||
        action === "pause with wrapper update"
      ) {
        scenario.wrapper.enabled = false;
        if (action === "pause with wrapper update") {
          scenario.wrapper.update(0.25);
        }
      } else if (action === "native disable") {
        scenario.native.enabled = false;
      } else if (action === "disconnect event") {
        dispatchGamepadEvent("gamepaddisconnected", createGamepad(0));
      } else if (action === "disconnect polling") {
        gamepadPolling.publishFrame();
        scenario.wrapper.update(0.25);
      } else if (action === "dispose") {
        scenario.wrapper.dispose();
        scenario.wrapper.dispose();
      } else if (action === "replace object") {
        scenario.native.object = new PerspectiveCamera();
      } else if (action === "neutral") {
        gamepadPolling.publishFrame([0]);
        scenario.wrapper.update(0.25);
      }
      const object = scenario.native.object;
      const before = object.position.z;
      scenario.native.update(action === "zero native delta" ? 0 : 0.25);
      const blocked =
        action === "native disable" || action === "zero native delta";
      expect(object.position.z - before).toBeCloseTo(blocked ? 0 : -1);
      scenario.native.enabled = true;
      const next = object.position.z;
      scenario.native.update(0.25);
      expect(object.position.z - next).toBeCloseTo(-1);
    },
  );

  integrationTest.for([false, true])(
    "respects autoForward=%s changed between updates",
    (autoForward, { cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup);
      scenario.native.autoForward = !autoForward;
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW" }));
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      scenario.native.autoForward = autoForward;
      const before = scenario.camera.position.z;
      scenario.native.update(0.25);
      expect(scenario.camera.position.z).toBeCloseTo(before);
      scenario.native.update(0.25);
      expect(scenario.camera.position.z - before).toBeCloseTo(
        autoForward ? -1 : 0,
      );
      expect(scenario.native.autoForward).toBe(autoForward);
    },
  );

  integrationTest(
    "publishes the final pose once and ignores recursive updates from change",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup);
      const events: ReturnType<typeof pose>[] = [];
      const onChange = () => {
        events.push(pose(scenario.camera));
        scenario.wrapper.update(0.25);
        scenario.native.update(0.25);
      };
      scenario.native.addEventListener("change", onChange);
      cleanup.add("listener", () =>
        scenario.native.removeEventListener("change", onChange),
      );
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD" }));
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft" }));
      cleanup.add("listener", () => {
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyD" }));
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft" }));
      });
      gamepadPolling.publishFrame([
        0,
        {
          axes: [0.5, 0.5, 0.3, -0.2],
          buttons: createGamepadButtons([6, true, 0.6], [4, true]),
        },
      ]);
      scenario.wrapper.update(0.25);
      const expected = scenario.camera.clone().translateX(1);
      expected.quaternion.multiply(new Quaternion(0, 0.5, 0, 1).normalize());
      scenario.native.update(0.25);
      expectPose(scenario.camera, pose(expected));
      expect(events).toHaveLength(1);
      expectPose(scenario.camera, events[0]);
    },
  );

  integrationTest.for([
    "dispose",
    "autoForward",
    "keyboard",
    "replacement",
    "throw",
  ] as const)(
    "cleans up after change callback: %s",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup);
      const originalUpdate = FlyControls.prototype.update;
      const replacement = vi.fn((dt: number) =>
        originalUpdate.call(scenario.native, dt),
      );
      const failure = new Error("Native listener failed");
      const onChange = () => {
        scenario.native.removeEventListener("change", onChange);
        if (action === "dispose") {
          scenario.wrapper.dispose();
        } else if (action === "autoForward") {
          scenario.native.autoForward = false;
        } else if (action === "keyboard") {
          window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyS" }));
        } else if (action === "replacement") {
          scenario.native.update = replacement;
        } else {
          throw failure;
        }
      };
      scenario.native.addEventListener("change", onChange);
      cleanup.add("listener", () => {
        scenario.native.removeEventListener("change", onChange);
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyS" }));
      });
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      if (action === "throw") {
        expect(() => scenario.native.update(0.25)).toThrow(failure);
      } else {
        scenario.native.update(0.25);
      }
      const before = scenario.camera.position.z;
      scenario.native.update(0.25);
      expect(scenario.camera.position.z - before).toBeCloseTo(
        action === "autoForward" ? 0 : action === "keyboard" ? 1 : -1,
      );
      if (action === "replacement") {
        scenario.wrapper.dispose();
        expect(scenario.native.update).toBe(replacement);
        expect(replacement).toHaveBeenCalledOnce();
      }
    },
  );

  integrationTest.for(["value", "vector"] as const)(
    "preserves a later native movement %s replacement",
    (replacement, { cleanup, gamepadPolling }) => {
      const scenario = createFlyAutoForwardScenario(cleanup);
      const native = scenario.native as FlyControls & { _moveVector: Vector3 };
      const onChange = () => {
        native.removeEventListener("change", onChange);
        if (replacement === "value") {
          native._moveVector.z = 2;
        } else {
          native._moveVector = new Vector3(0, 0, 2);
        }
      };
      native.addEventListener("change", onChange);
      cleanup.add("listener", () =>
        native.removeEventListener("change", onChange),
      );
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      native.update(0.25);
      const before = scenario.camera.position.z;
      native.update(0.25);
      expect(scenario.camera.position.z - before).toBeCloseTo(2);
    },
  );

  integrationTest.for([false, true])(
    "isolates slots 0/3 with reverse order %s",
    (reverse, { cleanup, gamepadPolling }) => {
      const first = createFlyAutoForwardScenario(cleanup, 0);
      const second = createFlyAutoForwardScenario(cleanup, 3);
      second.native.movementSpeed = 2;
      const scenarios = reverse ? [second, first] : [first, second];
      for (const [firstAxis, secondAxis] of [
        [0.5, 0],
        [0, 1],
        [0, 0],
      ]) {
        gamepadPolling.publishFrame(
          [0, { axes: [0, firstAxis, 0, 0] }],
          [3, { axes: [0, secondAxis, 0, 0] }],
        );
        const before = [first.camera.position.z, second.camera.position.z];
        for (const scenario of scenarios) {
          scenario.syncMatrices();
          scenario.wrapper.update(0.25);
          scenario.native.update(0.25);
          scenario.syncMatrices();
        }
        expect(first.camera.position.z - before[0]).toBeCloseTo(
          firstAxis > 0 ? firstAxis : -1,
        );
        expect(second.camera.position.z - before[1]).toBeCloseTo(
          secondAxis > 0 ? secondAxis * 0.5 : -0.5,
        );
      }
      first.wrapper.dispose();
      first.native.autoForward = false;
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW" }));
      gamepadPolling.publishFrame([0], [3, { axes: [0, 0.5, 0, 0] }]);
      const before = [first.camera.position.z, second.camera.position.z];
      for (const scenario of scenarios) {
        scenario.wrapper.update(0.25);
        scenario.native.update(0.25);
      }
      expect(first.camera.position.z).toBeCloseTo(before[0]);
      expect(second.camera.position.z - before[1]).toBeCloseTo(0.25);
    },
  );
});

const createFirstPersonAutoForwardScenario = (
  cleanup: Cleanup,
  options?: Partial<GamepadFirstPersonControlsOptions>,
  orientation = { lat: 0, lon: 180 },
) => {
  const scenario = createFirstPersonMovementScenario(cleanup, orientation);
  scenario.controls.autoForward = true;
  const wrapper = new GamepadFirstPersonControls(scenario.controls, options);
  cleanup.add("wrapper", () => wrapper.dispose());
  return { ...scenario, wrapper };
};

for (const kind of ["Fly", "FirstPerson"] as const) {
  integrationTest.for([false, true])(
    `${kind} resumes local auto-forward on loss while B climbs (reversed: %s)`,
    (reversed, { cleanup, gamepadPolling }) => {
      const player = (index: number) => {
        const scenario =
          kind === "Fly"
            ? createFlyAutoForwardScenario(cleanup, index)
            : createFirstPersonAutoForwardScenario(cleanup, {
                gamepadIndex: index,
              });
        const { camera, wrapper } = scenario;
        const native =
          "native" in scenario ? scenario.native : scenario.controls;
        const events = collectEvents<
          GamepadControlsEventMap,
          "connected" | "disconnected",
          number
        >(
          cleanup,
          wrapper,
          ["connected", "disconnected"],
          kind,
          (event) => event.gamepad.index,
        );
        return {
          camera,
          wrapper,
          native,
          events,
          update: () => {
            wrapper.update(0.25);
            native.update(0.25);
          },
        };
      };
      const a = player(0);
      const b = player(3);
      const frame = createPairedFrame(
        gamepadPolling,
        a.update,
        b.update,
        reversed,
      );
      const retreat = { axes: [0, 0.5, 0, 0] };
      const climb = { buttons: createGamepadButtons([6, true, 0.5]) };
      const advance = (
        inputA: GamepadFixtureOptions | undefined,
        expectedZ: number,
      ) => {
        const beforeA = a.camera.position.clone();
        const beforeB = b.camera.position.clone();
        frame(inputA, climb);
        expect(a.camera.position.z - beforeA.z).toBeCloseTo(expectedZ, 10);
        const stepB = b.camera.position.clone().sub(beforeB);
        expect(stepB.distanceTo(new Vector3(0, 0.5, -1))).toBeLessThan(1e-8);
      };

      advance(undefined, -1);
      advance(retreat, 0.5);
      advance({ id: "new snapshot", axes: [0, 0.25] }, 0.25);
      a.wrapper.enabled = false;
      advance(retreat, -1);
      dispatchGamepadEvent(
        "gamepaddisconnected",
        createGamepad(0, { connected: false }),
      );
      expect(a.wrapper.gamepad).toBeNull();
      advance(undefined, -1);
      a.wrapper.enabled = true;
      advance(retreat, 0.5);
      a.native.enabled = false;
      advance(retreat, 0);
      a.native.enabled = true;
      advance(retreat, 0.5);
      advance(undefined, -1);
      expect(a.events.map(({ type, data }) => [type, data])).toEqual([
        ["connected", 0],
        ["disconnected", 0],
        ["connected", 0],
        ["disconnected", 0],
      ]);
      expect(b.events.map(({ type, data }) => [type, data])).toEqual([
        ["connected", 3],
      ]);
    },
  );
}

describe("FirstPerson damping", () => {
  integrationTest.for([0, 0.1, 1])(
    "matches the native keyboard and pointer trajectory at damping %s",
    (factor, { cleanup, gamepadPolling }) => {
      const orientation = { lat: 10, lon: 120, height: 0.5 };
      const reference = createFirstPersonMovementScenario(cleanup, orientation);
      const frames = [
        {
          dt: 0.1,
          settings: {
            dampingFactor: factor,
            heightSpeed: true,
            heightCoef: 2,
            constrainVertical: true,
            verticalMin: Math.PI / 4,
            verticalMax: (3 * Math.PI) / 4,
          },
        },
        { dt: 0.1 },
        { dt: 0 },
        { dt: 0.15, settings: { dampingFactor: 0 } },
        {
          dt: 0.2,
          settings: {
            dampingFactor: factor,
            movementSpeed: 2,
            lookSpeed: 0.008,
            lookVertical: false,
          },
        },
        { dt: 0.1 },
        {
          dt: 0.15,
          settings: { movementSpeed: 0, lookSpeed: 0, lookVertical: true },
        },
        { dt: 0.1, settings: { dampingFactor: factor / 2 } },
      ];
      vi.spyOn(reference.element, "setPointerCapture").mockImplementation(
        () => {},
      );
      vi.spyOn(reference.element, "releasePointerCapture").mockImplementation(
        () => {},
      );
      const pointer = (type: string, x = 0, y = 0) =>
        reference.element.dispatchEvent(
          new PointerEvent(type, {
            button: 1,
            pointerId: 1,
            pointerType: "mouse",
            bubbles: true,
            clientX: x,
            clientY: y,
          }),
        );
      const keys = (type: string) => {
        for (const code of ["KeyW", "KeyR"]) {
          window.dispatchEvent(new KeyboardEvent(type, { code }));
        }
      };
      cleanup.add("listener", () => keys("keyup"));
      const expected = frames.map(({ dt, settings }, step) => {
        Object.assign(reference.controls, settings);
        if (step === 0) {
          keys("keydown");
          pointer("pointerdown");
          pointer("pointermove", 9000, -9000);
        } else if (step === 5) {
          keys("keyup");
          pointer("pointerup");
        }
        reference.controls.update(dt);
        return pose(reference.camera);
      });
      const actual = createFirstPersonMovementScenario(cleanup, orientation);
      const wrapper = new GamepadFirstPersonControls(actual.controls);
      cleanup.add("wrapper", () => wrapper.dispose());
      for (const [step, { dt, settings }] of frames.entries()) {
        Object.assign(actual.controls, settings);
        const active = step < 5;
        gamepadPolling.publishFrame([
          0,
          {
            axes: active ? [0, -1, 0.25, -0.25] : [],
            buttons: active ? createGamepadButtons([6, true]) : [],
          },
        ]);
        wrapper.update(dt);
        actual.controls.update(dt);
        expectPose(actual.camera, expected[step]);
      }
    },
  );

  integrationTest.for([true, false])(
    "ends only retreat on the 66th neutral update with autoForward set to %s",
    (automatic, { cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(cleanup);
      const { camera, controls, wrapper } = scenario;
      controls.dampingFactor = 0.1;
      gamepadPolling.publishFrame([0, { axes: [0, 1, 0, 0] }]);
      wrapper.update(0.25);
      controls.update(0.25);
      for (let frame = 1; frame <= 67; frame++) {
        if (frame === 65) {
          controls.autoForward = automatic;
        }
        gamepadPolling.publishFrame([0, { axes: [0.5, 0, 0, 0] }]);
        const before = camera.position.clone();
        wrapper.update(0.25);
        const afterWrapper = camera.position.z;
        expect(afterWrapper - before.z).toBeCloseTo(
          frame < 66 ? 0.1 * 0.9 ** frame : 0,
          12,
        );
        expect(camera.position.x - before.x).toBeCloseTo(
          0.5 * (1 - 0.9 ** frame),
          12,
        );
        controls.update(0.25);
        const nativeForward =
          automatic && frame >= 66 ? 1 - 0.9 ** (frame - 65) : 0;
        expect(camera.position.z - afterWrapper).toBeCloseTo(
          -nativeForward,
          12,
        );
      }
    },
  );

  integrationTest(
    "resumes automation when filtered drive reverses direction",
    ({ cleanup, gamepadPolling }) => {
      const { camera, controls, wrapper } =
        createFirstPersonAutoForwardScenario(cleanup);
      for (const [axis, factor, drive, automatic] of [
        [1, 1, 1, 0],
        [-0.25, 0.5, 0.375, 0],
        [-0.25, 0.5, 0.0625, 0],
        [-0.25, 0.5, -0.09375, -0.5],
      ]) {
        controls.dampingFactor = factor;
        gamepadPolling.publishFrame([0, { axes: [0, axis, 0, 0] }]);
        const before = camera.position.z;
        wrapper.update(0.25);
        expect(camera.position.z - before).toBeCloseTo(drive, 12);
        const afterWrapper = camera.position.z;
        controls.update(0.25);
        expect(camera.position.z - afterWrapper).toBeCloseTo(automatic, 12);
      }
    },
  );

  integrationTest(
    "adds gamepad retreat to independent keyboard and pointer inertia",
    ({ cleanup, gamepadPolling }) => {
      const orientation = { lat: 35, lon: 180 };
      const reference = createFirstPersonMovementScenario(cleanup, orientation);
      const actual = createFirstPersonAutoForwardScenario(
        cleanup,
        {},
        orientation,
      );
      for (const scenario of [reference, actual]) {
        scenario.controls.dampingFactor = 0.5;
        vi.spyOn(scenario.element, "setPointerCapture").mockImplementation(
          () => {},
        );
        vi.spyOn(scenario.element, "releasePointerCapture").mockImplementation(
          () => {},
        );
        scenario.element.dispatchEvent(
          new PointerEvent("pointerdown", {
            button: 0,
            pointerId: 1,
            pointerType: "mouse",
          }),
        );
      }
      const key = (type: string) =>
        window.dispatchEvent(new KeyboardEvent(type, { code: "KeyR" }));
      cleanup.add("listener", () => key("keyup"));
      key("keydown");
      let retreat = 0;
      for (const [step, axis] of [1, 1, 0, 0, 0, 0].entries()) {
        if (step === 3) {
          key("keyup");
          document.dispatchEvent(
            new PointerEvent("pointerup", {
              button: 0,
              pointerId: 1,
              pointerType: "mouse",
            }),
          );
        }
        retreat += (axis - retreat) * 0.5;
        const beforeReference = reference.camera.position.clone();
        reference.controls.update(0.25);
        const expected = reference.camera.position.clone().sub(beforeReference);
        expected.z += retreat;
        gamepadPolling.publishFrame([0, { axes: [0, axis, 0, 0] }]);
        const before = actual.camera.position.clone();
        actual.wrapper.update(0.25);
        actual.controls.update(0.25);
        expect(
          actual.camera.position.clone().sub(before).distanceTo(expected),
        ).toBeLessThan(1e-8);
        expect(
          actual.camera.quaternion.angleTo(reference.camera.quaternion),
        ).toBeLessThan(1e-7);
      }
    },
  );

  integrationTest.for([false, true])(
    "isolates translation and look tails across slots in reversed order %s",
    (reverse, { cleanup, gamepadPolling }) => {
      const scenarios = [0, 3].map((gamepadIndex) => {
        const scenario = createFirstPersonAutoForwardScenario(cleanup, {
          gamepadIndex,
        });
        scenario.controls.autoForward = false;
        scenario.controls.dampingFactor = gamepadIndex === 0 ? 0.5 : 0.1;
        return {
          ...scenario,
          sign: gamepadIndex === 0 ? 1 : -1,
          velocity: 0,
          height: 0,
          yaw: 180,
        };
      });
      if (reverse) {
        scenarios.reverse();
      }
      for (let step = 0; step < 6; step++) {
        const input = {
          axes: [0, 0, 0.5, 0],
          buttons: createGamepadButtons([6, true]),
        };
        const opposite = {
          axes: [0, 0, -0.5, 0],
          buttons: createGamepadButtons([7, true]),
        };
        gamepadPolling.publishFrame(
          [0, step < 2 ? input : {}],
          [3, step < 2 ? opposite : {}],
        );
        for (const scenario of scenarios) {
          const { controls, camera, wrapper, sign } = scenario;
          const target = step < 2 ? sign : 0;
          scenario.velocity +=
            (target - scenario.velocity) * controls.dampingFactor;
          scenario.height += scenario.velocity;
          scenario.yaw -= scenario.velocity * 22.5;
          wrapper.update(0.25);
          controls.update(0.25);
          expect(camera.position.y).toBeCloseTo(scenario.height, 12);
          const direction = new Vector3().setFromSphericalCoords(
            1,
            Math.PI / 2,
            MathUtils.degToRad(scenario.yaw),
          );
          expect(
            camera.getWorldDirection(new Vector3()).distanceTo(direction),
          ).toBeLessThan(1e-8);
        }
      }
    },
  );
});

describe("FirstPerson auto-forward composition", () => {
  integrationTest(
    "retreats proportionally and resumes auto-forward on neutral input",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonMovementScenario(cleanup, {
        lat: 0,
        lon: 180,
      });
      scenario.controls.autoForward = true;
      const wrapper = new GamepadFirstPersonControls(scenario.controls);
      cleanup.add("wrapper", () => wrapper.dispose());
      const frame = createFrameDriver(
        gamepadPolling,
        scenario.syncMatrices,
        wrapper,
        (dt) => scenario.controls.update(dt),
      );
      for (const [axis, expected] of [
        [0, -1],
        [0.25, 0.25],
        [0.5, 0.5],
        [1, 1],
        [0, -1],
      ]) {
        const before = scenario.camera.position.clone();
        frame([[0, { axes: [0, axis, 0, 0] }]], 0.25);
        expect(scenario.camera.position.z - before.z).toBeCloseTo(expected);
        expect(scenario.camera.position.y).toBeCloseTo(before.y);
        expect(scenario.controls.autoForward).toBe(true);
      }
    },
  );

  integrationTest.for([
    { lat: -45, lon: 0 },
    { lat: 45, lon: 0 },
    { lat: -45, lon: 90 },
    { lat: 45, lon: 90 },
    { lat: -45, lon: 225 },
    { lat: 45, lon: 225 },
  ])(
    "keeps retreat horizontal at $lat/$lon",
    (orientation, { cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(
        cleanup,
        {},
        orientation,
      );
      const frame = createFrameDriver(
        gamepadPolling,
        scenario.syncMatrices,
        scenario.wrapper,
        (dt) => scenario.controls.update(dt),
      );
      const forward = new Vector3().setFromSphericalCoords(
        1,
        Math.PI / 2,
        MathUtils.degToRad(orientation.lon),
      );
      const look = scenario.camera.getWorldDirection(new Vector3());
      for (const axis of [0, 0.25, 0.5, 1, 0]) {
        const before = scenario.camera.position.clone();
        frame([[0, { axes: [0, axis, 0, 0] }]], 0.25);
        const expected =
          axis === 0 ? look : forward.clone().multiplyScalar(-axis);
        expect(
          scenario.camera.position.clone().sub(before).distanceTo(expected),
        ).toBeLessThan(1e-8);
      }
    },
  );

  integrationTest.for([
    { name: "deadzone", axes: [0, 0.05, 0, 0] },
    { name: "strafe", axes: [0.5, 0, 0, 0] },
    { name: "climb", axes: [0, 0, 0, 0], climb: true },
    { name: "look", axes: [0, 0, 0.5, 0] },
    { name: "zero gain", axes: [0, 0.5, 0, 0], moveSpeed: 0 },
    { name: "zero native speed", axes: [0, 0.5, 0, 0], nativeSpeed: 0 },
    { name: "zero delta", axes: [0, 0.5, 0, 0], dt: 0 },
    { name: "zero pipeline", axes: [0, 0.5, 0, 0], zeroPipeline: true },
    {
      name: "cancelled height gain",
      axes: [0, -0.5, 0, 0],
      cancelHeight: true,
    },
  ])(
    "does not suppress automation for $name",
    (testCase, { cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(cleanup, {
        moveSpeed: testCase.moveSpeed ?? 1,
        moveStick: testCase.zeroPipeline
          ? {
              pipeline: gamepadStickPipeline().transform(() => ({
                x: 0,
                y: 0,
              })),
            }
          : {},
      });
      if (testCase.cancelHeight) {
        scenario.camera.position.y = 1;
        scenario.controls.heightSpeed = true;
        scenario.controls.heightCoef = -4;
      }
      scenario.controls.movementSpeed = testCase.nativeSpeed ?? 4;
      gamepadPolling.publishFrame([
        0,
        {
          axes: testCase.axes,
          buttons: testCase.climb ? createGamepadButtons([6, true]) : [],
        },
      ]);
      scenario.wrapper.update(testCase.dt ?? 0.25);
      scenario.controls.movementSpeed = 4;
      scenario.controls.heightSpeed = false;
      const before = scenario.camera.position.clone();
      const forward = scenario.camera.getWorldDirection(new Vector3());
      scenario.controls.update(0.25);
      expect(
        scenario.camera.position.clone().sub(before).distanceTo(forward),
      ).toBeLessThan(1e-8);
      expect(scenario.controls.autoForward).toBe(true);
    },
  );

  integrationTest.for(["pipeline", "gain", "native speed", "height"] as const)(
    "uses effective retreat after %s inversion",
    (inversion, { cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(cleanup, {
        moveSpeed: inversion === "gain" ? -1 : 1,
        moveStick:
          inversion === "pipeline"
            ? { pipeline: gamepadStickPipeline().invert("y") }
            : {},
      });
      if (inversion === "native speed") {
        scenario.controls.movementSpeed = -4;
      }
      if (inversion === "height") {
        scenario.camera.position.y = 1;
        scenario.controls.heightSpeed = true;
        scenario.controls.heightCoef = -8;
      }
      gamepadPolling.publishFrame([0, { axes: [0, -0.5, 0, 0] }]);
      const before = scenario.camera.position.z;
      scenario.wrapper.update(0.25);
      scenario.controls.update(0.25);
      expect(scenario.camera.position.z - before).toBeCloseTo(0.5);
    },
  );

  integrationTest(
    "normalizes combined retreat and applies look only after movement",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(cleanup, {
        moveStick: {
          pipeline: gamepadStickPipeline().transform(() =>
            Object.freeze({ x: 2, y: 2 }),
          ),
        },
      });
      gamepadPolling.publishFrame([
        0,
        { axes: [0, 0, 0.5, -0.25], buttons: createGamepadButtons([6, true]) },
      ]);
      const before = scenario.camera.position.clone();
      const quaternion = scenario.camera.quaternion.clone();
      scenario.wrapper.update(0.25);
      const afterWrapper = pose(scenario.camera);
      scenario.controls.update(0.25);
      expect(
        scenario.camera.position
          .clone()
          .sub(before)
          .distanceTo(new Vector3(2 / 3, 1 / 3, 2 / 3)),
      ).toBeLessThan(1e-8);
      expect(scenario.camera.quaternion.angleTo(quaternion)).toBeGreaterThan(
        0.1,
      );
      expectPose(scenario.camera, afterWrapper);
    },
  );

  integrationTest.for([
    { keys: [], expected: [0, 0, 0] },
    { keys: ["KeyW"], expected: [0, 0, -1] },
    { keys: ["KeyS"], expected: [0, 0, 1] },
    { keys: ["KeyW", "KeyS"], expected: [0, 0, 0] },
    { keys: ["KeyD", "KeyR"], expected: [Math.SQRT1_2, Math.SQRT1_2, 0] },
  ])(
    "preserves keyboard input $keys and release between updates",
    ({ keys, expected }, { cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(cleanup);
      cleanup.add("listener", () => {
        for (const code of keys) {
          window.dispatchEvent(new KeyboardEvent("keyup", { code }));
        }
      });
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      for (const code of keys) {
        window.dispatchEvent(new KeyboardEvent("keydown", { code }));
      }
      const before = scenario.camera.position.clone();
      scenario.controls.update(0.25);
      expect(
        scenario.camera.position
          .clone()
          .sub(before)
          .distanceTo(new Vector3(...expected)),
      ).toBeLessThan(1e-8);
      scenario.wrapper.update(0.25);
      for (const code of keys) {
        window.dispatchEvent(new KeyboardEvent("keyup", { code }));
      }
      const afterRelease = pose(scenario.camera);
      scenario.controls.update(0.25);
      expectPose(scenario.camera, afterRelease);
      scenario.controls.update(0.25);
      expect(scenario.camera.position.z - afterRelease.position.z).toBeCloseTo(
        -1,
      );
    },
  );

  integrationTest.for([0, 2])(
    "preserves pointer button %s along the look direction",
    (button, { cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(
        cleanup,
        {},
        { lat: 45, lon: 180 },
      );
      vi.spyOn(scenario.element, "setPointerCapture").mockImplementation(
        () => {},
      );
      vi.spyOn(scenario.element, "releasePointerCapture").mockImplementation(
        () => {},
      );
      const pointer = (type: string) =>
        scenario.element.dispatchEvent(
          new PointerEvent(type, {
            button,
            pointerId: 1,
            pointerType: "mouse",
            bubbles: true,
          }),
        );
      cleanup.add("listener", () => {
        pointer("pointerup");
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyS" }));
      });
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      pointer("pointerdown");
      const before = scenario.camera.position.clone();
      const pointerMovement = scenario.camera
        .getWorldDirection(new Vector3())
        .multiplyScalar(button === 0 ? 1 : -1);
      scenario.controls.update(0.25);
      expect(
        scenario.camera.position
          .clone()
          .sub(before)
          .distanceTo(pointerMovement),
      ).toBeLessThan(1e-8);
      // Releasing the keyboard must not clear a pointer contribution already held.
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyS" }));
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyS" }));
      scenario.wrapper.update(0.25);
      const held = scenario.camera.position.clone();
      scenario.controls.update(0.25);
      expect(
        scenario.camera.position.clone().sub(held).distanceTo(pointerMovement),
      ).toBeLessThan(1e-8);
      scenario.wrapper.update(0.25);
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyS" }));
      pointer("pointerup");
      const released = scenario.camera.position.clone();
      scenario.controls.update(0.25);
      expect(
        scenario.camera.position
          .clone()
          .sub(released)
          .distanceTo(new Vector3(0, 0, 1)),
      ).toBeLessThan(1e-8);
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyS" }));
      scenario.wrapper.update(0.25);
      const neutral = pose(scenario.camera);
      scenario.controls.update(0.25);
      expectPose(scenario.camera, neutral);
    },
  );

  integrationTest(
    "preserves native inertia when removing and restoring the automatic target",
    ({ cleanup, gamepadPolling }) => {
      const reference = createFirstPersonMovementScenario(cleanup, {
        lat: 45,
        lon: 90,
      });
      const scenario = createFirstPersonAutoForwardScenario(
        cleanup,
        {},
        { lat: 45, lon: 90 },
      );
      reference.controls.dampingFactor = 0.1;
      scenario.controls.dampingFactor = 0.1;
      const backward = new Vector3(-1, 0, 0);
      let retreatSpeed = 0;
      const axes = [
        0,
        0,
        0,
        0,
        0,
        0.25,
        0.5,
        1,
        1,
        ...Array<number>(68).fill(0),
      ];
      for (const [step, axis] of axes.entries()) {
        retreatSpeed += (axis * 4 - retreatSpeed) * 0.1;
        const neutralFrames = step - 8;
        if (neutralFrames >= 66) {
          retreatSpeed = 0;
        }
        reference.controls.autoForward = retreatSpeed === 0;
        const beforeReference = reference.camera.position.clone();
        reference.controls.update(0.25);
        const expected = reference.camera.position
          .clone()
          .sub(beforeReference)
          .addScaledVector(backward, retreatSpeed * 0.25);
        const before = scenario.camera.position.clone();
        gamepadPolling.publishFrame([0, { axes: [0, axis, 0, 0] }]);
        scenario.wrapper.update(0.25);
        scenario.controls.update(0.25);
        expect(
          scenario.camera.position.clone().sub(before).distanceTo(expected),
        ).toBeLessThan(1e-8);
        expect(
          scenario.camera.quaternion.angleTo(reference.camera.quaternion),
        ).toBeLessThan(1e-7);
        expect(scenario.controls.autoForward).toBe(true);
      }
    },
  );

  integrationTest.for([
    "pause without update",
    "pause with update",
    "native disable",
    "disconnect event",
    "disconnect polling",
    "dispose",
    "replace object",
    "neutral",
    "zero wrapper delta",
    "zero native delta",
  ] as const)(
    "releases pending suppression on %s",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(cleanup);
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      if (action === "pause without update" || action === "pause with update") {
        scenario.wrapper.enabled = false;
        if (action === "pause with update") {
          scenario.wrapper.update(0.25);
        }
      } else if (action === "native disable") {
        scenario.controls.enabled = false;
      } else if (action === "disconnect event") {
        dispatchGamepadEvent("gamepaddisconnected", createGamepad(0));
      } else if (action === "disconnect polling") {
        gamepadPolling.publishFrame();
        scenario.wrapper.update(0.25);
      } else if (action === "dispose") {
        scenario.wrapper.dispose();
        scenario.wrapper.dispose();
      } else if (action === "replace object") {
        scenario.controls.object = new PerspectiveCamera();
      } else if (action === "neutral") {
        gamepadPolling.publishFrame([0]);
        scenario.wrapper.update(0.25);
      } else if (action === "zero wrapper delta") {
        gamepadPolling.publishFrame([0, { axes: [0, 1, 0, 0] }]);
        scenario.wrapper.update(0);
      }
      const object = scenario.controls.object;
      const before = object.position.z;
      scenario.controls.update(action === "zero native delta" ? 0 : 0.25);
      expect(object.position.z - before).toBeCloseTo(
        action === "native disable" || action === "zero native delta" ? 0 : -1,
      );
      scenario.controls.enabled = true;
      const next = object.position.z;
      scenario.controls.update(0.25);
      expect(object.position.z - next).toBeCloseTo(-1);
    },
  );

  integrationTest.for([false, true])(
    "respects external autoForward=%s between updates",
    (value, { cleanup, gamepadPolling }) => {
      const scenario = createFirstPersonAutoForwardScenario(cleanup);
      scenario.controls.autoForward = !value;
      gamepadPolling.publishFrame([0, { axes: [0, 0.5, 0, 0] }]);
      scenario.wrapper.update(0.25);
      scenario.controls.autoForward = value;
      const before = pose(scenario.camera);
      scenario.controls.update(0.25);
      expectPose(scenario.camera, before);
      expect(scenario.controls.autoForward).toBe(value);
      scenario.controls.update(0.25);
      expect(scenario.camera.position.z - before.position.z).toBeCloseTo(
        value ? -1 : 0,
      );
    },
  );

  integrationTest.for([false, true])(
    "isolates slots 0/3 with reversed order %s",
    (reverse, { cleanup, gamepadPolling }) => {
      const first = createFirstPersonAutoForwardScenario(cleanup, {
        gamepadIndex: 0,
      });
      const second = createFirstPersonAutoForwardScenario(cleanup, {
        gamepadIndex: 3,
      });
      second.controls.movementSpeed = 2;
      const scenarios = reverse ? [second, first] : [first, second];
      for (const [a, b] of [
        [0.5, 0],
        [0, 1],
        [0, 0],
      ]) {
        gamepadPolling.publishFrame(
          [0, { axes: [0, a, 0, 0] }],
          [3, { axes: [0, b, 0, 0] }],
        );
        const before = [first.camera.position.z, second.camera.position.z];
        for (const scenario of scenarios) {
          scenario.wrapper.update(0.25);
          scenario.controls.update(0.25);
        }
        expect(first.camera.position.z - before[0]).toBeCloseTo(a > 0 ? a : -1);
        expect(second.camera.position.z - before[1]).toBeCloseTo(
          b > 0 ? b * 0.5 : -0.5,
        );
      }
      first.wrapper.dispose();
      first.controls.autoForward = false;
      gamepadPolling.publishFrame([0], [3, { axes: [0, 0.5, 0, 0] }]);
      const before = [first.camera.position.z, second.camera.position.z];
      for (const scenario of scenarios) {
        scenario.wrapper.update(0.25);
        scenario.controls.update(0.25);
      }
      expect(first.camera.position.z).toBeCloseTo(before[0]);
      expect(second.camera.position.z - before[1]).toBeCloseTo(0.25);
    },
  );
});

describe("FirstPerson movement frame", () => {
  const actions = [
    {
      name: "forward",
      code: "KeyW",
      input: (strength: number) => ({ axes: [0, -strength, 0, 0] }),
    },
    {
      name: "backward",
      code: "KeyS",
      input: (strength: number) => ({ axes: [0, strength, 0, 0] }),
    },
    {
      name: "left",
      code: "KeyA",
      input: (strength: number) => ({ axes: [-strength, 0, 0, 0] }),
    },
    {
      name: "right",
      code: "KeyD",
      input: (strength: number) => ({ axes: [strength, 0, 0, 0] }),
    },
    {
      name: "up",
      code: "KeyR",
      input: (strength: number) => ({
        buttons: createGamepadButtons([6, false, strength]),
      }),
    },
    {
      name: "down",
      code: "KeyF",
      input: (strength: number) => ({
        buttons: createGamepadButtons([7, false, strength]),
      }),
    },
  ];
  const orientations = [
    { lat: 45, lon: 180, roll: 0 },
    { lat: -45, lon: 90, roll: 30 },
    { lat: 85, lon: 225, roll: 0 },
    { lat: -85, lon: -45, roll: -30 },
  ];
  const cases = orientations.flatMap((orientation) =>
    actions.map((action) => ({ ...orientation, ...action })),
  );

  integrationTest.for(cases)(
    "FirstPerson $name at pitch $lat, yaw $lon and roll $roll matches keyboard movement",
    ({ lat, lon, roll, code, input }, { cleanup, gamepadPolling }) => {
      const reference = createFirstPersonMovementScenario(cleanup, {
        lat,
        lon,
        roll,
      });
      const keyboardMovement = readFirstPersonKeyboardMovement(
        reference.controls,
        code,
      );
      const actual = createFirstPersonMovementScenario(cleanup, {
        lat,
        lon,
        roll,
      });
      const initialQuaternion = actual.camera.quaternion.clone();
      const wrapper = new GamepadFirstPersonControls(actual.controls);
      cleanup.add("wrapper", () => wrapper.dispose());
      const frame = createFrameDriver(
        gamepadPolling,
        actual.syncMatrices,
        wrapper,
        (dt) => actual.controls.update(dt),
      );
      frame([[0]], 0.25);
      for (const strength of [0.25, 0.5, 1]) {
        // The native neutral update removes roll; restore the initial pose
        // before movement to prove that roll cannot tilt the gamepad axes.
        actual.camera.quaternion.copy(initialQuaternion);
        const position = actual.camera.position.clone();
        frame([[0, input(strength)]], 0.25);
        expect(
          actual.camera.position
            .clone()
            .sub(position)
            .distanceTo(keyboardMovement.clone().multiplyScalar(strength)),
        ).toBeLessThan(1e-8);
        expect(
          actual.camera.quaternion.angleTo(reference.camera.quaternion),
        ).toBeLessThan(1e-7);
      }
      const final = pose(actual.camera);
      frame([[0]], 0.25);
      expectPose(actual.camera, final);
    },
  );

  const combinedActions = [
    {
      name: "forward and right",
      codes: ["KeyW", "KeyD"],
      x: 1,
      y: -1,
      climb: 0,
    },
    { name: "forward and up", codes: ["KeyW", "KeyR"], x: 0, y: -1, climb: 1 },
    {
      name: "forward, right and up",
      codes: ["KeyW", "KeyD", "KeyR"],
      x: 1,
      y: -1,
      climb: 1,
    },
    {
      name: "backward, left and down",
      codes: ["KeyS", "KeyA", "KeyF"],
      x: -1,
      y: 1,
      climb: -1,
    },
  ];
  integrationTest.for(
    orientations.flatMap((orientation) =>
      combinedActions.map((action) => ({ ...orientation, ...action })),
    ),
  )(
    "FirstPerson combined $name at pitch $lat, yaw $lon and roll $roll matches normalized keyboard movement",
    ({ lat, lon, roll, codes, x, y, climb }, { cleanup, gamepadPolling }) => {
      const reference = createFirstPersonMovementScenario(cleanup, {
        lat,
        lon,
        roll,
      });
      const keyboardMovement = readFirstPersonKeyboardMovement(
        reference.controls,
        codes,
      );
      const actual = createFirstPersonMovementScenario(cleanup, {
        lat,
        lon,
        roll,
      });
      const initialQuaternion = actual.camera.quaternion.clone();
      const wrapper = new GamepadFirstPersonControls(actual.controls);
      cleanup.add("wrapper", () => wrapper.dispose());
      const frame = createFrameDriver(
        gamepadPolling,
        actual.syncMatrices,
        wrapper,
        (dt) => actual.controls.update(dt),
      );
      frame([[0]], 0.25);
      actual.camera.quaternion.copy(initialQuaternion);
      const position = actual.camera.position.clone();
      frame(
        [
          [
            0,
            {
              axes: [x, y, 0, 0],
              buttons: createGamepadButtons(
                [6, false, Math.max(climb, 0)],
                [7, false, Math.max(-climb, 0)],
              ),
            },
          ],
        ],
        0.25,
      );
      expect(
        actual.camera.position
          .clone()
          .sub(position)
          .distanceTo(keyboardMovement),
      ).toBeLessThan(1e-8);
      expect(
        actual.camera.quaternion.angleTo(reference.camera.quaternion),
      ).toBeLessThan(1e-7);
      const final = pose(actual.camera);
      frame([[0]], 0.25);
      expectPose(actual.camera, final);
    },
  );

  integrationTest(
    "FirstPerson normalizes only gamepad movement and keeps native keyboard input additive",
    ({ cleanup, gamepadPolling }) => {
      const orientation = { lat: 45, lon: 135 };
      const keyboardReference = createFirstPersonMovementScenario(
        cleanup,
        orientation,
      );
      const keyboardMovement = readFirstPersonKeyboardMovement(
        keyboardReference.controls,
        "KeyW",
      );
      const gamepadReference = createFirstPersonMovementScenario(
        cleanup,
        orientation,
      );
      const gamepadMovement = readFirstPersonKeyboardMovement(
        gamepadReference.controls,
        ["KeyW", "KeyD", "KeyR"],
      );
      const actual = createFirstPersonMovementScenario(cleanup, orientation);
      const wrapper = new GamepadFirstPersonControls(actual.controls, {
        moveSpeed: 2,
      });
      cleanup.add("wrapper", () => wrapper.dispose());
      const frame = createFrameDriver(
        gamepadPolling,
        actual.syncMatrices,
        wrapper,
        (dt) => actual.controls.update(dt),
      );
      frame([[0]], 0.25);
      const expectedPosition = actual.camera.position
        .clone()
        .add(gamepadMovement.multiplyScalar(2))
        .add(keyboardMovement);
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
      try {
        frame(
          [
            [
              0,
              {
                axes: [1, -1, 0, 0],
                buttons: createGamepadButtons([6, false, 1]),
              },
            ],
          ],
          0.25,
        );
        expect(
          actual.camera.position.distanceTo(expectedPosition),
        ).toBeLessThan(1e-8);
        for (const state of ["neutral", "pause", "dispose"] as const) {
          if (state === "pause") {
            wrapper.enabled = false;
          } else if (state === "dispose") {
            wrapper.dispose();
          }
          frame([[0]], 0.25);
          expectedPosition.add(keyboardMovement);
          expect(
            actual.camera.position.distanceTo(expectedPosition),
          ).toBeLessThan(1e-8);
        }
      } finally {
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW" }));
      }
      const final = pose(actual.camera);
      frame([[0]], 0.25);
      expectPose(actual.camera, final);
    },
  );

  integrationTest.for([false, true])(
    "FirstPerson isolates normalized movement and lifecycle with reversed update order %s",
    (reverse, { cleanup, gamepadPolling }) => {
      const a = createFirstPersonMovementScenario(cleanup, {
        lat: 45,
        lon: 180,
      });
      const b = createFirstPersonMovementScenario(cleanup, {
        lat: -45,
        lon: 180,
      });
      const wrapperA = new GamepadFirstPersonControls(a.controls, {
        gamepadIndex: 0,
      });
      cleanup.add("wrapper", () => wrapperA.dispose());
      const wrapperB = new GamepadFirstPersonControls(b.controls, {
        gamepadIndex: 3,
        moveSpeed: 2,
      });
      cleanup.add("wrapper", () => wrapperB.dispose());
      const order = reverse
        ? ([
            [b, wrapperB],
            [a, wrapperA],
          ] as const)
        : ([
            [a, wrapperA],
            [b, wrapperB],
          ] as const);
      const frame = (
        inputA: GamepadFixtureOptions = {},
        inputB: GamepadFixtureOptions = {},
      ): void => {
        gamepadPolling.publishFrame([0, inputA], [3, inputB]);
        a.syncMatrices();
        b.syncMatrices();
        for (const [scenario, wrapper] of order) {
          wrapper.update(0.25);
          scenario.controls.update(0.25);
          scenario.syncMatrices();
        }
      };
      frame();
      const inputA = {
        axes: [1, -1, 0, 0],
        buttons: createGamepadButtons([6, false, 1]),
      };
      const inputB = {
        axes: [-1, 1, 0, 0],
        buttons: createGamepadButtons([7, false, 1]),
      };
      const displacementA = new Vector3(1, 1, -1).multiplyScalar(
        1 / Math.sqrt(3),
      );
      const displacementB = new Vector3(-1, -1, 1).multiplyScalar(
        2 / Math.sqrt(3),
      );
      const expectedA = a.camera.position.clone().add(displacementA);
      const expectedB = b.camera.position.clone().add(displacementB);
      frame(inputA, inputB);
      expect(a.camera.position.distanceTo(expectedA)).toBeLessThan(1e-8);
      expect(b.camera.position.distanceTo(expectedB)).toBeLessThan(1e-8);
      for (const state of [
        "pause",
        "native disabled",
        "loss",
        "dispose",
      ] as const) {
        if (state === "pause") {
          wrapperA.enabled = false;
        } else if (state === "native disabled") {
          wrapperA.enabled = true;
          a.controls.enabled = false;
        } else if (state === "loss") {
          a.controls.enabled = true;
        } else {
          wrapperA.dispose();
        }
        frame(state === "loss" ? { connected: false } : inputA, inputB);
        expectedB.add(displacementB);
        expect(a.camera.position.distanceTo(expectedA)).toBeLessThan(1e-8);
        expect(b.camera.position.distanceTo(expectedB)).toBeLessThan(1e-8);
      }
    },
  );

  integrationTest.for([-1, 3, 7])(
    "FirstPerson uses the initial clamped height %i for forward speed before climbing",
    (height, { cleanup, gamepadPolling }) => {
      const createScenario = () => {
        const scenario = createFirstPersonMovementScenario(cleanup, {
          lat: 45,
          lon: 135,
          height,
        });
        scenario.controls.heightSpeed = true;
        scenario.controls.heightMin = 1;
        scenario.controls.heightMax = 5;
        scenario.controls.heightCoef = 3;
        return scenario;
      };
      const reference = createScenario();
      const keyboardMovement = readFirstPersonKeyboardMovement(
        reference.controls,
        "KeyW",
      );
      const actual = createScenario();
      const position = actual.camera.position.clone();
      const wrapper = new GamepadFirstPersonControls(actual.controls, {
        moveSpeed: 2,
      });
      cleanup.add("wrapper", () => wrapper.dispose());
      const frame = createFrameDriver(
        gamepadPolling,
        actual.syncMatrices,
        wrapper,
        (dt) => actual.controls.update(dt),
      );
      frame([[0]], 0.25);
      frame(
        [
          [
            0,
            {
              axes: [0, -0.5, 0, 0],
              buttons: createGamepadButtons([6, false, 1]),
            },
          ],
        ],
        0.25,
      );
      expect(
        actual.camera.position
          .clone()
          .sub(position)
          .distanceTo(
            keyboardMovement
              .add(new Vector3(0, 2, 0))
              .multiplyScalar(1 / Math.sqrt(1.25)),
          ),
      ).toBeLessThan(1e-8);
    },
  );

  integrationTest(
    "FirstPerson movement uses the yaw before look input across frames and then stops",
    ({ cleanup, gamepadPolling }) => {
      const actual = createFirstPersonMovementScenario(cleanup, {
        lat: 45,
        lon: 180,
      });
      const wrapper = new GamepadFirstPersonControls(actual.controls);
      cleanup.add("wrapper", () => wrapper.dispose());
      const frame = createFrameDriver(
        gamepadPolling,
        actual.syncMatrices,
        wrapper,
        (dt) => actual.controls.update(dt),
      );
      frame([[0]], 0.1);
      for (let index = 0; index < 3; index += 1) {
        const expectedPosition = actual.camera
          .getWorldDirection(new Vector3())
          .setY(0)
          .normalize()
          .multiplyScalar(0.2)
          .add(actual.camera.position);
        const quaternion = actual.camera.quaternion.clone();
        frame([[0, { axes: [0, -0.5, 0.5, 0.25] }]], 0.1);
        expect(
          actual.camera.position.distanceTo(expectedPosition),
        ).toBeLessThan(1e-8);
        expect(actual.camera.quaternion.angleTo(quaternion)).toBeGreaterThan(0);
      }
      const final = pose(actual.camera);
      frame([[0]], 0.1);
      expectPose(actual.camera, final);
    },
  );
});

describe("native input permissions", () => {
  for (const kind of ["orbit", "map"] as const) {
    integrationTest.for(["enableRotate", "enablePan", "enableZoom"] as const)(
      `${kind}: gates %s independently`,
      (flag, { cleanup, gamepadPolling }) => {
        const actual = createScenario(kind, cleanup, gamepadPolling);
        const reference = createScenario(kind, cleanup, gamepadPolling);
        const controls = actual.nativeControls as OrbitControls;
        const referenceControls = reference.nativeControls as OrbitControls;
        controls[flag] = false;
        const axes = [0.4, -0.3, 0.2, -0.1];
        const buttons = createGamepadButtons([7, true, 0.6]);
        actual.step({ axes, buttons });
        const allowedAxes = [...axes];
        if (flag !== "enableZoom") {
          const offset =
            (flag === "enableRotate") === (kind === "orbit") ? 0 : 2;
          allowedAxes[offset] = 0;
          allowedAxes[offset + 1] = 0;
        }
        reference.step({
          axes: allowedAxes,
          buttons: flag === "enableZoom" ? [] : buttons,
        });
        expectPose(actual.camera, pose(reference.camera));
        expect(
          controls.target.distanceTo(referenceControls.target),
        ).toBeLessThan(1e-8);
        expect(actual.camera.zoom).toBe(reference.camera.zoom);
        controls[flag] = true;
        actual.step({ axes, buttons });
        reference.step({ axes, buttons });
        expectPose(actual.camera, pose(reference.camera));
      },
    );
  }

  integrationTest.for([1, 2, 3, 4])(
    "Orbit stops subsequent operations when change %i disables the native control",
    (stopAt, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("orbit", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as OrbitControls;
      let changes = 0;
      let stoppedPose = scenario.initial;
      const listener = () => {
        changes++;
        if (changes === stopAt) {
          controls.enabled = false;
          stoppedPose = pose(scenario.camera);
        }
      };
      controls.addEventListener("change", listener);
      cleanup.add("listener", () =>
        controls.removeEventListener("change", listener),
      );
      scenario.step({
        axes: [0.4, -0.3, 0.2, -0.1],
        buttons: createGamepadButtons([6, true, 0.4], [7, true, 0.8]),
      });
      expect(changes).toBe(stopAt);
      expectPose(scenario.camera, stoppedPose);
    },
  );

  integrationTest.for(["pause", "dispose"] as const)(
    "Orbit stops subsequent operations when a change listener requests %s",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("orbit", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as OrbitControls;
      let changes = 0;
      const listener = () => {
        changes++;
        if (action === "pause") {
          scenario.wrapper.enabled = false;
        } else {
          scenario.wrapper.dispose();
        }
      };
      controls.addEventListener("change", listener);
      cleanup.add("listener", () =>
        controls.removeEventListener("change", listener),
      );
      scenario.step({
        axes: [0.4, -0.3, 0.2, -0.1],
        buttons: createGamepadButtons([7, true]),
      });
      expect(changes).toBe(1);
    },
  );

  integrationTest(
    "Orbit rechecks action permissions after change without blocking other actions",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("orbit", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as OrbitControls;
      const rotateUp = vi.spyOn(controls, "rotateUp");
      const pan = vi.spyOn(controls, "pan");
      const listener = () => {
        controls.enableRotate = false;
        controls.enableZoom = false;
      };
      controls.addEventListener("change", listener);
      cleanup.add("listener", () =>
        controls.removeEventListener("change", listener),
      );
      scenario.step({
        axes: [0.4, -0.3, 0.2, -0.1],
        buttons: createGamepadButtons([7, true]),
      });
      expect(rotateUp).not.toHaveBeenCalled();
      expect(pan).toHaveBeenCalledOnce();
      expect(controls.target.length()).toBeGreaterThan(0);
      expect(controls.getDistance()).toBeCloseTo(10);
    },
  );

  integrationTest(
    "Trackball preserves native wheel input while zoom is blocked and after re-enabling",
    ({ cleanup, gamepadPolling }) => {
      const actual = createScenario("trackball", cleanup, gamepadPolling);
      const reference = createScenario("trackball", cleanup, gamepadPolling);
      const controls = actual.nativeControls as TrackballControls;
      const referenceControls = reference.nativeControls as TrackballControls;
      reference.wrapper.dispose();
      for (const scenario of [actual, reference]) {
        const native = scenario.nativeControls as TrackballControls;
        native.staticMoving = false;
        scenario.element.dispatchEvent(
          new WheelEvent("wheel", { deltaY: 100, cancelable: true }),
        );
        native.noZoom = true;
      }
      actual.step({ buttons: createGamepadButtons([7, true, 0.8]) });
      referenceControls.update();
      expectPose(actual.camera, pose(reference.camera));
      controls.noZoom = false;
      referenceControls.noZoom = false;
      for (let i = 0; i < 4; i++) {
        actual.step();
        referenceControls.update();
        expectPose(actual.camera, pose(reference.camera));
      }
      expect(
        actual.camera.position.distanceTo(actual.initial.position),
      ).toBeGreaterThan(0.01);
    },
  );

  integrationTest.for(["native disabled", "disconnect", "dispose"] as const)(
    "Transform preserves a pointer drag during %s without owning a session",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformWithSnapshots;
      controls.axis = "Y";
      scenario.syncMatrices();
      controls.pointerDown(transformPointer(0, 0));
      expect(controls.dragging).toBe(true);
      const start = controls.pointStart.clone();
      const up = vi.fn();
      controls.addEventListener("mouseUp", up);
      cleanup.add("listener", () =>
        controls.removeEventListener("mouseUp", up),
      );
      if (action === "native disabled") {
        controls.enabled = false;
        scenario.step({
          axes: [0.5, 0, 0, 0],
          buttons: createGamepadButtons([1, true], [3, true], [9, true]),
        });
      } else if (action === "disconnect") {
        dispatchGamepadEvent("gamepaddisconnected", createGamepad(3));
      } else {
        scenario.wrapper.dispose();
      }
      expect(controls.axis).toBe("Y");
      expect(controls.mode).toBe("translate");
      expect(controls.space).toBe("world");
      expect(controls.dragging).toBe(true);
      expect(controls.pointStart).toEqual(start);
      expect(up).not.toHaveBeenCalled();
      controls.enabled = true;
      controls.pointerMove(transformPointer(0.2, -1));
      expect(scenario.mesh.position.y).toBeGreaterThan(0);
      expect(scenario.mesh.position.x).toBe(0);
      controls.pointerUp(transformPointer(0.2, 0));
    },
  );

  integrationTest.for(["disable", "pause", "dispose"] as const)(
    "Transform stops before movement when mouseDown requests %s",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      const events: string[] = [];
      const down = () => {
        events.push("down");
        if (action === "disable") {
          controls.enabled = false;
        } else if (action === "pause") {
          scenario.wrapper.enabled = false;
        } else {
          scenario.wrapper.dispose();
        }
      };
      const up = () => events.push("up");
      controls.addEventListener("mouseDown", down);
      controls.addEventListener("mouseUp", up);
      cleanup.add("listener", () => {
        controls.removeEventListener("mouseDown", down);
        controls.removeEventListener("mouseUp", up);
      });
      scenario.step(scenario.active);
      expectPose(scenario.mesh, scenario.initial);
      expect(events).toEqual(action === "pause" ? ["down"] : ["down", "up"]);
      scenario.wrapper.dispose();
      expect(events).toEqual(["down", "up"]);
    },
  );

  integrationTest.for(["transform", "drag", "arcball"] as const)(
    "%s consumes blocked button presses without replay after re-enabling",
    (kind, { cleanup, gamepadPolling }) => {
      const scenario = createScenario(kind, cleanup, gamepadPolling);
      const controls = scenario.nativeControls;
      const button = kind === "transform" ? 1 : 0;
      const observed =
        kind === "transform"
          ? vi.spyOn(controls as TransformControls, "setMode")
          : kind === "arcball"
            ? vi.spyOn(controls as ArcballWithFocus, "focus")
            : vi.spyOn(controls as DragControls, "dispatchEvent");
      controls.enabled = false;
      const input = { buttons: createGamepadButtons([button, true]) };
      scenario.step(input);
      controls.enabled = true;
      observed.mockClear();
      scenario.step(input);
      if (kind === "drag") {
        expect(
          observed.mock.calls.some(
            ([event]) =>
              typeof event === "object" &&
              event !== null &&
              "type" in event &&
              event.type === "dragstart",
          ),
        ).toBe(false);
      } else {
        expect(observed).not.toHaveBeenCalled();
      }
      scenario.step();
      observed.mockClear();
      scenario.step(input);
      expect(observed).toHaveBeenCalled();
    },
  );

  integrationTest.for(["disable", "pause", "dispose"] as const)(
    "Arcball revalidates input after start requests %s",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("arcball", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as ArcballControls;
      const events: string[] = [];
      const start = () => {
        events.push("start");
        if (action === "disable") {
          controls.enabled = false;
        } else if (action === "pause") {
          scenario.wrapper.enabled = false;
        } else {
          scenario.wrapper.dispose();
        }
      };
      const end = () => events.push("end");
      controls.addEventListener("start", start);
      controls.addEventListener("end", end);
      cleanup.add("listener", () => {
        controls.removeEventListener("start", start);
        controls.removeEventListener("end", end);
      });
      scenario.step(scenario.active);
      expectPose(scenario.camera, scenario.initial);
      expect(events).toEqual(action === "pause" ? ["start"] : ["start", "end"]);
      scenario.wrapper.dispose();
      scenario.wrapper.dispose();
      expect(events).toEqual(["start", "end"]);
    },
  );

  integrationTest.for(["event", "polling", "dispose"] as const)(
    "Arcball ends an owned interaction once on %s",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("arcball", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as ArcballControls;
      const events: string[] = [];
      const start = () => events.push("start");
      const end = () => {
        events.push("end");
        scenario.wrapper.dispose();
      };
      controls.addEventListener("start", start);
      controls.addEventListener("end", end);
      cleanup.add("listener", () => {
        controls.removeEventListener("start", start);
        controls.removeEventListener("end", end);
      });
      scenario.step(scenario.active);
      if (action === "event") {
        scenario.wrapper.enabled = false;
        dispatchGamepadEvent("gamepaddisconnected", createGamepad(3));
      } else if (action === "polling") {
        gamepadPolling.publishFrame();
        scenario.wrapper.update(delta);
      } else {
        scenario.wrapper.dispose();
      }
      scenario.wrapper.dispose();
      expect(events).toEqual(["start", "end"]);
    },
  );

  integrationTest.for(["disable", "pause", "dispose"] as const)(
    "Drag does not acquire a selection after hoveron requests %s",
    (action, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("drag", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as DragControls;
      // Clear the hover established by the neutral adoption frame.
      scenario.mesh.position.x = 100;
      scenario.step();
      scenario.mesh.position.x = 0;
      const stop = () => {
        if (action === "disable") {
          controls.enabled = false;
        } else if (action === "pause") {
          scenario.wrapper.enabled = false;
        } else {
          scenario.wrapper.dispose();
        }
      };
      const start = vi.fn();
      controls.addEventListener("hoveron", stop);
      controls.addEventListener("dragstart", start);
      cleanup.add("listener", () => {
        controls.removeEventListener("hoveron", stop);
        controls.removeEventListener("dragstart", start);
      });
      scenario.step({ buttons: createGamepadButtons([0, true]) });
      expect(start).not.toHaveBeenCalled();
      expectPose(scenario.mesh, scenario.initial);
    },
  );
});

describe("Drag hover on button drop", () => {
  const grabGroup = (cleanup: Cleanup, polling: GamepadPollingFixture) => {
    const { camera, element, mesh, scene, syncMatrices } =
      createThreeEnvironment(cleanup);
    const group = new Group();
    scene.add(group);
    group.add(mesh);
    const native = new DragControls([group], camera, element);
    cleanup.add("native", () => native.dispose());
    native.transformGroup = true;
    const wrapper = new GamepadDragControls(native);
    cleanup.add("wrapper", () => wrapper.dispose());
    const events = collectEvents<
      DragControlsEventMap,
      keyof DragControlsEventMap,
      string
    >(
      cleanup,
      native,
      ["hoveron", "dragstart", "drag", "dragend", "hoveroff"],
      "drag",
      (event) => event.object.uuid,
    );
    const on = (type: "dragend" | "hoveroff", listener: () => void) => {
      native.addEventListener(type, listener);
      cleanup.add("listener", () => native.removeEventListener(type, listener));
    };
    const frame = createFrameDriver(polling, syncMatrices, wrapper);
    const holdSelect = () =>
      frame([[0, { buttons: createGamepadButtons([0, true]) }]]);
    frame([[0]]);
    holdSelect();
    frame([[0]]);
    const hoverOn = { type: "hoveron", source: "drag", data: mesh.uuid };
    const dropped = [
      hoverOn,
      { type: "dragstart", source: "drag", data: group.uuid },
      { type: "dragend", source: "drag", data: group.uuid },
    ];
    const cleared = [
      ...dropped,
      { type: "hoveroff", source: "drag", data: mesh.uuid },
    ];
    return {
      native,
      wrapper,
      on,
      holdSelect,
      events,
      hoverOn,
      dropped,
      cleared,
    };
  };

  integrationTest(
    "restores hover on the child without grabbing again after dragend disables DragControls",
    ({ cleanup, gamepadPolling }) => {
      const drag = grabGroup(cleanup, gamepadPolling);
      drag.on("dragend", () => {
        drag.native.enabled = false;
      });
      drag.holdSelect();
      expect(drag.events).toEqual(drag.cleared);
      drag.native.enabled = true;
      drag.holdSelect();
      expect(drag.events).toEqual([...drag.cleared, drag.hoverOn]);
    },
  );

  integrationTest.for(["pause", "disable and re-enable"] as const)(
    "keeps hover when dragend requests %s",
    (action, { cleanup, gamepadPolling }) => {
      const drag = grabGroup(cleanup, gamepadPolling);
      drag.on("dragend", () => {
        if (action === "pause") {
          drag.wrapper.enabled = false;
        } else {
          drag.native.enabled = false;
          drag.native.enabled = true;
        }
      });
      drag.holdSelect();
      drag.wrapper.enabled = true;
      drag.holdSelect();
      expect(drag.events).toEqual(drag.dropped);
    },
  );

  integrationTest.for([
    "dispose",
    "disconnect",
    "dispose on hoveroff",
  ] as const)(
    "clears hover exactly once when dragend triggers %s",
    (action, { cleanup, gamepadPolling }) => {
      const drag = grabGroup(cleanup, gamepadPolling);
      if (action === "dispose on hoveroff") {
        drag.on("dragend", () => {
          drag.native.enabled = false;
        });
        drag.on("hoveroff", () => drag.wrapper.dispose());
      } else if (action === "disconnect") {
        drag.on("dragend", () =>
          dispatchGamepadEvent("gamepaddisconnected", createGamepad(0)),
        );
      } else {
        drag.on("dragend", () => drag.wrapper.dispose());
      }
      drag.holdSelect();
      expect(drag.wrapper.gamepad).toBeNull();
      expect(drag.events).toEqual(drag.cleared);
    },
  );
});

describe("permission transitions and native state", () => {
  integrationTest.for([
    "mouseUp",
    "dragging-changed",
    "reentrant-dispose",
  ] as const)(
    "Transform preserves pointer acquisition from a %s listener during cleanup",
    (trigger, { cleanup, gamepadPolling }) => {
      const event = trigger === "reentrant-dispose" ? "mouseUp" : trigger;
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      scenario.step(scenario.active);
      const takeOver = () => {
        controls.removeEventListener(event, takeOver);
        if (trigger === "reentrant-dispose") {
          scenario.wrapper.dispose();
        }
        controls.dragging = false;
        controls.axis = "Y";
        scenario.syncMatrices();
        controls.pointerDown(transformPointer(0, 0));
      };
      controls.addEventListener(event, takeOver);
      cleanup.add("listener", () =>
        controls.removeEventListener(event, takeOver),
      );
      scenario.wrapper.dispose();
      expect(controls.axis).toBe("Y");
      expect(controls.dragging).toBe(true);
      const before = pose(scenario.mesh);
      controls.pointerMove(transformPointer(0.2, -1));
      expect(scenario.mesh.position.y).toBeGreaterThan(before.position.y);
      expect(scenario.mesh.position.x).toBeCloseTo(before.position.x);
      controls.pointerUp(transformPointer(0.2, 0));
    },
  );

  integrationTest.for(["native disable", "axis-changed", "mouseUp"] as const)(
    "Transform requires neutral input after pointer takeover during %s",
    (trigger, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      const held = { axes: [1, trigger === "mouseUp" ? -1 : 0, 0, 0] };
      const startPointer = () => {
        scenario.syncMatrices();
        controls.pointerDown(transformPointer(0, 0));
      };
      if (trigger === "native disable") {
        controls.axis = "X";
        startPointer();
        controls.enabled = false;
        scenario.step(held);
        controls.enabled = true;
      } else {
        if (trigger === "mouseUp") {
          scenario.step({ axes: [1, 0, 0, 0] });
          controls.showX = false;
        }
        const takeOver = () => {
          controls.removeEventListener(trigger, takeOver);
          if (trigger === "mouseUp") {
            controls.axis = "Y";
            controls.dragging = false;
          }
          startPointer();
        };
        controls.addEventListener(trigger, takeOver);
        cleanup.add("listener", () =>
          controls.removeEventListener(trigger, takeOver),
        );
        scenario.step(held);
      }
      expect(controls.axis).toBe(trigger === "mouseUp" ? "Y" : "X");
      expect(controls.dragging).toBe(true);
      controls.pointerUp(transformPointer(0, 0));
      const afterPointer = pose(scenario.mesh);
      const down = vi.fn();
      controls.addEventListener("mouseDown", down);
      cleanup.add("listener", () =>
        controls.removeEventListener("mouseDown", down),
      );

      scenario.step(held);
      scenario.step(held);
      expect(down).not.toHaveBeenCalled();
      expect(controls.dragging).toBe(false);
      expectPose(scenario.mesh, afterPointer);

      scenario.step();
      scenario.step(held);
      expect(down).toHaveBeenCalledOnce();
      expect(controls.dragging).toBe(true);
      expect(scenario.mesh.position).not.toEqual(afterPointer.position);
    },
  );

  integrationTest(
    "Transform does not observe stick input during a wrapper pause",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      controls.axis = "X";
      scenario.syncMatrices();
      controls.pointerDown(transformPointer(0, 0));
      scenario.wrapper.enabled = false;
      gamepadPolling.getGamepads.mockClear();
      scenario.step(scenario.active);
      expect(gamepadPolling.getGamepads).not.toHaveBeenCalled();
      controls.pointerUp(transformPointer(0, 0));
      scenario.wrapper.enabled = true;
      scenario.step(scenario.active);
      expect(controls.dragging).toBe(true);
      expectPose(scenario.mesh, scenario.expected);
    },
  );

  integrationTest.for([0, 0.01])(
    "Transform can acquire after observing neutral input (stick X = %s) during a pointer drag",
    (x, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      controls.axis = "Y";
      scenario.syncMatrices();
      controls.pointerDown(transformPointer(0, 0));
      scenario.step(scenario.active);
      scenario.step({ axes: [x, 0, 0, 0] });
      controls.pointerUp(transformPointer(0, 0));
      scenario.step(scenario.active);
      expect(controls.dragging).toBe(true);
      expect(scenario.mesh.position.x).toBeGreaterThan(0);
    },
  );

  integrationTest(
    "Arcball focus joins continuous movement and reconnection starts a new session",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("arcball", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as ArcballWithFocus;
      const focus = vi.spyOn(controls, "focus");
      const events: string[] = [];
      for (const type of ["start", "end"] as const) {
        const listener = () => events.push(type);
        controls.addEventListener(type, listener);
        cleanup.add("listener", () =>
          controls.removeEventListener(type, listener),
        );
      }
      scenario.step(scenario.active);
      scenario.step({
        ...scenario.active,
        buttons: createGamepadButtons([0, true]),
      });
      expect(focus).toHaveBeenCalledOnce();
      expect(events).toEqual(["start"]);
      dispatchGamepadEvent("gamepaddisconnected", createGamepad(3));
      expect(events).toEqual(["start", "end"]);
      scenario.step(scenario.active);
      scenario.step();
      expect(events).toEqual(["start", "end", "start", "end"]);
    },
  );

  integrationTest.for(["fly", "firstPerson"] as const)(
    "%s preserves keyboard movement across wrapper pause and native disable",
    (kind, { cleanup, gamepadPolling }) => {
      const actual = createScenario(kind, cleanup, gamepadPolling);
      const reference = createScenario(kind, cleanup, gamepadPolling);
      reference.wrapper.dispose();
      actual.wrapper.enabled = false;
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
      actual.step({ axes: [1, 1, 1, 1] });
      reference.step();
      expectPose(actual.camera, pose(reference.camera));
      expect(actual.camera.position.z).toBeLessThan(10);
      actual.wrapper.enabled = true;
      actual.nativeControls.enabled = false;
      reference.nativeControls.enabled = false;
      actual.step({ axes: [1, 1, 1, 1] });
      reference.step();
      expectPose(actual.camera, pose(reference.camera));
      actual.nativeControls.enabled = true;
      reference.nativeControls.enabled = true;
      actual.step();
      reference.step();
      expectPose(actual.camera, pose(reference.camera));
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW" }));
    },
  );

  integrationTest(
    "Orbit native damping survives blocked gamepad input",
    ({ cleanup, gamepadPolling }) => {
      const actual = createScenario("orbit", cleanup, gamepadPolling);
      const reference = createScenario("orbit", cleanup, gamepadPolling);
      reference.wrapper.dispose();
      for (const scenario of [actual, reference]) {
        const controls = scenario.nativeControls as OrbitControls;
        controls.enableDamping = true;
        controls.listenToKeyEvents(scenario.element);
        scenario.element.dispatchEvent(
          new KeyboardEvent("keydown", { code: "ArrowLeft", cancelable: true }),
        );
        controls.enabled = false;
      }
      const start = pose(actual.camera);
      for (let i = 0; i < 4; i++) {
        actual.step({
          axes: [0.6, 0.5, 0.4, 0.3],
          buttons: createGamepadButtons([7, true]),
        });
        reference.step();
        expectPose(actual.camera, pose(reference.camera));
      }
      expect(actual.camera.position.distanceTo(start.position)).toBeGreaterThan(
        0.01,
      );
    },
  );

  integrationTest.for(["noRotate", "noPan"] as const)(
    "Trackball preserves pointer state across %s without gamepad cleanup",
    (flag, { cleanup, gamepadPolling }) => {
      const actual = createScenario("trackball", cleanup, gamepadPolling);
      const reference = createScenario("trackball", cleanup, gamepadPolling);
      reference.wrapper.dispose();
      for (const scenario of [actual, reference]) {
        // Call Three.js' real mouse handlers with native event objects. The
        // pointer capture layer requires a hardware pointer and is irrelevant
        // to producing the native deltas and damping history under comparison.
        const controls = scenario.nativeControls as TrackballControls & {
          _onMouseDown(event: MouseEvent): void;
          _onMouseMove(event: MouseEvent): void;
          _onMouseUp(): void;
        };
        controls.staticMoving = false;
        controls._onMouseDown(
          new MouseEvent("mousedown", {
            button: flag === "noRotate" ? 0 : 2,
            clientX: 400,
            clientY: 300,
          }),
        );
        controls._onMouseMove(
          new MouseEvent("mousemove", { clientX: 460, clientY: 320 }),
        );
        controls.update();
        controls._onMouseUp();
        controls[flag] = true;
      }
      const start = pose(actual.camera);
      actual.step();
      reference.step();
      expectPose(actual.camera, pose(reference.camera));
      (actual.nativeControls as TrackballControls)[flag] = false;
      (reference.nativeControls as TrackballControls)[flag] = false;
      for (let i = 0; i < 4; i++) {
        actual.step();
        reference.step();
        expectPose(actual.camera, pose(reference.camera));
      }
      expect(actual.camera.position.distanceTo(start.position)).toBeGreaterThan(
        0.01,
      );
    },
  );

  integrationTest(
    "Transform ignores gamepad buttons and movement throughout a native pointer drag",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      controls.axis = "Y";
      scenario.syncMatrices();
      controls.pointerDown(transformPointer(0, 0));
      const held = {
        axes: [0.5, 0, 0, 0],
        buttons: createGamepadButtons(
          [0, true],
          [1, true],
          [3, true],
          [9, true],
        ),
      };
      scenario.step(held);
      expect(controls.axis).toBe("Y");
      expect(controls.mode).toBe("translate");
      expect(controls.space).toBe("world");
      expectPose(scenario.mesh, scenario.initial);
      controls.pointerMove(transformPointer(0.2, -1));
      expect(scenario.mesh.position.y).toBeGreaterThan(0);
      controls.pointerUp(transformPointer(0.2, 0));
      const afterPointer = pose(scenario.mesh);
      scenario.step(held);
      expectPose(scenario.mesh, afterPointer);
      expect(controls.dragging).toBe(false);
      expect(controls.mode).toBe("translate");
      expect(controls.space).toBe("world");
      scenario.step();
      scenario.step(scenario.active);
      expect(controls.dragging).toBe(true);
      expect(
        scenario.mesh.position.distanceTo(afterPointer.position),
      ).toBeGreaterThan(0);
    },
  );

  integrationTest(
    "Transform stops later buttons and axis writes when a mode listener disables input",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      controls.axis = "Y";
      const stop = () => {
        controls.enabled = false;
      };
      controls.addEventListener("mode-changed", stop);
      cleanup.add("listener", () =>
        controls.removeEventListener("mode-changed", stop),
      );
      scenario.step({
        axes: [0.5, 0, 0, 0],
        buttons: createGamepadButtons(
          [1, true],
          [2, true],
          [3, true],
          [15, true],
        ),
      });
      expect(controls.mode).toBe("rotate");
      expect(controls.space).toBe("world");
      expect(controls.axis).toBe("Y");
      expectPose(scenario.mesh, scenario.initial);
    },
  );

  integrationTest.for(["axis-changed", "dragging-changed"] as const)(
    "Transform stops acquisition when %s disables input before mouseDown",
    (event, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      controls.axis = null;
      const events: string[] = [];
      const stop = () => {
        controls.enabled = false;
      };
      const down = () => events.push("down");
      const up = () => events.push("up");
      controls.addEventListener(event, stop);
      controls.addEventListener("mouseDown", down);
      controls.addEventListener("mouseUp", up);
      cleanup.add("listener", () => {
        controls.removeEventListener(event, stop);
        controls.removeEventListener("mouseDown", down);
        controls.removeEventListener("mouseUp", up);
      });
      scenario.step(scenario.active);
      expectPose(scenario.mesh, scenario.initial);
      expect(controls.dragging).toBe(false);
      expect(events).toEqual([]);
    },
  );

  integrationTest.for([3, 12, 2, 0])(
    "Transform requires a fresh press for button %i observed while disabled",
    (button, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      const selection = () => ({
        mode: controls.mode,
        space: controls.space,
        axis: controls.axis,
      });
      controls.axis = "Z";
      const initial = selection();
      const input = { buttons: createGamepadButtons([button, true]) };
      controls.enabled = false;
      scenario.step(input);
      expect(selection()).toEqual(initial);
      controls.enabled = true;
      scenario.step(input);
      expect(selection()).toEqual(initial);
      scenario.step();
      scenario.step(input);
      expect(selection()).not.toEqual(initial);
    },
  );

  integrationTest(
    "Transform does not reset an owned transformation while native input is disabled",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      scenario.step(scenario.active);
      const before = pose(scenario.mesh);
      expect(before.position.x).toBeGreaterThan(0);
      controls.enabled = false;
      const reset = vi.spyOn(controls, "reset");
      scenario.step({ buttons: createGamepadButtons([9, true]) });
      expect(reset).not.toHaveBeenCalled();
      expectPose(scenario.mesh, before);
      expect(controls.dragging).toBe(false);
      controls.enabled = true;
      scenario.step({ buttons: createGamepadButtons([9, true]) });
      expect(reset).not.toHaveBeenCalled();
    },
  );

  integrationTest(
    "Transform pause in dragging-changed defers mouseDown until resume",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      const pause = () => {
        scenario.wrapper.enabled = false;
      };
      const down = vi.fn();
      controls.addEventListener("dragging-changed", pause);
      controls.addEventListener("mouseDown", down);
      cleanup.add("listener", () => {
        controls.removeEventListener("dragging-changed", pause);
        controls.removeEventListener("mouseDown", down);
      });
      scenario.step(scenario.active);
      expect(down).not.toHaveBeenCalled();
      expectPose(scenario.mesh, scenario.initial);
      expect(controls.dragging).toBe(true);
      scenario.wrapper.enabled = true;
      scenario.step(scenario.active);
      expect(down).toHaveBeenCalledOnce();
      expectPose(scenario.mesh, scenario.expected);
    },
  );

  integrationTest(
    "Transform stops movement when reset notifies a disabling listener",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      scenario.step(scenario.active);
      expect(scenario.mesh.position.x).toBeGreaterThan(0);
      const stop = () => {
        controls.enabled = false;
      };
      controls.addEventListener("objectChange", stop);
      cleanup.add("listener", () =>
        controls.removeEventListener("objectChange", stop),
      );
      scenario.step({
        ...scenario.active,
        buttons: createGamepadButtons([9, true]),
      });
      expectPose(scenario.mesh, scenario.initial);
      expect(controls.dragging).toBe(false);
    },
  );

  integrationTest.for([1, 3, 12, 5])(
    "Transform does not apply button %i after mouseUp disables input",
    (button, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("transform", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as TransformControls;
      scenario.step(scenario.active);
      const before = pose(scenario.mesh);
      const stop = () => {
        controls.enabled = false;
      };
      controls.addEventListener("mouseUp", stop);
      cleanup.add("listener", () =>
        controls.removeEventListener("mouseUp", stop),
      );
      scenario.step({
        ...scenario.active,
        buttons: createGamepadButtons([button, true]),
      });
      expect(controls.mode).toBe("translate");
      expect(controls.space).toBe("world");
      expect(controls.axis).toBe("X");
      expect(controls.dragging).toBe(false);
      expectPose(scenario.mesh, before);
    },
  );

  integrationTest.for(["transform", "drag", "arcball"] as const)(
    "%s observes native disable on resume and cleans up once",
    (kind, { cleanup, gamepadPolling }) => {
      const scenario = createScenario(kind, cleanup, gamepadPolling);
      scenario.prepareAction();
      scenario.step(scenario.active);
      const controls = scenario.nativeControls as Controls<{
        [type: string]: object;
      }>;
      const dispatch = vi.spyOn(controls, "dispatchEvent");
      const before = pose(scenario.object);
      scenario.wrapper.enabled = false;
      controls.enabled = false;
      dispatch.mockClear();
      scenario.step(scenario.active);
      expect(dispatch).not.toHaveBeenCalled();
      expectPose(scenario.object, before);
      scenario.wrapper.enabled = true;
      scenario.step(scenario.active);
      scenario.step(scenario.active);
      scenario.wrapper.dispose();
      const endType =
        kind === "transform" ? "mouseUp" : kind === "drag" ? "dragend" : "end";
      expect(
        dispatch.mock.calls.filter(([event]) => event.type === endType),
      ).toHaveLength(1);
      expectPose(scenario.object, before);
    },
  );

  integrationTest.for([
    "enableRotate",
    "enablePan",
    "enableZoom",
    "enableFocus",
  ] as const)(
    "Arcball respects %s changed in its start listener",
    (flag, { cleanup, gamepadPolling }) => {
      const scenario = createScenario("arcball", cleanup, gamepadPolling);
      const controls = scenario.nativeControls as ArcballWithFocus & {
        rotate(axis: Vector3, angle: number): unknown;
        pan(a: Vector3, b: Vector3): unknown;
        scale(size: number, point: Vector3): unknown;
        zRotate(point: Vector3, angle: number): unknown;
      };
      const method =
        flag === "enableRotate"
          ? "rotate"
          : flag === "enablePan"
            ? "pan"
            : flag === "enableZoom"
              ? "scale"
              : "focus";
      const operation = vi.spyOn(controls, method);
      const roll = vi.spyOn(controls, "zRotate");
      const stop = () => {
        controls[flag] = false;
      };
      controls.addEventListener("start", stop);
      cleanup.add("listener", () =>
        controls.removeEventListener("start", stop),
      );
      scenario.step({
        axes: [0.3, 0.2, 0.2, -0.1],
        buttons: createGamepadButtons([0, true], [4, true], [7, true, 0.6]),
      });
      expect(operation).not.toHaveBeenCalled();
      if (flag === "enableRotate") {
        expect(roll).not.toHaveBeenCalled();
      }
    },
  );
});

for (const kind of kinds) {
  describe(`${kind}: real Three.js contract`, () => {
    integrationTest(
      "blocks new native-disabled input while continuing to poll",
      ({ cleanup, gamepadPolling }) => {
        const scenario = createScenario(kind, cleanup, gamepadPolling);
        scenario.nativeControls.enabled = false;
        gamepadPolling.getGamepads.mockClear();
        scenario.step({
          axes: [0.5, -0.4, 0.3, -0.2],
          buttons: createGamepadButtons(
            [0, true],
            [1, true],
            [3, true],
            [6, true, 0.4],
            [7, true, 0.8],
          ),
        });
        expectPose(scenario.object, scenario.initial);
        expect(gamepadPolling.getGamepads).toHaveBeenCalledOnce();
        expect(scenario.wrapper.gamepad).toBe(gamepadPolling.gamepads[3]);
        if (scenario.nativeControls instanceof TransformControls) {
          expect(scenario.nativeControls.mode).toBe("translate");
          expect(scenario.nativeControls.space).toBe("world");
        }
      },
    );

    if (kind !== "drag") {
      integrationTest(
        "resumes held analog input without accumulating blocked frames",
        ({ cleanup, gamepadPolling }) => {
          const scenario = createScenario(kind, cleanup, gamepadPolling);
          scenario.nativeControls.enabled = false;
          for (let i = 0; i < 3; i++) {
            scenario.step(scenario.active);
          }
          expectPose(scenario.object, scenario.initial);
          scenario.nativeControls.enabled = true;
          scenario.step(scenario.active);
          expectPose(scenario.object, scenario.expected);
        },
      );
    }

    integrationTest(
      "keeps a neutral frame geometrically unchanged",
      ({ cleanup, gamepadPolling }) => {
        const scenario = createScenario(kind, cleanup, gamepadPolling);
        scenario.step();
        expectPose(scenario.object, scenario.initial);
        expect(scenario.events).toEqual([
          {
            type: "connected",
            source: kind,
            data: { index: 3, id: "gamepad-3" },
          },
        ]);
      },
    );

    integrationTest(
      "applies one simple movement per frame",
      ({ cleanup, gamepadPolling }) => {
        const scenario = createScenario(kind, cleanup, gamepadPolling);
        scenario.prepareAction();
        scenario.step(scenario.active);
        expectPose(scenario.object, scenario.expected);
        scenario.step();
        expectPose(scenario.object, scenario.expected);
      },
    );

    integrationTest(
      "uses slot 3 even when slot 0 has conflicting input",
      ({ cleanup, gamepadPolling }) => {
        const scenario = createScenario(kind, cleanup, gamepadPolling);
        scenario.prepareAction();
        scenario.step({}, scenario.active);
        expectPose(scenario.object, scenario.initial);
        scenario.step(scenario.active, {
          axes: scenario.active.axes.map((value) => -value),
        });
        expectPose(scenario.object, scenario.expected);
        expect(scenario.wrapper.gamepad?.index).toBe(3);
        expect(gamepadPolling.gamepads[1]).toBeNull();
        expect(gamepadPolling.gamepads[2]).toBeNull();
      },
    );

    integrationTest(
      "disposes DOM and native/browser listeners without later reactions",
      ({ cleanup, gamepadPolling }) => {
        // Observe real add/remove calls on each relevant event target.
        const targets: EventTarget[] = [window, document];
        const spies = targets.map((target) => ({
          add: vi.spyOn(target, "addEventListener"),
          remove: vi.spyOn(target, "removeEventListener"),
        }));
        const scenario = createScenario(kind, cleanup, gamepadPolling);
        const wrapperEvents = vi.fn();
        scenario.wrapper.addEventListener("connected", wrapperEvents);
        scenario.wrapper.addEventListener("disconnected", wrapperEvents);
        cleanup.add("listener", () => {
          scenario.wrapper.removeEventListener("connected", wrapperEvents);
          scenario.wrapper.removeEventListener("disconnected", wrapperEvents);
        });
        const geometryDispose = vi.spyOn(scenario.mesh.geometry, "dispose");
        const materialDispose = vi.spyOn(scenario.mesh.material, "dispose");
        cleanup.dispose();
        cleanup.dispose();
        expect(scenario.element.isConnected).toBe(false);
        expect(geometryDispose).toHaveBeenCalledOnce();
        expect(materialDispose).toHaveBeenCalledOnce();
        expect(scenario.scene.children).toHaveLength(0);
        for (const { add, remove } of [...spies, scenario.elementListeners]) {
          for (const [type, listener] of add.mock.calls) {
            expect(
              remove.mock.calls.some(
                ([removedType, removedListener]) =>
                  removedType === type && removedListener === listener,
              ),
            ).toBe(true);
          }
        }
        gamepadPolling.getGamepads.mockClear();
        dispatchGamepadEvent("gamepaddisconnected", createGamepad(3));
        dispatchGamepadEvent(
          "gamepadconnected",
          createGamepad(3, scenario.active),
        );
        scenario.wrapper.update(delta);
        expect(gamepadPolling.getGamepads).not.toHaveBeenCalled();
        expect(wrapperEvents).not.toHaveBeenCalled();
        expect(scenario.wrapper.gamepad).toBeNull();
        expectPose(scenario.object, scenario.initial);
      },
    );
  });
}

for (const kind of ["drag", "transform"] as const) {
  integrationTest(
    `${kind}: moves with an orthographic camera`,
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario(
        kind,
        cleanup,
        gamepadPolling,
        "orthographic",
      );
      scenario.prepareAction();
      scenario.step(scenario.active);
      expectPose(scenario.object, scenario.expected);
    },
  );
}

type ProjectionOptions = {
  projection?: "perspective" | "orthographic";
  aspect?: number;
  zoom?: number;
  crop?: boolean;
  parent?: "translated" | "rotated";
  axis?: TransformControls["axis"];
  index?: number;
};

const createProjectionScenario = (
  kind: "drag" | "transform",
  cleanup: Cleanup,
  polling: GamepadPollingFixture,
  options: ProjectionOptions = {},
) => {
  const environment = createThreeEnvironment(cleanup, options.projection);
  const { camera, mesh, scene, element } = environment;
  const aspect = options.aspect ?? 16 / 9;
  if (camera instanceof PerspectiveCamera) {
    camera.aspect = aspect;
  } else {
    camera.left = -6 * aspect;
    camera.right = 6 * aspect;
  }
  camera.zoom = options.zoom ?? 1;
  if (options.crop) {
    // An off-center window with different horizontal and vertical crop ratios.
    camera.setViewOffset(1600, 1600 / aspect, 150, 75, 800, 600 / aspect);
  }
  camera.updateProjectionMatrix();
  const cameraParent = new Group();
  if (options.parent) {
    cameraParent.position.set(3, -2, 1);
    if (options.parent === "rotated") {
      cameraParent.rotation.set(0.2, 0.4, 0.6);
    }
    cameraParent.add(camera);
    scene.add(cameraParent);
  }
  camera.updateWorldMatrix(true, false);
  const centerRay = new Raycaster();
  centerRay.setFromCamera(new Vector2(), camera);
  const plane = new Plane().setFromNormalAndCoplanarPoint(
    camera.getWorldDirection(new Vector3()),
    new Vector3(0, 0, -10).applyMatrix4(camera.matrixWorld),
  );
  expect(centerRay.ray.intersectPlane(plane, mesh.position)).not.toBeNull();
  const origin = mesh.position.clone();
  const events: string[] = [];
  const onStart = () => events.push("start");
  const onMove = () => events.push("move");
  const onEnd = () => events.push("end");
  const index = options.index ?? 0;
  let native: DragControls | TransformControls;
  let wrapper: GamepadDragControls | GamepadTransformControls;
  if (kind === "drag") {
    const controls = new DragControls([mesh], camera, element);
    cleanup.add("native", () => controls.dispose());
    controls.addEventListener("dragstart", onStart);
    controls.addEventListener("drag", onMove);
    controls.addEventListener("dragend", onEnd);
    cleanup.add("listener", () => {
      controls.removeEventListener("dragstart", onStart);
      controls.removeEventListener("drag", onMove);
      controls.removeEventListener("dragend", onEnd);
    });
    native = controls;
    wrapper = new GamepadDragControls(controls, { gamepadIndex: index });
  } else {
    const controls = new TransformControls(camera, element);
    cleanup.add("native", () => controls.dispose());
    controls.attach(mesh);
    controls.axis = options.axis ?? "XYZ";
    const helper = controls.getHelper();
    scene.add(helper);
    cleanup.add("resource", () => helper.removeFromParent());
    controls.addEventListener("mouseDown", onStart);
    controls.addEventListener("objectChange", onMove);
    controls.addEventListener("mouseUp", onEnd);
    cleanup.add("listener", () => {
      controls.removeEventListener("mouseDown", onStart);
      controls.removeEventListener("objectChange", onMove);
      controls.removeEventListener("mouseUp", onEnd);
    });
    native = controls;
    wrapper = new GamepadTransformControls(controls, { gamepadIndex: index });
  }
  cleanup.add("wrapper", () => wrapper.dispose());
  const syncMatrices = () => {
    camera.updateWorldMatrix(true, false);
    scene.updateMatrixWorld(true);
  };
  syncMatrices();
  const frame = createFrameDriver(polling, syncMatrices, wrapper);
  const step = (input: GamepadFixtureOptions = {}, dt = 0.02) =>
    frame([[index, input]], dt);
  const projectedPosition = () =>
    mesh.getWorldPosition(new Vector3()).project(camera);
  const move = (axes: readonly number[]) => {
    const before = projectedPosition();
    step({ axes });
    return projectedPosition().sub(before);
  };
  const acquire = () => {
    step();
    if (kind === "drag") {
      step({ buttons: createGamepadButtons([0, true]) });
      expect(events).toEqual(["start"]);
    }
  };
  return {
    camera,
    cameraParent,
    mesh,
    scene,
    origin,
    native,
    wrapper,
    events,
    step,
    move,
    acquire,
    projectedPosition,
    syncMatrices,
  };
};

integrationTest.for([false, true])(
  "Drag and Transform ignore held commands on readoption while the other edit continues (reversed: %s)",
  (reversed, { cleanup, gamepadPolling }) => {
    const drag = createProjectionScenario("drag", cleanup, gamepadPolling, {
      index: 0,
    });
    const edit = createProjectionScenario(
      "transform",
      cleanup,
      gamepadPolling,
      { index: 3 },
    );
    const native = edit.native as TransformControls;
    const update = (s: typeof drag) => {
      s.syncMatrices();
      s.wrapper.update(0.02);
      s.syncMatrices();
    };
    const frame = createPairedFrame(
      gamepadPolling,
      () => update(drag),
      () => update(edit),
      reversed,
    );
    const grab = { buttons: createGamepadButtons([0, true]) };
    const rotateObject = { axes: [0, 0, 0.5, 0] };
    const moveObject = { axes: [0, -0.5] };
    const projected = edit.projectedPosition();
    const expectedEvents = ["start"];
    const advance = (inputA?: GamepadFixtureOptions) => {
      projected.y += 0.02;
      expectedEvents.push("move");
      frame(inputA, moveObject);
      expect(edit.projectedPosition().distanceTo(projected)).toBeLessThan(1e-8);
      expect(native.dragging).toBe(true);
      expect(edit.events).toEqual(expectedEvents);
    };
    advance();
    advance({});
    advance(grab);
    advance(rotateObject);
    const rotated = pose(drag.mesh);
    const rotationStep = rotated.quaternion.angleTo(new Quaternion());
    expect(rotationStep).toBeGreaterThan(0.01);
    drag.wrapper.enabled = false;
    advance(rotateObject);
    expectPose(drag.mesh, rotated);
    expect(drag.events).toEqual(["start", "move"]);
    dispatchGamepadEvent(
      "gamepaddisconnected",
      createGamepad(0, { connected: false }),
    );
    expect(drag.events).toEqual(["start", "move", "end"]);
    advance();
    drag.wrapper.enabled = true;
    advance(grab);
    advance(rotateObject);
    expectPose(drag.mesh, rotated);
    expect(drag.events).toEqual(["start", "move", "end"]);
    advance(grab);
    drag.native.enabled = false;
    advance(rotateObject);
    expectPose(drag.mesh, rotated);
    expect(drag.events.slice(3)).toEqual(["start", "end"]);

    // Now interrupt the editor while the newly acquired drag keeps rotating.
    drag.native.enabled = true;
    advance(grab);
    const stopped = pose(edit.mesh);
    const keepDragging = (inputB: GamepadFixtureOptions) => {
      const before = drag.mesh.quaternion.clone();
      frame(rotateObject, inputB);
      expect(before.angleTo(drag.mesh.quaternion)).toBeCloseTo(rotationStep, 8);
      expect(drag.events.at(-1)).toBe("move");
      expectPose(edit.mesh, stopped);
    };
    keepDragging({ connected: false });
    expect(edit.events.at(-1)).toBe("end");
    expect(native.dragging).toBe(false);
    const rotateMode = { buttons: createGamepadButtons([1, true]) };
    keepDragging(rotateMode);
    expect(native.mode).toBe("translate");
    keepDragging({});
    keepDragging(rotateMode);
    expect(native.mode).toBe("rotate");
  },
);

type TransformGeometryControls = TransformControls & {
  minX: number;
  worldPosition: Vector3;
  worldQuaternion: Quaternion;
  worldPositionStart: Vector3;
  worldQuaternionStart: Quaternion;
  rotationAxis: Vector3;
  rotationAngle: number;
};

const createTransformGeometryScenario = (
  cleanup: Cleanup,
  polling: GamepadPollingFixture,
  projection: "perspective" | "orthographic" = "orthographic",
  index = 0,
) => {
  const environment = createThreeEnvironment(cleanup, projection);
  const { mesh, scene, camera, element, syncMatrices } = environment;
  const parent = new Group();
  parent.position.set(1, -2, 0);
  parent.rotation.z = 0.3;
  scene.add(parent);
  parent.add(mesh);
  mesh.position.set(1, 2, 0);
  const native = new TransformControls(
    camera,
    element,
  ) as TransformGeometryControls;
  cleanup.add("native", () => native.dispose());
  native.attach(mesh);
  native.axis = "X";
  const helper = native.getHelper();
  scene.add(helper);
  cleanup.add("resource", () => helper.removeFromParent());
  const wrapper = new GamepadTransformControls(native, {
    gamepadIndex: index,
    transformStick: { pipeline: gamepadStickPipeline() },
  });
  cleanup.add("wrapper", () => wrapper.dispose());
  const frame = createFrameDriver(polling, syncMatrices, wrapper);
  const step = (input: GamepadFixtureOptions = {}, dt = 0.02) =>
    frame([[index, input]], dt);
  syncMatrices();
  step();
  const guide = (name: string) => {
    const guides: Object3D[] = [];
    helper.traverse((child) => {
      if (
        child.name === name &&
        (child as Object3D & { tag?: string }).tag === "helper"
      ) {
        guides.push(child);
      }
    });
    return guides.find((child) => child.parent?.visible) as Object3D;
  };
  return {
    ...environment,
    parent,
    native,
    wrapper,
    step,
    guide,
  };
};

describe("Transform geometry", () => {
  integrationTest(
    "keeps the native local-axis convention for rotation progress",
    ({ cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      const start = new Quaternion().setFromAxisAngle(
        new Vector3(0, 0, 1),
        0.4,
      );
      s.mesh.quaternion.copy(start);
      s.native.mode = "rotate";
      s.native.axis = "X";
      s.native.space = "local";
      s.step({ axes: [0.5, -0.25] });
      s.parent.rotation.z += 0.7;
      s.step({ axes: [0.5, -0.25] });
      expect(s.native.rotationAxis).toEqual(new Vector3(1, 0, 0));
      expect(
        start
          .clone()
          .multiply(
            new Quaternion().setFromAxisAngle(
              s.native.rotationAxis,
              s.native.rotationAngle,
            ),
          )
          .angleTo(s.mesh.quaternion),
      ).toBeLessThan(1e-7);
    },
  );

  integrationTest(
    "keeps real START/END/DELTA geometry at the segment origin",
    ({ cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      const origin = s.mesh.getWorldPosition(new Vector3());
      const orientation = s.mesh.getWorldQuaternion(new Quaternion());
      for (let frame = 0; frame < 3; frame++) {
        if (frame > 0) {
          s.parent.rotation.z += 0.2;
          s.parent.position.x += 0.3;
          s.parent.scale.set(2, 3, 4);
        }
        s.step({ axes: [0.5, 0] });
        const end = s.mesh.getWorldPosition(new Vector3());
        expect(s.native.worldPositionStart.distanceTo(origin)).toBeLessThan(
          1e-8,
        );
        expect(s.native.worldQuaternionStart.angleTo(orientation)).toBeLessThan(
          1e-7,
        );
        expect(
          s.guide("START").getWorldPosition(new Vector3()).distanceTo(origin),
        ).toBeLessThan(1e-8);
        expect(
          s.guide("END").getWorldPosition(new Vector3()).distanceTo(end),
        ).toBeLessThan(1e-8);
        expect(
          new Vector3(1, 1, 1)
            .applyMatrix4(s.guide("DELTA").matrixWorld)
            .distanceTo(end),
        ).toBeLessThan(1e-8);
      }
    },
  );

  integrationTest.for(["world", "local"] as const)(
    "matches native pointer increments in %s space with changing parent scale",
    (space, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      const reference = createTransformGeometryScenario(
        cleanup,
        gamepadPolling,
      );
      s.native.axis = reference.native.axis = "Y";
      s.native.space = reference.native.space = space;
      for (const scale of [
        new Vector3(2, 3, 4),
        new Vector3(0, 2, 3),
        new Vector3(3, 2, 1),
      ]) {
        reference.native.axis = "Y";
        for (const scenario of [s, reference]) {
          scenario.parent.scale.copy(scale);
          scenario.parent.rotation.z += 0.2;
          scenario.syncMatrices();
        }
        reference.native.pointerDown(transformPointer(0, 0));
        // Orthographic height 12: this pointer delta is 0.14 world units.
        reference.native.pointerMove(transformPointer(0.14 / 6, -1));
        reference.native.pointerUp(transformPointer(0.14 / 6, 0));
        s.step({ axes: [0, -0.5] });
        expect(
          s.mesh.position.distanceTo(reference.mesh.position),
          `parent scale ${scale.toArray()}: gamepad ${s.mesh.position.toArray()}, pointer ${reference.mesh.position.toArray()}`,
        ).toBeLessThan(1e-8);
        expect(
          s.mesh
            .getWorldPosition(new Vector3())
            .distanceTo(reference.mesh.getWorldPosition(new Vector3())),
        ).toBeLessThan(1e-8);
      }
    },
  );

  integrationTest(
    "preserves the accumulated free-rotation trajectory with a static context",
    ({ cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.native.mode = "rotate";
      s.native.axis = "XYZE";
      s.mesh.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), 0.4);
      const start = s.mesh.quaternion.clone();
      const parent = s.parent.getWorldQuaternion(new Quaternion());
      let horizontal = 0;
      let vertical = 0;
      for (const axes of [
        [0.5, -0.25],
        [-0.3, 0.4],
        [0.2, 0.5],
      ]) {
        horizontal += axes[0] * Math.PI * 0.02;
        vertical -= axes[1] * Math.PI * 0.02;
        s.step({ axes });
        const world = new Quaternion()
          .setFromAxisAngle(new Vector3(1, 0, 0), vertical)
          .multiply(
            new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), horizontal),
          );
        const expected = parent
          .clone()
          .invert()
          .multiply(world)
          .multiply(parent)
          .multiply(start);
        expect(s.mesh.quaternion.angleTo(expected)).toBeLessThan(1e-7);
        expect(
          new Quaternion()
            .setFromAxisAngle(s.native.rotationAxis, s.native.rotationAngle)
            .multiply(start)
            .angleTo(s.mesh.quaternion),
        ).toBeLessThan(1e-7);
      }
    },
  );

  integrationTest.for(["world", "local"] as const)(
    "uses the current parent for %s translation",
    (space, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.native.space = space;
      s.step({ axes: [0.5, 0] });
      const origin = s.native.worldPositionStart.clone();
      s.parent.position.set(-2, 1, -1);
      s.parent.rotation.z += Math.PI / 2;
      s.parent.scale.set(2, 3, 4);
      s.syncMatrices();
      const before = s.mesh.getWorldPosition(new Vector3());
      const direction = new Vector3(1, 0, 0);
      if (space === "local") {
        direction.applyQuaternion(s.mesh.getWorldQuaternion(new Quaternion()));
      }
      // Project the intended axis onto the stick, with the screen Y sign reversed.
      s.step({ axes: [direction.x * 0.5, -direction.y * 0.5] });
      const delta = s.mesh.getWorldPosition(new Vector3()).sub(before);
      expect(delta.length()).toBeGreaterThan(0);
      expect(
        delta.clone().normalize().distanceTo(direction.normalize()),
      ).toBeLessThan(1e-8);
      expect(s.native.worldPositionStart).toEqual(origin);
    },
  );

  integrationTest.for(["X", "E", "XYZE"] as const)(
    "applies only the new %s rotation through the current parent",
    (axis, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.native.mode = "rotate";
      s.native.axis = axis;
      s.step({ axes: [0.5, -0.25] });
      s.parent.rotation.set(0.4, -0.2, 1.2);
      s.syncMatrices();
      const before = s.mesh.quaternion.clone();
      // A zero-time update must not reinterpret the previous rotation.
      s.step({ axes: [0.5, -0.25] }, 0);
      expect(s.mesh.quaternion.angleTo(before)).toBeLessThan(1e-7);
      s.step({ axes: [0.5, -0.25] });
      expect(s.mesh.quaternion.angleTo(before)).toBeGreaterThan(0.001);
      expect(s.native.rotationAngle).not.toBe(0);
      expect(s.native.rotationAxis.length()).toBeCloseTo(1);
      const composed = new Quaternion().setFromAxisAngle(
        s.native.rotationAxis,
        s.native.rotationAngle,
      );
      expect(composed.angleTo(s.mesh.quaternion)).toBeLessThan(1e-7);
      if (axis === "XYZE") {
        const direction = new Vector3(1, 0, 0).transformDirection(
          s.guide("AXIS").matrixWorld,
        );
        expect(direction.dot(s.native.rotationAxis)).toBeCloseTo(1);
      }
    },
  );

  integrationTest.for([null, 0, 0.1])(
    "recovers from a singular parent with translationSnap %s",
    (snap, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.native.translationSnap = snap;
      s.step({ axes: [0.5, 0] });
      const origin = s.native.worldPositionStart.clone();
      const before = s.mesh.position.clone();
      s.parent.scale.set(0, 2, 3);
      s.step({ axes: [0.5, 0] });
      expect(s.mesh.position.toArray().every(Number.isFinite)).toBe(true);
      expect(s.native.worldQuaternion.toArray().every(Number.isFinite)).toBe(
        true,
      );
      expect(s.native.dragging).toBe(true);
      if (snap === 0.1) {
        expect(s.mesh.position).toEqual(before);
      } else {
        expect(s.mesh.position.distanceTo(before)).toBeCloseTo(0.14);
      }
      s.parent.scale.set(2, 3, 4);
      s.syncMatrices();
      const recovered = s.mesh.getWorldPosition(new Vector3());
      s.step({ axes: [0.5, 0] });
      const delta = s.mesh.getWorldPosition(new Vector3()).sub(recovered);
      expect(delta.x).toBeGreaterThan(0);
      expect(delta.y).toBeCloseTo(0);
      expect(delta.z).toBeCloseTo(0);
      expect(s.native.worldPositionStart).toEqual(origin);
    },
  );

  integrationTest.for(["perspective", "orthographic"] as const)(
    "combines %s zoom, animated parent, bounds, snapping and reset",
    (projection, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(
        cleanup,
        gamepadPolling,
        projection,
      );
      const start = s.mesh.position.clone();
      const origin = s.mesh.getWorldPosition(new Vector3());
      s.step({ axes: [0.5, 0] });
      s.parent.position.set(3, -1, 0);
      s.parent.rotation.z += 0.6;
      s.parent.scale.set(2, 3, 1);
      s.camera.zoom = 2;
      s.camera.updateProjectionMatrix();
      s.syncMatrices();
      const before = s.mesh.getWorldPosition(new Vector3());
      const projectedBefore = before.clone().project(s.camera);
      s.native.axis = "XYZ";
      s.step({ axes: [0.5, 0] });
      const after = s.mesh.getWorldPosition(new Vector3());
      expect(after.clone().project(s.camera).x - projectedBefore.x).toBeCloseTo(
        0.02,
      );
      // Axis changes start a new segment; subsequent parent/zoom changes do not.
      const segmentOrigin = s.native.worldPositionStart.clone();
      expect(segmentOrigin.distanceTo(before)).toBeLessThan(1e-8);
      s.native.translationSnap = 0.1;
      s.native.minX = s.mesh.position.x;
      s.native.maxX = s.mesh.position.x;
      const boundedX = s.mesh.position.x;
      s.step({ axes: [0.5, 0] });
      expect(s.mesh.position.x).toBe(boundedX);
      s.step({ axes: [0.5, 0], buttons: createGamepadButtons([9, true]) }, 0);
      expect(
        s.mesh.getWorldPosition(new Vector3()).distanceTo(before),
      ).toBeLessThan(1e-8);
      expect(s.native.worldPositionStart).toEqual(segmentOrigin);
      expect(s.mesh.position).not.toEqual(start);
      expect(segmentOrigin).not.toEqual(origin);
    },
  );

  integrationTest(
    "publishes reset geometry before rotation callbacks and captures a fresh segment",
    ({ cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      const start = s.mesh.position.clone();
      const origin = s.mesh.getWorldPosition(new Vector3());
      s.native.mode = "rotate";
      s.native.axis = "XYZE";
      s.step({ axes: [0.5, -0.25] });
      s.parent.position.x += 2;
      s.parent.rotation.z += 0.7;
      let resets = 0;
      const onAngle = () => {
        if (s.native.rotationAngle !== 0) {
          return;
        }
        resets++;
        expect(s.mesh.position).toEqual(start);
        expect(s.mesh.quaternion.angleTo(new Quaternion())).toBeLessThan(1e-7);
        expect(
          s.native.worldPosition.distanceTo(
            s.mesh.getWorldPosition(new Vector3()),
          ),
        ).toBeLessThan(1e-8);
        expect(s.native.worldPositionStart).toEqual(origin);
      };
      s.native.addEventListener("rotationAngle-changed", onAngle);
      cleanup.add("listener", () =>
        s.native.removeEventListener("rotationAngle-changed", onAngle),
      );
      s.step(
        { axes: [0.5, -0.25], buttons: createGamepadButtons([9, true]) },
        0,
      );
      expect(resets).toBe(1);
      s.native.removeEventListener("rotationAngle-changed", onAngle);
      s.step();
      const nextOrigin = s.mesh.getWorldPosition(new Vector3());
      s.step({ axes: [0.5, -0.25] });
      expect(s.native.worldPositionStart.distanceTo(nextOrigin)).toBeLessThan(
        1e-8,
      );
      expect(s.native.worldPositionStart).not.toEqual(origin);
    },
  );

  integrationTest(
    "refreshes parent changes made by mouseDown before translating",
    ({ cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      const before = new Vector3();
      const onStart = () => {
        s.parent.rotation.z = Math.PI / 2;
        s.parent.scale.set(2, 3, 4);
        s.mesh.getWorldPosition(before);
      };
      s.native.addEventListener("mouseDown", onStart);
      cleanup.add("listener", () =>
        s.native.removeEventListener("mouseDown", onStart),
      );
      s.step({ axes: [0.5, 0] });
      expect(
        s.mesh
          .getWorldPosition(new Vector3())
          .sub(before)
          .distanceTo(new Vector3(0.14, 0, 0)),
      ).toBeLessThan(1e-8);
    },
  );

  integrationTest.for(["E", "XYZE"] as const)(
    "preserves %s snapped increments with nonuniform and singular parents",
    (axis, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.native.mode = "rotate";
      s.native.axis = axis;
      s.native.rotationSnap = 0.1;
      const input = { axes: [0.5, -0.25] };
      s.step(input);
      const initial = s.mesh.quaternion.clone();
      expect(initial.angleTo(new Quaternion())).toBeLessThan(1e-7);
      s.parent.rotation.set(0.4, 0.2, -0.6);
      s.parent.scale.set(2, 3, 4);
      s.syncMatrices();
      const parentQuaternion = s.parent.getWorldQuaternion(new Quaternion());
      s.step(input);
      const axisWorld =
        axis === "E" ? new Vector3(0, 0, -1) : new Vector3(0, 1, 0);
      const expected = new Quaternion().setFromAxisAngle(
        axisWorld.applyQuaternion(parentQuaternion.invert()),
        0.1,
      );
      expect(s.mesh.quaternion.angleTo(expected)).toBeLessThan(1e-7);
      s.parent.scale.set(0, 3, 4);
      s.step(input);
      expect(s.mesh.quaternion.toArray().every(Number.isFinite)).toBe(true);
      s.parent.scale.set(2, 3, 4);
      s.step(input);
      expect(s.mesh.quaternion.toArray().every(Number.isFinite)).toBe(true);
    },
  );

  integrationTest.for([false, true])(
    "isolates animated geometry and lifecycle in slots 0/3 (reversed: %s)",
    (reversed, { cleanup, gamepadPolling }) => {
      const a = createTransformGeometryScenario(
        cleanup,
        gamepadPolling,
        "orthographic",
        0,
      );
      const b = createTransformGeometryScenario(
        cleanup,
        gamepadPolling,
        "perspective",
        3,
      );
      b.parent.position.x += 5;
      const scenarios = reversed ? [b, a] : [a, b];
      const step = (connected = true) => {
        if (connected) {
          gamepadPolling.publishFrame(
            [0, { axes: [0.5, 0] }],
            [3, { axes: [0.5, 0] }],
          );
        } else {
          gamepadPolling.publishFrame([3, { axes: [0.5, 0] }]);
        }
        for (const s of scenarios) {
          s.syncMatrices();
          s.wrapper.update(0.02);
          s.syncMatrices();
        }
      };
      step();
      const originA = a.native.worldPositionStart.clone();
      const originB = b.native.worldPositionStart.clone();
      expect(originA).not.toEqual(originB);
      a.wrapper.enabled = false;
      const paused = a.mesh.position.clone();
      a.parent.rotation.z += 0.5;
      b.parent.scale.set(2, 3, 4);
      step();
      expect(a.mesh.position).toEqual(paused);
      a.wrapper.enabled = true;
      step();
      expect(a.mesh.position).not.toEqual(paused);
      expect(a.native.worldPositionStart).toEqual(originA);
      expect(b.native.worldPositionStart).toEqual(originB);
      step(false);
      expect(a.native.dragging).toBe(false);
      const before = b.mesh.position.clone();
      a.wrapper.dispose();
      step(false);
      expect(b.mesh.position).not.toEqual(before);
      expect(b.native.dragging).toBe(true);
      expect(b.native.worldPositionStart).toEqual(originB);
    },
  );

  integrationTest.for([
    "pause",
    "dispose",
    "detach",
    "axis",
    "pointer",
  ] as const)(
    "revalidates ownership after rotationAngle requests %s",
    (action, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.native.mode = "rotate";
      s.native.axis = "XYZE";
      s.step({ axes: [0.5, -0.25] });
      let moved = 0;
      const onMove = () => moved++;
      const pointerOrigin = new Vector3();
      const interrupt = () => {
        s.native.removeEventListener("rotationAngle-changed", interrupt);
        if (action === "pause") {
          s.wrapper.enabled = false;
        } else if (action === "dispose") {
          s.wrapper.dispose();
        } else if (action === "detach") {
          s.native.detach();
        } else if (action === "axis") {
          s.native.axis = "Z";
        } else {
          s.native.dragging = false;
          s.native.mode = "translate";
          s.native.axis = "Y";
          s.syncMatrices();
          s.native.pointerDown(transformPointer(0, 0));
          pointerOrigin.copy(s.native.worldPositionStart);
        }
      };
      s.native.addEventListener("objectChange", onMove);
      s.native.addEventListener("rotationAngle-changed", interrupt);
      cleanup.add("listener", () => {
        s.native.removeEventListener("objectChange", onMove);
        s.native.removeEventListener("rotationAngle-changed", interrupt);
      });
      s.step({ axes: [0.5, -0.25] });
      expect(moved).toBe(0);
      expect(s.native.dragging).toBe(
        action === "pause" || action === "pointer",
      );
      if (action === "pointer") {
        const before = s.mesh.position.clone();
        s.step({ axes: [0.5, -0.25] });
        expect(s.mesh.position).toEqual(before);
        expect(s.native.worldPositionStart).toEqual(pointerOrigin);
        s.native.pointerMove(transformPointer(0.2, -1));
        expect(s.mesh.position).not.toEqual(before);
      }
    },
  );

  integrationTest.for(["pause", "detach"] as const)(
    "cancels an unpublished start when clearing rotation progress requests %s",
    (action, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.native.rotationAngle = 1;
      let starts = 0;
      const onStart = () => starts++;
      const interrupt = () => {
        s.native.removeEventListener("rotationAngle-changed", interrupt);
        if (action === "pause") {
          s.wrapper.enabled = false;
        } else {
          s.native.detach();
        }
      };
      s.native.addEventListener("mouseDown", onStart);
      s.native.addEventListener("rotationAngle-changed", interrupt);
      cleanup.add("listener", () => {
        s.native.removeEventListener("mouseDown", onStart);
        s.native.removeEventListener("rotationAngle-changed", interrupt);
      });
      const before = s.mesh.position.clone();
      s.step({ axes: [0.5, 0] });
      expect(starts).toBe(0);
      expect(s.native.dragging).toBe(false);
      expect(s.mesh.position).toEqual(before);
      s.wrapper.enabled = true;
      s.native.attach(s.mesh);
      s.step();
      s.step({ axes: [0.5, 0] });
      expect(starts).toBe(1);
      expect(s.native.dragging).toBe(true);
    },
  );

  integrationTest(
    "does not continue a reset after a rotation progress callback takes ownership",
    ({ cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.native.mode = "rotate";
      s.native.axis = "E";
      s.step({ axes: [0.5, 0] });
      const interrupt = () => {
        s.native.removeEventListener("rotationAngle-changed", interrupt);
        s.native.detach();
        s.mesh.position.set(7, 8, 9);
      };
      s.native.addEventListener("rotationAngle-changed", interrupt);
      cleanup.add("listener", () =>
        s.native.removeEventListener("rotationAngle-changed", interrupt),
      );
      s.step({ axes: [0.5, 0], buttons: createGamepadButtons([9, true]) });
      expect(s.mesh.position).toEqual(new Vector3(7, 8, 9));
      expect(s.native.dragging).toBe(false);
    },
  );

  integrationTest.for([null, 1])(
    "preserves exponential negative scales and native snapping with scaleSnap %s",
    (snap, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.mesh.scale.set(-2, 3, -0.1);
      s.native.mode = "scale";
      s.native.axis = "XYZ";
      s.native.scaleSnap = snap;
      for (let frame = 1; frame <= 3; frame++) {
        s.parent.rotation.z += 0.3;
        s.parent.scale.set(2, 3, 4);
        s.step({ axes: [-0.5, 0] });
        const factor = Math.exp(-0.01 * frame);
        if (snap === null) {
          expect(
            s.mesh.scale.distanceTo(
              new Vector3(-2, 3, -0.1).multiplyScalar(factor),
            ),
          ).toBeLessThan(1e-8);
        } else {
          // Native snapping intentionally replaces a rounded zero with +snap.
          expect(s.mesh.scale).toEqual(new Vector3(-2, 3, 1));
        }
      }
      s.step({ axes: [-0.5, 0], buttons: createGamepadButtons([9, true]) }, 0);
      expect(s.mesh.scale).toEqual(new Vector3(-2, 3, -0.1));
    },
  );

  integrationTest.for(["delta", "snap"] as const)(
    "rejects non-finite %s candidates without poisoning later translation",
    (failure, { cleanup, gamepadPolling }) => {
      const s = createTransformGeometryScenario(cleanup, gamepadPolling);
      s.step({ axes: [0.5, 0] });
      const before = s.mesh.position.clone();
      if (failure === "delta") {
        s.parent.scale.set(1e-160, 1e80, 1e80);
      }
      if (failure === "snap") {
        s.native.translationSnap = Number.MIN_VALUE;
      }
      s.step({ axes: [0.5, 0] });
      expect(s.mesh.position).toEqual(before);
      s.parent.scale.setScalar(1);
      s.native.translationSnap = null;
      s.step({ axes: [0.5, 0] });
      expect(s.mesh.position.distanceTo(before)).toBeCloseTo(0.14);
    },
  );
});

describe("Transform explicit visibility", () => {
  const renderedHandles = (native: TransformControls): readonly Object3D[] => {
    // The helper also contains pickers and interaction guides, which have
    // separate visibility rules. Compare only the active rendered gizmo.
    const gizmo = native.getHelper().children[0] as Object3D & {
      gizmo: Record<TransformControls["mode"], Object3D>;
    };
    return gizmo.gizmo[native.mode].children;
  };
  const visibilityFlags = [
    "showX",
    "showY",
    "showZ",
    "showXY",
    "showYZ",
    "showXZ",
    "showE",
    "showXYZE",
  ] as const;
  const modeAxes = {
    translate: ["X", "Y", "Z", "XY", "YZ", "XZ", "XYZ"],
    rotate: ["X", "Y", "Z", "E", "XYZE"],
    scale: ["X", "Y", "Z", "XYZ"],
  } as const;

  integrationTest.for(["translate", "rotate", "scale"] as const)(
    "matches the real %s helper for all 256 explicit flag combinations",
    (mode, { cleanup, gamepadPolling }) => {
      const environment = createThreeEnvironment(cleanup);
      const { scene, camera, element, mesh, syncMatrices } = environment;
      camera.position.set(6, 7, 10);
      camera.lookAt(mesh.position);
      const native = new TransformControls(camera, element);
      cleanup.add("native", () => native.dispose());
      native.attach(mesh);
      native.setMode(mode);
      const helper = native.getHelper();
      scene.add(helper);
      cleanup.add("resource", () => helper.removeFromParent());
      const wrapper = new GamepadTransformControls(native, { gamepadIndex: 0 });
      cleanup.add("wrapper", () => wrapper.dispose());
      const frame = createFrameDriver(gamepadPolling, syncMatrices, wrapper);
      frame([[0]], 0);
      const initial = pose(mesh);
      for (let mask = 0; mask < 256; mask += 1) {
        for (const [index, flag] of visibilityFlags.entries()) {
          native[flag] = Boolean(mask & (1 << index));
        }
        syncMatrices();
        const visible = new Set<string>();
        for (const handle of renderedHandles(native)) {
          if (handle.visible) {
            visible.add(handle.name);
          }
        }
        const allowed = modeAxes[mode].filter((axis) => visible.has(axis));
        for (const axis of modeAxes[mode]) {
          native.axis = axis;
          frame([[0, { axes: [0.5, -0.5] }]], 0);
          if (visible.has(axis)) {
            expect(native.axis, `${mode}/${axis}/${mask}`).toBe(axis);
          } else {
            expect(native.axis, `${mode}/${axis}/${mask}`).not.toBe(axis);
          }
          if (allowed.length === 0) {
            expect(native.axis).toBeNull();
            expect(native.dragging).toBe(false);
          } else {
            expect(visible.has(native.axis as string)).toBe(true);
            expect(native.dragging).toBe(true);
          }
          expectPose(mesh, initial);
          frame([[0]], 0);
        }
      }
    },
  );

  integrationTest(
    "allows an explicitly enabled axis hidden by camera alignment",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createProjectionScenario(
        "transform",
        cleanup,
        gamepadPolling,
        { axis: "Z" },
      );
      const native = scenario.native as TransformControls;
      const handles = renderedHandles(native).filter(
        (handle) => handle.name === "Z",
      );
      expect(handles.length).toBeGreaterThan(0);
      expect(handles.every((handle) => !handle.visible)).toBe(true);
      const initial = pose(scenario.mesh);
      scenario.step();
      scenario.step({ axes: [0.5, 0] });
      expect(native.axis).toBe("Z");
      expect(native.dragging).toBe(true);
      expect(scenario.mesh.position.z).not.toBe(initial.position.z);
    },
  );

  integrationTest.for([false, true])(
    "isolates visibility, pause and disposal in slots 0/3 (reversed: %s)",
    (reversed, { cleanup, gamepadPolling }) => {
      const a = createProjectionScenario("transform", cleanup, gamepadPolling, {
        index: 0,
        axis: "E",
      });
      const b = createProjectionScenario("transform", cleanup, gamepadPolling, {
        index: 3,
        axis: "XYZE",
      });
      const nativeA = a.native as TransformControls;
      const nativeB = b.native as TransformControls;
      nativeA.setMode("rotate");
      nativeB.setMode("rotate");
      const scenarios = reversed ? [b, a] : [a, b];
      const step = (active = true) => {
        const input = active ? { axes: [0.5, -0.5] } : {};
        gamepadPolling.publishFrame([0, input], [3, input]);
        for (const scenario of scenarios) {
          scenario.syncMatrices();
          scenario.wrapper.update(0.02);
          scenario.syncMatrices();
        }
      };
      step(false);
      step();
      expect(a.events).toEqual(["start", "move"]);
      expect(b.events).toEqual(["start", "move"]);
      a.wrapper.enabled = false;
      nativeA.showE = false;
      const paused = pose(a.mesh);
      const beforeB = pose(b.mesh);
      step();
      expectPose(a.mesh, paused);
      expect(nativeA.dragging).toBe(true);
      expect(b.mesh.quaternion.angleTo(beforeB.quaternion)).toBeGreaterThan(0);
      a.wrapper.enabled = true;
      step();
      expect(nativeA.axis).toBe("X");
      expect(a.events).toEqual(["start", "move", "end", "start", "move"]);
      expect(nativeB.axis).toBe("XYZE");
      expect(nativeB.showE).toBe(true);
      expect(b.events).toEqual(["start", "move", "move", "move"]);
      nativeA.showX = false;
      nativeA.showY = false;
      nativeA.showZ = false;
      step();
      expect(nativeA.axis).toBeNull();
      expect(nativeA.dragging).toBe(false);
      const released = pose(a.mesh);
      a.wrapper.dispose();
      step();
      expectPose(a.mesh, released);
      expect(a.events.filter((event) => event === "end")).toHaveLength(2);
      expect(b.events.filter((event) => event === "end")).toHaveLength(0);
      expect(nativeB.dragging).toBe(true);
      step(false);
      expect(b.events.filter((event) => event === "end")).toHaveLength(1);
    },
  );

  integrationTest(
    "preserves a real pointer acquisition when visibility ends a gamepad segment",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createProjectionScenario(
        "transform",
        cleanup,
        gamepadPolling,
        { axis: "X" },
      );
      const native = scenario.native as TransformControls;
      scenario.step();
      scenario.step({ axes: [0.5, 0] });
      const before = pose(scenario.mesh);
      const takeover = () => {
        native.removeEventListener("mouseUp", takeover);
        native.axis = "Y";
        native.dragging = false;
        scenario.syncMatrices();
        native.pointerDown(transformPointer(0, 0));
      };
      native.addEventListener("mouseUp", takeover);
      cleanup.add("listener", () =>
        native.removeEventListener("mouseUp", takeover),
      );
      native.showX = false;
      scenario.step({ axes: [0.5, -0.5] });
      expect(native.axis).toBe("Y");
      expect(native.dragging).toBe(true);
      expectPose(scenario.mesh, before);
      scenario.wrapper.dispose();
      expect(native.dragging).toBe(true);
      native.pointerMove(transformPointer(0.2, -1));
      expect(scenario.mesh.position.y).toBeGreaterThan(before.position.y);
      native.pointerUp(transformPointer(0.2, 0));
      expect(native.dragging).toBe(false);
    },
  );
});

describe("effective camera projection", () => {
  const profiles = [
    { name: "perspective square", aspect: 1 },
    { name: "perspective landscape", aspect: 16 / 9 },
    { name: "perspective portrait", aspect: 3 / 4 },
    { name: "perspective crop", aspect: 16 / 9, crop: true },
    { name: "orthographic square", projection: "orthographic", aspect: 1 },
    {
      name: "orthographic crop",
      projection: "orthographic",
      crop: true,
    },
    { name: "rotated parent", crop: true, parent: "rotated" },
    {
      name: "translated parent",
      projection: "orthographic",
      aspect: 3 / 4,
      crop: true,
      parent: "translated",
    },
  ] as const;
  const inputs = [
    { name: "horizontal", axes: [0.5, 0] },
    { name: "vertical", axes: [0, -0.5] },
    { name: "diagonal", axes: [0.4, -0.3] },
  ] as const;

  for (const kind of ["drag", "transform"] as const) {
    integrationTest(
      `${kind} refreshes a camera parent's matrices before movement`,
      ({ cleanup, gamepadPolling }) => {
        const scenario = createProjectionScenario(
          kind,
          cleanup,
          gamepadPolling,
          {
            parent: "translated",
          },
        );
        scenario.acquire();
        scenario.move([0.5, 0]);
        const before = scenario.mesh.position.clone();
        scenario.cameraParent.rotation.z = Math.PI / 2;
        // Bypass the frame driver's matrix sync to exercise wrapper refresh.
        gamepadPolling.publishFrame([0, { axes: [0.5, 0] }]);
        scenario.wrapper.update(0.02);
        const displacement = scenario.mesh.position.clone().sub(before);
        expect(displacement.x).toBeCloseTo(0, 10);
        expect(displacement.y).toBeGreaterThan(0.1);
        expect(displacement.z).toBeCloseTo(0, 10);
      },
    );

    integrationTest(
      `${kind} uses a projection changed by its start callback in the same frame`,
      ({ cleanup, gamepadPolling }) => {
        const scenario = createProjectionScenario(
          kind,
          cleanup,
          gamepadPolling,
        );
        const zoom = () => {
          scenario.camera.zoom = 2;
          scenario.camera.updateProjectionMatrix();
        };
        if (scenario.native instanceof DragControls) {
          scenario.native.addEventListener("dragstart", zoom);
          cleanup.add("listener", () =>
            (scenario.native as DragControls).removeEventListener(
              "dragstart",
              zoom,
            ),
          );
        } else {
          scenario.native.addEventListener("mouseDown", zoom);
          cleanup.add("listener", () =>
            (scenario.native as TransformControls).removeEventListener(
              "mouseDown",
              zoom,
            ),
          );
        }
        scenario.acquire();
        // Transform acquires during this move; the origin is at NDC (0, 0).
        const displacement = scenario.move([0.5, -0.5]);
        expect(displacement.x).toBeCloseTo(0.02, 10);
        expect(displacement.y).toBeCloseTo(0.02, 10);
        expect(scenario.events).toEqual(["start", "move"]);
      },
    );

    integrationTest(
      `${kind} follows projection matrices published by the application`,
      ({ cleanup, gamepadPolling }) => {
        const scenario = createProjectionScenario(
          kind,
          cleanup,
          gamepadPolling,
          {
            projection: "orthographic",
          },
        );
        scenario.acquire();
        const original = scenario.move([0.5, -0.5]);
        scenario.camera.zoom = 2;
        const unpublished = scenario.move([0.5, -0.5]);
        expect(unpublished.distanceTo(original)).toBeLessThan(1e-10);
        scenario.camera.updateProjectionMatrix();
        const published = scenario.move([0.5, -0.5]);
        expect(published.distanceTo(original)).toBeLessThan(1e-10);
        expect(scenario.events).toEqual(["start", "move", "move", "move"]);
      },
    );

    for (const profile of profiles) {
      for (const input of inputs) {
        integrationTest(
          `${kind} preserves screen speed with ${profile.name} zoom and ${input.name} input`,
          ({ cleanup, gamepadPolling }) => {
            const deltas = [1, 2].map((zoom) => {
              const scenario = createProjectionScenario(
                kind,
                cleanup,
                gamepadPolling,
                { ...profile, zoom },
              );
              scenario.acquire();
              const displacement = scenario.move(input.axes);
              expect(scenario.events).toEqual(["start", "move"]);
              expect(displacement.x).toBeCloseTo(input.axes[0] * 0.04, 10);
              expect(displacement.y).toBeCloseTo(-input.axes[1] * 0.04, 10);
              expect(displacement.z).toBeCloseTo(0, 10);
              scenario.wrapper.dispose();
              return displacement;
            });
            expect(deltas[1].distanceTo(deltas[0])).toBeLessThan(1e-10);
          },
        );
      }
    }

    integrationTest(
      `${kind} preserves screen speed away from the reticle during zoom changes`,
      ({ cleanup, gamepadPolling }) => {
        const scenario = createProjectionScenario(
          kind,
          cleanup,
          gamepadPolling,
          {
            crop: true,
            parent: "rotated",
          },
        );
        scenario.acquire();
        scenario.move([0.5, -0.5]);
        const offCenter = scenario.projectedPosition();
        expect(Math.hypot(offCenter.x, offCenter.y)).toBeGreaterThan(0.01);
        const worldBefore = scenario.mesh.getWorldPosition(new Vector3());
        const first = scenario.move([0.5, -0.25]);
        const worldDelta = scenario.mesh
          .getWorldPosition(new Vector3())
          .sub(worldBefore);
        scenario.camera.zoom = 2;
        scenario.camera.updateProjectionMatrix();
        const unchanged = scenario.mesh.position.clone();
        scenario.step({ axes: [0.5, -0.25] }, 0);
        expect(scenario.mesh.position.distanceTo(unchanged)).toBeLessThan(
          1e-10,
        );
        const secondWorldBefore = scenario.mesh.getWorldPosition(new Vector3());
        const second = scenario.move([0.5, -0.25]);
        expect(second.distanceTo(first)).toBeLessThan(1e-10);
        expect(
          scenario.mesh
            .getWorldPosition(new Vector3())
            .sub(secondWorldBefore)
            .distanceTo(worldDelta.multiplyScalar(0.5)),
        ).toBeLessThan(1e-10);
        expect(
          scenario.events.filter((event) => event === "start"),
        ).toHaveLength(1);
        expect(scenario.events).not.toContain("end");
        if (scenario.native instanceof TransformControls) {
          scenario.step(
            { axes: [0.5, -0.25], buttons: createGamepadButtons([9, true]) },
            0,
          );
          expect(
            scenario.mesh.position.distanceTo(scenario.origin),
          ).toBeLessThan(1e-10);
          expect(scenario.native.dragging).toBe(true);
          expect(
            scenario.events.filter((event) => event === "start"),
          ).toHaveLength(1);
        }
      },
    );
  }

  for (const axis of ["X", "Y", "XY"] as const) {
    for (const projection of ["perspective", "orthographic"] as const) {
      integrationTest(
        `Transform preserves ${axis} gain with ${projection} zoom and asymmetric crop`,
        ({ cleanup, gamepadPolling }) => {
          const deltas = [1, 2].map((zoom) => {
            const scenario = createProjectionScenario(
              "transform",
              cleanup,
              gamepadPolling,
              { projection, axis, zoom, crop: true },
            );
            scenario.acquire();
            const displacement = scenario.move([0.4, -0.3]);
            expect(displacement.length()).toBeGreaterThan(0.001);
            expect(displacement.x !== 0).toBe(axis.includes("X"));
            expect(displacement.y !== 0).toBe(axis.includes("Y"));
            expect(displacement.z).toBeCloseTo(0, 10);
            scenario.wrapper.dispose();
            return displacement;
          });
          expect(deltas[1].distanceTo(deltas[0])).toBeLessThan(1e-10);
        },
      );
    }
  }

  integrationTest(
    "Transform scales depth-axis movement without promising linear projected displacement",
    ({ cleanup, gamepadPolling }) => {
      const worldDeltas = [1, 2].map((zoom) => {
        const scenario = createProjectionScenario(
          "transform",
          cleanup,
          gamepadPolling,
          {
            axis: "Z",
            crop: true,
            zoom,
          },
        );
        scenario.acquire();
        const before = scenario.mesh.position.clone();
        scenario.move([0.5, 0]);
        const displacement = scenario.mesh.position.clone().sub(before);
        expect(displacement.x).toBeCloseTo(0, 10);
        expect(displacement.y).toBeCloseTo(0, 10);
        expect(displacement.z).toBeGreaterThan(0);
        scenario.wrapper.dispose();
        return displacement;
      });
      expect(
        worldDeltas[1].distanceTo(worldDeltas[0].multiplyScalar(0.5)),
      ).toBeLessThan(1e-10);
    },
  );

  integrationTest(
    "Transform retains snapping, bounds and reset while zoom changes",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createProjectionScenario(
        "transform",
        cleanup,
        gamepadPolling,
        {
          axis: "X",
        },
      );
      const native = scenario.native as TransformControls;
      native.translationSnap = 0.1;
      native.maxX = 0.3;
      scenario.acquire();
      scenario.move([0.5, 0]);
      expect(scenario.mesh.position.x).toBeCloseTo(0.2, 10);
      scenario.camera.zoom = 2;
      scenario.camera.updateProjectionMatrix();
      for (let frame = 0; frame < 5; frame += 1) {
        scenario.move([0.5, 0]);
        expect(scenario.mesh.position.x).toBeLessThanOrEqual(native.maxX);
      }
      expect(scenario.mesh.position.x).toBe(0.3);
      scenario.step(
        { axes: [0.5, 0], buttons: createGamepadButtons([9, true]) },
        0,
      );
      expect(scenario.mesh.position.distanceTo(scenario.origin)).toBeLessThan(
        1e-10,
      );
      expect(scenario.events.filter((event) => event === "start")).toHaveLength(
        1,
      );
      expect(native.dragging).toBe(true);
    },
  );

  integrationTest(
    "Drag resumes without accumulating movement while the parent is singular",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createProjectionScenario(
        "drag",
        cleanup,
        gamepadPolling,
      );
      const { mesh, scene, events, step } = scenario;
      const parent = new Group();
      scene.add(parent);
      parent.add(mesh);
      scenario.acquire();
      step();

      const position = mesh.position.clone();
      const input = { axes: [1, 0, 0, 0] };
      parent.scale.x = 0;
      for (let frame = 0; frame < 2; frame++) {
        step(input, 1 / 60);
        expect(mesh.position).toEqual(position);
        expect(events).toEqual(["start"]);
      }

      parent.scale.x = 1;
      step(input, 1 / 60);
      const reference = createProjectionScenario(
        "drag",
        cleanup,
        gamepadPolling,
      );
      reference.acquire();
      reference.step(input, 1 / 60);
      expect(mesh.position).toEqual(reference.mesh.position);
      expect(events).toEqual(["start", "move"]);
    },
  );

  integrationTest(
    "Drag discards a world position that overflows with finite input",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createProjectionScenario(
        "drag",
        cleanup,
        gamepadPolling,
      );
      scenario.acquire();
      scenario.step({ axes: [Number.MAX_VALUE, 0, 0, 0] }, 1 / 60);
      expect(scenario.mesh.position).toEqual(scenario.origin);
      expect(scenario.events).toEqual(["start"]);

      scenario.step({ axes: [1, 0, 0, 0] }, 1 / 60);
      expect(scenario.projectedPosition().x).toBeCloseTo(2 / 60, 10);
      expect(scenario.events).toEqual(["start", "move"]);
    },
  );

  integrationTest(
    "Drag skips a zero-time frame and emits one event for translation and rotation after zoom",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createProjectionScenario(
        "drag",
        cleanup,
        gamepadPolling,
        {
          zoom: 2,
          crop: true,
          parent: "rotated",
        },
      );
      scenario.acquire();
      const input = { axes: [0.5, -0.5, 0.5, 0] };
      const initial = pose(scenario.mesh);
      scenario.step(input, 0);
      expectPose(scenario.mesh, initial);
      expect(scenario.events).toEqual(["start"]);

      const before = scenario.projectedPosition();
      scenario.step(input);
      const displacement = scenario.projectedPosition().sub(before);
      expect(displacement.x).toBeCloseTo(0.02, 10);
      expect(displacement.y).toBeCloseTo(0.02, 10);
      const nativeRotation = new Quaternion().setFromAxisAngle(
        new Vector3(0, 1, 0).applyQuaternion(scenario.camera.quaternion),
        0.01 * Math.PI,
      );
      expect(scenario.mesh.quaternion.angleTo(nativeRotation)).toBeLessThan(
        1e-7,
      );
      expect(scenario.events).toEqual(["start", "move"]);
    },
  );

  for (const kinds of [
    ["drag", "drag"],
    ["transform", "transform"],
    ["drag", "transform"],
  ] as const) {
    for (const reversed of [false, true]) {
      integrationTest(
        `${kinds.join("/")} isolates projections and lifecycle in slots 0/3 (reversed: ${reversed})`,
        ({ cleanup, gamepadPolling }) => {
          const first = createProjectionScenario(
            kinds[0],
            cleanup,
            gamepadPolling,
            {
              index: 0,
              crop: true,
              parent: "rotated",
            },
          );
          const second = createProjectionScenario(
            kinds[1],
            cleanup,
            gamepadPolling,
            {
              index: 3,
              projection: "orthographic",
              zoom: 3,
              aspect: 3 / 4,
              crop: true,
              parent: "translated",
            },
          );
          const scenarios = reversed ? [second, first] : [first, second];
          const step = (
            input0: GamepadFixtureOptions = {},
            input3: GamepadFixtureOptions = {},
          ) => {
            gamepadPolling.publishFrame([0, input0], [3, input3]);
            for (const scenario of scenarios) {
              scenario.syncMatrices();
              scenario.wrapper.update(0.02);
              scenario.syncMatrices();
            }
          };
          step();
          step(
            {
              buttons:
                kinds[0] === "drag" ? createGamepadButtons([0, true]) : [],
            },
            {
              buttons:
                kinds[1] === "drag" ? createGamepadButtons([0, true]) : [],
            },
          );
          const move = () => {
            const before = [
              first.projectedPosition(),
              second.projectedPosition(),
            ];
            step({ axes: [0.4, -0.3] }, { axes: [0, -0.5] });
            return [
              first.projectedPosition().sub(before[0]),
              second.projectedPosition().sub(before[1]),
            ];
          };
          const original = move();
          first.camera.zoom = 2;
          first.camera.updateProjectionMatrix();
          const updated = move();
          for (let index = 0; index < 2; index += 1) {
            expect(updated[index].distanceTo(original[index])).toBeLessThan(
              1e-10,
            );
          }
          expect(second.camera.zoom).toBe(3);
          expect(original[0].x).toBeCloseTo(0.016, 10);
          expect(original[0].y).toBeCloseTo(0.012, 10);
          expect(original[1].x).toBeCloseTo(0, 10);
          expect(original[1].y).toBeCloseTo(0.02, 10);
          expect(first.events).toEqual(["start", "move", "move"]);
          expect(second.events).toEqual(["start", "move", "move"]);
          first.wrapper.dispose();
          const released = first.mesh.position.clone();
          const before = second.projectedPosition();
          step({ axes: [0.4, -0.3] }, { axes: [0, -0.5] });
          expect(first.mesh.position.distanceTo(released)).toBeLessThan(1e-10);
          expect(first.events).toEqual(["start", "move", "move", "end"]);
          expect(
            second.projectedPosition().sub(before).distanceTo(original[1]),
          ).toBeLessThan(1e-10);
          expect(second.events).toEqual(["start", "move", "move", "move"]);
        },
      );
    }
  }
});

describe("real raycasts and native event snapshots", () => {
  integrationTest(
    "records Drag grab, movement and drop in order",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("drag", cleanup, gamepadPolling);
      scenario.prepareAction();
      scenario.step(scenario.active);
      scenario.step({ buttons: createGamepadButtons([0, true]) });
      expect(scenario.nativeEvents).toEqual([
        {
          type: "dragstart",
          source: "drag-native",
          data: { object: scenario.mesh.uuid, position: [0, 0, 0] },
        },
        {
          type: "drag",
          source: "drag-native",
          data: {
            object: scenario.mesh.uuid,
            position: [expect.closeTo(scenario.expected.position.x, 8), 0, 0],
          },
        },
        {
          type: "dragend",
          source: "drag-native",
          data: {
            object: scenario.mesh.uuid,
            position: [expect.closeTo(scenario.expected.position.x, 8), 0, 0],
          },
        },
      ]);
    },
  );

  integrationTest(
    "retains separate snapshots of Orbit's reused change event",
    ({ cleanup, gamepadPolling }) => {
      const scenario = createScenario("orbit", cleanup, gamepadPolling);
      scenario.step(scenario.active);
      scenario.step(scenario.active);
      expect(scenario.nativeEvents).toHaveLength(2);
      expect(
        scenario.nativeEvents.map((event) => [event.type, event.source]),
      ).toEqual([
        ["change", scenario.camera.uuid],
        ["change", scenario.camera.uuid],
      ]);
      const firstPosition = new Vector3().fromArray(
        scenario.nativeEvents[0].data.position,
      );
      expect(firstPosition.distanceTo(scenario.expected.position)).toBeLessThan(
        1e-8,
      );
      const secondPosition = new Vector3().fromArray(
        scenario.nativeEvents[1].data.position,
      );
      expect(secondPosition.distanceTo(scenario.camera.position)).toBeLessThan(
        1e-8,
      );
      expect(firstPosition.distanceTo(secondPosition)).toBeGreaterThan(0.1);
    },
  );

  for (const hit of [true, false]) {
    integrationTest(
      `Arcball focus uses a real center ray (${hit ? "hit" : "miss"})`,
      ({ cleanup, gamepadPolling }) => {
        const scenario = createScenario("arcball", cleanup, gamepadPolling);
        if (!scenario.focusRaycaster) {
          throw new Error("Missing Arcball raycaster");
        }
        const intersect = vi.spyOn(scenario.focusRaycaster, "intersectObjects");
        const controls = scenario.nativeControls as ArcballControls;
        const events: string[] = [];
        for (const type of ["start", "change", "end"] as const) {
          const listener = () => events.push(type);
          controls.addEventListener(type, listener);
          cleanup.add("listener", () =>
            controls.removeEventListener(type, listener),
          );
        }
        if (!hit) {
          scenario.mesh.position.x = 20;
        }
        scenario.step({ buttons: createGamepadButtons([0, true]) });
        expect(events).toEqual(hit ? ["start", "change", "end"] : []);
        expect(intersect).toHaveBeenCalledOnce();
        const result = intersect.mock.results[0];
        if (result.type !== "return") {
          throw new Error("Raycast did not return");
        }
        const meshHit = result.value.find(
          (intersection) => intersection.object === scenario.mesh,
        );
        if (hit) {
          expect(meshHit?.point.distanceTo(new Vector3(0, 0, 1))).toBeLessThan(
            1e-8,
          );
          expect(
            scenario.camera.position.distanceTo(scenario.initial.position),
          ).toBeGreaterThan(1e-8);
        } else {
          expect(meshHit).toBeUndefined();
          expectPose(scenario.camera, scenario.initial);
        }
      },
    );
  }
});

describe("shared contract infrastructure", () => {
  integrationTest(
    "provides real dimensions and a mesh hit by a center ray",
    ({ cleanup }) => {
      const { camera, element, mesh } = createThreeEnvironment(cleanup);
      expect(element.clientWidth).toBe(800);
      expect(element.clientHeight).toBe(600);
      expect(element.getBoundingClientRect().width).toBe(800);
      expect(element.getBoundingClientRect().height).toBe(600);
      const raycaster = new Raycaster();
      raycaster.setFromCamera(new Vector2(), camera);
      expect(raycaster.intersectObject(mesh)[0]?.object).toBe(mesh);
    },
  );

  integrationTest(
    "publishes independent snapshots in real slots regardless of entry order",
    ({ gamepadPolling }) => {
      const options = {
        axes: [0.5, 0, 0, 0],
        buttons: createGamepadButtons([0, true]).map((button) => ({
          ...button,
        })),
      };
      gamepadPolling.publishFrame([3, options], [0]);
      const first = gamepadPolling.gamepads[3];
      expect(gamepadPolling.gamepads.map((pad) => pad?.index ?? null)).toEqual([
        0,
        null,
        null,
        3,
      ]);
      options.axes[0] = -0.5;
      options.buttons[0].value = 0;
      gamepadPolling.publishFrame([3, options]);
      const second = gamepadPolling.gamepads[3];
      expect(first).not.toBe(second);
      expect(first?.axes[0]).toBe(0.5);
      expect(first?.buttons[0].value).toBe(1);
      expect(second?.axes[0]).toBe(-0.5);
      expect(second?.timestamp).toBe(2);
      expect(gamepadPolling.gamepads[0]).toBeNull();
      gamepadPolling.publishFrame();
      expect(gamepadPolling.gamepads).toEqual([]);
    },
  );

  integrationTest(
    "rejects invalid or duplicate fixture slots",
    ({ gamepadPolling }) => {
      expect(() => gamepadPolling.publishFrame([-1])).toThrow(RangeError);
      expect(() => gamepadPolling.publishFrame([1.5])).toThrow(RangeError);
      expect(() => gamepadPolling.publishFrame([0], [0])).toThrow("Duplicate");
    },
  );

  integrationTest(
    "copies reused event data and detaches collectors",
    ({ cleanup }) => {
      const dispatcher = new EventDispatcher<{
        change: { point: Vector3; object: Object3D };
      }>();
      const { mesh } = createThreeEnvironment(cleanup);
      const event = {
        type: "change" as const,
        point: new Vector3(1, 2, 3),
        object: mesh,
      };
      const events = collectEvents(
        cleanup,
        dispatcher,
        ["change"],
        "native",
        (value) => ({
          object: value.object.uuid,
          point: value.point.toArray(),
        }),
      );
      dispatcher.dispatchEvent(event);
      event.point.x = 9;
      dispatcher.dispatchEvent(event);
      expect(events).toEqual([
        {
          type: "change",
          source: "native",
          data: { object: mesh.uuid, point: [1, 2, 3] },
        },
        {
          type: "change",
          source: "native",
          data: { object: mesh.uuid, point: [9, 2, 3] },
        },
      ]);
      cleanup.dispose();
      dispatcher.dispatchEvent(event);
      expect(events).toHaveLength(2);
    },
  );

  integrationTest(
    "updates a Transform helper after scene and object changes",
    ({ cleanup }) => {
      const { camera, element, scene, mesh, syncMatrices } =
        createThreeEnvironment(cleanup);
      // Runtime fields updated by the real helper are omitted from @types/three.
      const controls = new TransformControls(
        camera,
        element,
      ) as TransformControls & {
        worldPosition: Vector3;
        cameraPosition: Vector3;
      };
      cleanup.add("native", () => controls.dispose());
      controls.attach(mesh);
      scene.add(controls.getHelper());
      mesh.position.set(1, 2, 3);
      syncMatrices();
      expect(
        controls.worldPosition.distanceTo(mesh.getWorldPosition(new Vector3())),
      ).toBeLessThan(1e-8);
      expect(controls.cameraPosition.distanceTo(camera.position)).toBeLessThan(
        1e-8,
      );
    },
  );

  integrationTest(
    "cleans up after a controlled assertion failure",
    ({ cleanup }) => {
      const { element, mesh } = createThreeEnvironment(cleanup);
      const dispose = vi.spyOn(mesh.geometry, "dispose");
      expect(() => {
        try {
          expect(element.clientWidth).toBe(0);
        } finally {
          cleanup.dispose();
        }
      }).toThrow();
      expect(element.isConnected).toBe(false);
      expect(dispose).toHaveBeenCalledOnce();
    },
  );

  integrationTest(
    "continues ordered cleanup after a disposer fails",
    ({ cleanup }) => {
      const calls: string[] = [];
      cleanup.add("dom", () => {
        calls.push("dom");
      });
      cleanup.add("native", () => {
        calls.push("native");
      });
      cleanup.add("wrapper", () => {
        calls.push("wrapper");
        throw new Error("controlled");
      });
      cleanup.add("listener", () => {
        calls.push("listener");
      });
      expect(() => cleanup.dispose()).toThrow(AggregateError);
      expect(calls).toEqual(["wrapper", "listener", "native", "dom"]);
      cleanup.dispose();
      expect(calls).toHaveLength(4);
    },
  );
});
