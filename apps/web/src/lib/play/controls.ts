/** What the player is pressing, for the character controller (keyboard and touch). */
export const controls = {
  /** KeyboardEvent.code values held down. */
  keys: new Set<string>(),
  /** The on-screen thumbstick: x right, y forward, length 0..1. */
  stick: [0, 0] as [number, number],
  /** The on-screen jump button is held. */
  jump: false,
};

export function resetControls() {
  controls.keys.clear();
  controls.stick = [0, 0];
  controls.jump = false;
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
