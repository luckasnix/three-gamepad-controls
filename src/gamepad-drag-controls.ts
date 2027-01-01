import {
  type Camera,
  type Intersection,
  Matrix4,
  type Object3D,
  Quaternion,
  Vector2,
  Vector3,
} from "three";
import type { DragControls } from "three/addons/controls/DragControls.js";

import { GAMEPAD_AXIS, GAMEPAD_BUTTON } from "./core.ts";
import {
  GamepadControls,
  type GamepadControlsOptions,
} from "./gamepad-controls.ts";
import {
  DEFAULT_GAMEPAD_STICK_PIPELINE,
  type GamepadStickBinding,
  type GamepadStickBindingOptions,
  resolveGamepadStickBinding,
} from "./gamepad-stick-processing.ts";
import { getCameraViewSize } from "./three-utils.ts";

/**
 * Configuration for {@link GamepadDragControls}.
 *
 * Every property has a sensible default, so you only need to pass the properties you want to override.
 */
export type GamepadDragControlsOptions = GamepadControlsOptions & {
  /**
   * Screen-relative translation speed multiplier. At full processed input,
   * `1` moves one effective viewport width or height per second on each axis.
   * @default 1.0
   */
  dragSpeed: number;

  /**
   * Multiplier on `DragControls.rotateSpeed` for rotation.
   * @default 1.0
   */
  rotateSpeed: number;

  /**
   * Stick binding used for screen-relative dragging.
   * @default Left stick with the default stick pipeline
   */
  dragStick: GamepadStickBindingOptions;

  /**
   * Stick binding used for object rotation.
   * @default Right stick with the default stick pipeline
   */
  rotateStick: GamepadStickBindingOptions;

  /**
   * Button index for grabbing and dropping the object under the center reticle.
   * @default 0 - South face button
   */
  buttonSelect: number;
};

type ResolvedGamepadDragControlsOptions = Omit<
  GamepadDragControlsOptions,
  "dragStick" | "rotateStick"
> & {
  dragStick: GamepadStickBinding;
  rotateStick: GamepadStickBinding;
};

// Default options merged in the constructor when no explicit configuration is provided.
const DEFAULT_DRAG_OPTIONS: ResolvedGamepadDragControlsOptions = {
  dragSpeed: 1.0,
  rotateSpeed: 1.0,
  dragStick: {
    xAxis: GAMEPAD_AXIS.LeftX,
    yAxis: GAMEPAD_AXIS.LeftY,
    pipeline: DEFAULT_GAMEPAD_STICK_PIPELINE,
  },
  rotateStick: {
    xAxis: GAMEPAD_AXIS.RightX,
    yAxis: GAMEPAD_AXIS.RightY,
    pipeline: DEFAULT_GAMEPAD_STICK_PIPELINE,
  },
  buttonSelect: GAMEPAD_BUTTON.South,
};

type DragControlsWithCamera = DragControls & {
  // Camera used by DragControls for raycasting.
  object: Camera;
};

type GroupLikeObject = Object3D & {
  // Runtime flag set by Three.js `Group` instances.
  isGroup?: boolean;
};

const isFinitePosition = ({ x, y, z }: Vector3): boolean =>
  Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);

// Skip whole turns before trigonometric rounding can introduce drift.
const rotationAngle = (angle: number): number =>
  angle % (2 * Math.PI) === 0 ? 0 : angle;

// Component comparisons preserve changes too small for Quaternion.angleTo().
const sameOrientation = (a: Quaternion, b: Quaternion): boolean =>
  a.equals(b) || (a.x === -b.x && a.y === -b.y && a.z === -b.z && a.w === -b.w);

/**
 * Adds gamepad support to Three.js `DragControls`.
 *
 * The center of the viewport acts as a logical reticle. Press the select button
 * once to grab the centered object and again to drop it.
 */
export class GamepadDragControls extends GamepadControls {
  readonly #controls: DragControlsWithCamera;
  readonly #options: ResolvedGamepadDragControlsOptions;
  readonly #centerNdc: Vector2;
  readonly #intersections: Intersection[];
  readonly #parentInverse: Matrix4;
  readonly #selectedWorldPosition: Vector3;
  readonly #nextWorldPosition: Vector3;
  readonly #selectedLocalPosition: Vector3;
  readonly #previousQuaternion: Quaternion;
  readonly #cameraRight: Vector3;
  readonly #cameraUp: Vector3;
  readonly #cameraToSelected: Vector3;
  readonly #viewSize: Vector2;
  #hovered: Object3D | null = null;
  #selected: Object3D | null = null;

  /**
   * @param controls - A Three.js `DragControls` instance.
   * @param options - Optional overrides for the default behavior.
   *                  Any property not provided falls back to its default value.
   */
  constructor(
    controls: DragControls,
    options?: Partial<GamepadDragControlsOptions>,
  ) {
    super(options);
    this.#controls = controls as DragControlsWithCamera;
    this.#options = {
      ...DEFAULT_DRAG_OPTIONS,
      ...options,
      dragStick: resolveGamepadStickBinding(
        DEFAULT_DRAG_OPTIONS.dragStick,
        options?.dragStick,
      ),
      rotateStick: resolveGamepadStickBinding(
        DEFAULT_DRAG_OPTIONS.rotateStick,
        options?.rotateStick,
      ),
    };
    this.#centerNdc = new Vector2(0, 0);
    this.#intersections = [];
    this.#parentInverse = new Matrix4();
    this.#selectedWorldPosition = new Vector3();
    this.#nextWorldPosition = new Vector3();
    this.#selectedLocalPosition = new Vector3();
    this.#previousQuaternion = new Quaternion();
    this.#cameraRight = new Vector3();
    this.#cameraUp = new Vector3();
    this.#cameraToSelected = new Vector3();
    this.#viewSize = new Vector2();
  }

  /**
   * Maps the current gamepad state to `DragControls` hover, grab/drop, drag,
   * and rotate behavior.
   *
   * @param deltaTime - Seconds since the last frame.
   */
  protected override onUpdate(deltaTime: number): void {
    const selectStarted = this.gamepadInput.wasPressed(
      this.#options.buttonSelect,
    );
    if (!this.#canApplyInput()) {
      return;
    }
    const selected = this.#selected;
    if (selected !== null) {
      if (selectStarted) {
        this.#releaseSelected();
        // A dragend listener may have disabled the native control.
        this.#canApplyInput();
        return;
      }
      this.#updateSelected(selected, deltaTime);
      return;
    }
    const hit = this.#intersectCenter();
    this.#updateHover(hit?.object ?? null);
    if (!this.#canApplyInput()) {
      return;
    }
    if (selectStarted && hit !== undefined) {
      this.#grabObject(hit.object);
      // A dragstart listener may have disabled the native control.
      this.#canApplyInput();
    }
  }

  /**
   * Disables gamepad updates, releases selection, and removes hover state.
   */
  public override dispose(): void {
    super.dispose();
    this.#releaseSelected();
    this.#clearHover();
  }

  /**
   * Releases the selected object if the active gamepad disconnects mid-drag.
   *
   * @param gamepad - The gamepad that just disconnected.
   */
  protected override onGamepadDisconnected(gamepad: Gamepad): void {
    this.#releaseSelected();
    this.#clearHover();
    super.onGamepadDisconnected(gamepad);
  }

  #canApplyInput(): boolean {
    if (!this.#controls.enabled) {
      this.#releaseSelected();
      this.#clearHover();
      return false;
    }
    return this.enabled && this.gamepad !== null;
  }

  /**
   * Updates the selected object from gamepad drag and rotation input.
   *
   * @param selected - Object selected for the current update.
   * @param deltaTime - Seconds since the last frame.
   */
  #updateSelected(selected: Object3D, deltaTime: number): void {
    const { dragSpeed, rotateSpeed, dragStick, rotateStick } = this.#options;
    const input = this.gamepadInput;
    const drag = input.stick(
      dragStick.xAxis,
      dragStick.yAxis,
      dragStick.pipeline,
    );
    const rotate = input.stick(
      rotateStick.xAxis,
      rotateStick.yAxis,
      rotateStick.pipeline,
    );
    const dragged = this.#applyDrag(
      selected,
      deltaTime,
      drag.x,
      drag.y,
      dragSpeed,
    );
    const rotated = this.#applyRotation(
      selected,
      deltaTime,
      rotate.x,
      rotate.y,
      rotateSpeed,
    );
    if (dragged || rotated) {
      this.#controls.dispatchEvent({
        type: "drag",
        object: selected,
      });
      this.#canApplyInput();
    }
  }

  /**
   * Moves the selected object in the camera-facing plane.
   *
   * @param selected - Object selected for the current update.
   * @param deltaTime - Seconds since the last frame.
   * @param dragX - Horizontal drag input after dead zone processing.
   * @param dragY - Vertical drag input after dead zone processing.
   * @param dragSpeed - User-configured drag speed multiplier.
   * @returns `true` when the selected object moved.
   */
  #applyDrag(
    selected: Object3D,
    deltaTime: number,
    dragX: number,
    dragY: number,
    dragSpeed: number,
  ): boolean {
    if (dragX === 0 && dragY === 0) {
      return false;
    }
    this.#updateDragCameraState();
    const scale = dragSpeed * deltaTime;
    const deltaX = dragX * this.#viewSize.x * scale;
    const deltaY = -dragY * this.#viewSize.y * scale;
    if (deltaX === 0 && deltaY === 0) {
      return false;
    }
    this.#nextWorldPosition
      .copy(this.#selectedWorldPosition)
      .addScaledVector(this.#cameraRight, deltaX)
      .addScaledVector(this.#cameraUp, deltaY);
    return this.#applySelectedWorldPosition(selected);
  }

  /**
   * Rotates the selected object around camera-relative world axes.
   *
   * @param selected - Object selected for the current update.
   * @param deltaTime - Seconds since the last frame.
   * @param rotateX - Horizontal rotation input after dead zone processing.
   * @param rotateY - Vertical rotation input after dead zone processing.
   * @param rotateSpeed - User-configured rotation speed multiplier.
   * @returns `true` when the selected object rotated.
   */
  #applyRotation(
    selected: Object3D,
    deltaTime: number,
    rotateX: number,
    rotateY: number,
    rotateSpeed: number,
  ): boolean {
    if (rotateX === 0 && rotateY === 0) {
      return false;
    }
    const scale =
      this.#controls.rotateSpeed * rotateSpeed * deltaTime * Math.PI;
    const angleX = rotationAngle(rotateX * scale);
    const angleY = rotationAngle(rotateY * scale);
    if (angleX === 0 && angleY === 0) {
      return false;
    }
    this.#updateCameraAxes();
    this.#previousQuaternion.copy(selected.quaternion);
    if (angleX !== 0) {
      selected.rotateOnWorldAxis(this.#cameraUp, angleX);
    }
    if (angleY !== 0) {
      selected.rotateOnWorldAxis(this.#cameraRight, angleY);
    }
    return !sameOrientation(this.#previousQuaternion, selected.quaternion);
  }

  /**
   * Raycasts from the center of the viewport into DragControls objects.
   *
   * @returns The closest center hit, or `undefined` when nothing is hit.
   */
  #intersectCenter(): Intersection | undefined {
    const controls = this.#controls;
    this.#intersections.length = 0;
    controls.object.updateWorldMatrix(true, false);
    controls.raycaster.setFromCamera(this.#centerNdc, controls.object);
    controls.raycaster.intersectObjects(
      controls.objects,
      controls.recursive,
      this.#intersections,
    );
    return this.#intersections[0];
  }

  /**
   * Updates DragControls hover state for the object under the center reticle.
   *
   * @param object - Object currently under the reticle, or `null`.
   */
  #updateHover(object: Object3D | null): void {
    if (this.#hovered === object) {
      return;
    }
    this.#clearHover();
    if (object === null || !this.#canApplyInput()) {
      return;
    }
    this.#hovered = object;
    this.#controls.dispatchEvent({
      type: "hoveron",
      object,
    });
  }

  // Clears the current hover object and dispatches `hoveroff` when needed.
  #clearHover(): void {
    if (this.#hovered === null) {
      return;
    }
    const object = this.#hovered;
    this.#hovered = null;
    this.#controls.dispatchEvent({
      type: "hoveroff",
      object,
    });
  }

  /**
   * Selects an object and dispatches DragControls `dragstart`.
   *
   * @param object - Object hit by the center reticle.
   */
  #grabObject(object: Object3D): void {
    const selected = this.#getSelectedObject(object);
    selected.updateWorldMatrix(true, false);
    this.#selected = selected;
    this.#selectedWorldPosition.setFromMatrixPosition(selected.matrixWorld);
    this.#controls.dispatchEvent({
      type: "dragstart",
      object: selected,
    });
  }

  // Releases the selected object and dispatches DragControls `dragend`.
  #releaseSelected(): void {
    if (this.#selected === null) {
      return;
    }
    const selected = this.#selected;
    this.#selected = null;
    this.#controls.dispatchEvent({
      type: "dragend",
      object: selected,
    });
  }

  /**
   * Resolves which object should be dragged for a reticle hit.
   *
   * @param object - Object hit by the center reticle.
   * @returns The hit object, or its outermost group when group dragging is enabled.
   */
  #getSelectedObject(object: Object3D): Object3D {
    if (!this.#controls.transformGroup) {
      return object;
    }
    return this.#findOutermostGroup(object) ?? object;
  }

  /**
   * Finds the highest ancestor that is a Three.js `Group`.
   *
   * @param object - Object where the ancestor search starts.
   * @returns The outermost group ancestor, or `null` when none exists.
   */
  #findOutermostGroup(object: Object3D): Object3D | null {
    let group: Object3D | null = null;
    let current: Object3D | null = object;
    while (current !== null) {
      if ((current as GroupLikeObject).isGroup === true) {
        group = current;
      }
      current = current.parent;
    }
    return group;
  }

  // Advance the world-space reference only when the local position is valid.
  #applySelectedWorldPosition(selected: Object3D): boolean {
    const worldPosition = this.#nextWorldPosition;
    if (!isFinitePosition(worldPosition)) {
      return false;
    }
    let localPosition = worldPosition;
    const { parent } = selected;
    if (parent !== null) {
      parent.updateWorldMatrix(true, false);
      const determinant = parent.matrixWorld.determinant();
      if (determinant === 0 || !Number.isFinite(determinant)) {
        return false;
      }
      this.#parentInverse.copy(parent.matrixWorld).invert();
      localPosition = this.#selectedLocalPosition
        .copy(worldPosition)
        .applyMatrix4(this.#parentInverse);
      if (!isFinitePosition(localPosition)) {
        return false;
      }
    }
    // An animated parent may already have supplied the whole displacement.
    const moved = !selected.position.equals(localPosition);
    if (moved) {
      selected.position.copy(localPosition);
    }
    this.#selectedWorldPosition.copy(worldPosition);
    selected.updateMatrixWorld();
    return moved;
  }

  // Preserves the native rotation convention based on the camera's local axes.
  #updateCameraAxes(): void {
    const camera = this.#controls.object;
    camera.updateWorldMatrix(true, false);
    this.#cameraRight
      .set(1, 0, 0)
      .applyQuaternion(camera.quaternion)
      .normalize();
    this.#cameraUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
  }

  // Refreshes world-space drag axes and effective viewport dimensions.
  #updateDragCameraState(): void {
    const camera = this.#controls.object;
    camera.updateWorldMatrix(true, false);
    const view = camera.matrixWorldInverse.elements;
    this.#cameraRight.set(view[0], view[4], view[8]).normalize();
    this.#cameraUp.set(view[1], view[5], view[9]).normalize();
    getCameraViewSize(
      camera,
      this.#selectedWorldPosition,
      this.#viewSize,
      this.#cameraToSelected,
    );
  }
}
