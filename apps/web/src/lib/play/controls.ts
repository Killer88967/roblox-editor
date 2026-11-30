/** What the player is pressing, for the character controller (keyboard and touch). */
export const controls = {
  /** KeyboardEvent.code values held down. */
  keys: new Set<string>(),
  /** The on-screen thumbstick: x right, y forward, length 0..1. */
  stick: [0, 0] as [number, number],
  /** The on-screen jump button is held. */
  jump: false,
  /** Shift-lock is on (camera over the shoulder, character faces where it looks). */
  shiftLock: false,
  /** Mouse movement while the pointer is locked, not yet applied to the camera. */
  look: [0, 0] as [number, number],
  /** Parts drawn hidden for the local player (its own character in first person). */
  localHidden: new Set<string>(),
  /** The 3D view's canvas, for pointer lock. */
  canvas: null as HTMLCanvasElement | null,
};

/** Locks the pointer to the 3D view (needs a click or key press to allow it). */
export function lockPointer(on: boolean) {
  const canvas = controls.canvas;
  if (!canvas) return;
  if (on && document.pointerLockElement !== canvas) {
    try {
      const p = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch {
      // Not supported (iPad Safari) or not allowed right now.
    }
  } else if (!on && document.pointerLockElement === canvas) {
    document.exitPointerLock();
  }
}

export function toggleShiftLock() {
  controls.shiftLock = !controls.shiftLock;
  lockPointer(controls.shiftLock);
}

export function resetControls() {
  controls.keys.clear();
  controls.stick = [0, 0];
  controls.jump = false;
  controls.look = [0, 0];
}

/** Movement from WASD / arrow keys plus the thumbstick: [x right, y forward]. */
export function moveInput(): [number, number] {
  const k = controls.keys;
  let x =
    (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
  let y =
    (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
  x += controls.stick[0];
  y += controls.stick[1];
  const len = Math.hypot(x, y);
  return len > 1 ? [x / len, y / len] : [x, y];
}

export const jumpHeld = () => controls.jump || controls.keys.has("Space");
