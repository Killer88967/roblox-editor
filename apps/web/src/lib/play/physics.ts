/**
 * The player's character controller for play mode: walking, jumping, gravity, stepping up
 * small ledges and sliding along walls, against parts as oriented boxes. No three.js here
 * (it's tested in Node). Units are studs and seconds, like Roblox.
 */

export type V3 = [number, number, number];

/** A part as an oriented box: center, unit axes (columns of its CFrame) and half size. */
export type Obb = { id: string; c: V3; axes: [V3, V3, V3]; half: V3 };

/** A part from its 4x4 column-major matrix (three.js order) and size. */
export function obbOf(id: string, m: ArrayLike<number>, size: V3): Obb {
  return {
    id,
    c: [m[12], m[13], m[14]],
    axes: [
      [m[0], m[1], m[2]],
      [m[4], m[5], m[6]],
      [m[8], m[9], m[10]],
    ],
    half: [Math.abs(size[0]) / 2, Math.abs(size[1]) / 2, Math.abs(size[2]) / 2],
  };
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** World-space bounding box of an Obb: [min, max]. */
export function aabbOf(b: Obb): [V3, V3] {
  const ext: V3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    for (let a = 0; a < 3; a++) ext[i] += Math.abs(b.axes[a][i]) * b.half[a];
  }
  return [
    [b.c[0] - ext[0], b.c[1] - ext[1], b.c[2] - ext[2]],
    [b.c[0] + ext[0], b.c[1] + ext[1], b.c[2] + ext[2]],
  ];
}

export type Hit = { t: number; normal: V3; id: string };

/**
 * Where a ray (origin o, unit direction d) first enters the box, up to `max` studs. Rays
 * starting inside a box ignore it, so a character overlapping a part can still walk out.
 */
export function rayObb(o: V3, d: V3, max: number, b: Obb): Hit | null {
  const rel = sub(o, b.c);
  let tmin = -Infinity;
  let tmax = Infinity;
  let axis = -1;
  let sign = 1;
  for (let i = 0; i < 3; i++) {
    const ax = b.axes[i];
    const e = dot(ax, rel);
    const f = dot(ax, d);
    const h = b.half[i];
    if (Math.abs(f) < 1e-9) {
      if (e < -h || e > h) return null;
      continue;
    }
    let t1 = (-h - e) / f;
    let t2 = (h - e) / f;
    let s = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      s = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      axis = i;
      sign = s;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (axis < 0 || tmin < 0 || tmin > max) return null;
  const n = b.axes[axis];
  return { t: tmin, normal: [n[0] * sign, n[1] * sign, n[2] * sign], id: b.id };
}

function cast(o: V3, d: V3, max: number, world: Obb[]): Hit | null {
  let best: Hit | null = null;
  for (const b of world) {
    const h = rayObb(o, d, best ? best.t : max, b);
    if (h && (!best || h.t < best.t)) best = h;
  }
  return best;
}

/** Whether two oriented boxes overlap (separating axis test). */
export function obbOverlap(a: Obb, b: Obb): boolean {
  const t = sub(b.c, a.c);
  const axes: V3[] = [...a.axes, ...b.axes];
  for (const u of a.axes) {
    for (const v of b.axes) {
      const c: V3 = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      if (dot(c, c) > 1e-9) axes.push(c);
    }
  }
  for (const L of axes) {
    let ra = 0;
    let rb = 0;
    for (let i = 0; i < 3; i++) {
      ra += a.half[i] * Math.abs(dot(a.axes[i], L));
      rb += b.half[i] * Math.abs(dot(b.axes[i], L));
    }
    if (Math.abs(dot(t, L)) > ra + rb) return false;
  }
  return true;
}

export const GRAVITY = 196.2;
/** From the root part's center down to the feet (R6). */
export const HIP = 3;
/** Ledges up to this high are stepped onto. */
const STEP = 2;
/** Half the character's width, for keeping off walls. */
const RADIUS = 1;
const HEAD = 2;

export type CharacterState = { pos: V3; vy: number; yaw: number; grounded: boolean };

export type MoveInput = {
  /** Wanted direction on the ground (x, z), length 0..1, already turned to face the camera. */
  move: [number, number];
  jump: boolean;
  walkSpeed: number;
  /** Upward speed when jumping. */
  jumpVelocity: number;
};

/** Moves `d` (horizontal) as far as walls allow, sliding along them. */
function slide(pos: V3, d: [number, number], world: Obb[], depth = 0): [number, number] {
  const [dx, dz] = d;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6 || depth > 2) return [0, 0];
  const dir: V3 = [dx / len, 0, dz / len];
  let hit: Hit | null = null;
  // Shins (above steppable ledges), waist and head.
  for (const h of [-HIP + STEP + 0.2, 0, HEAD - 0.3]) {
    const found = cast([pos[0], pos[1] + h, pos[2]], dir, len + RADIUS, world);
    if (found && (!hit || found.t < hit.t)) hit = found;
  }
  if (!hit) return [dx, dz];
  let nx = hit.normal[0];
  let nz = hit.normal[2];
  const nlen = Math.hypot(nx, nz);
  if (nlen < 1e-6) return [dx, dz];
  nx /= nlen;
  nz /= nlen;
  if (dx * nx + dz * nz >= 0) return [dx, dz];
  // Up to the wall, then the rest slides along it.
  const scale = Math.min(1, Math.max(0, hit.t - RADIUS) / len);
  const rx = dx * (1 - scale);
  const rz = dz * (1 - scale);
  const into = rx * nx + rz * nz;
  const moved: V3 = [pos[0] + dx * scale, pos[1], pos[2] + dz * scale];
  const [ax, az] = slide(moved, [rx - nx * into, rz - nz * into], world, depth + 1);
  return [dx * scale + ax, dz * scale + az];
}

const FOOT_OFFSETS: [number, number][] = [
  [0, 0],
  [0.8, 0.8],
  [-0.8, 0.8],
  [0.8, -0.8],
  [-0.8, -0.8],
];

/** The highest floor under (x, z) between the root and `depth` studs below it, if any. */
function floorUnder(pos: V3, depth: number, world: Obb[]): number | null {
  let top: number | null = null;
  for (const [ox, oz] of FOOT_OFFSETS) {
    const o: V3 = [pos[0] + ox, pos[1], pos[2] + oz];
    const h = cast(o, [0, -1, 0], depth, world);
    if (h) top = Math.max(top ?? -Infinity, o[1] - h.t);
  }
  return top;
}

/** One frame of movement. `world` excludes the character itself and parts you walk through. */
export function stepCharacter(
  s: CharacterState,
  input: MoveInput,
  world: Obb[],
  dt: number,
): CharacterState {
  const [mx, mz] = input.move;
  const [dx, dz] = slide(s.pos, [mx * input.walkSpeed * dt, mz * input.walkSpeed * dt], world);
  const pos: V3 = [s.pos[0] + dx, s.pos[1], s.pos[2] + dz];

  let vy = s.vy - GRAVITY * dt;
  let grounded = s.grounded;
  if (input.jump && grounded) {
    vy = input.jumpVelocity;
    grounded = false;
  }
  let dy = vy * dt;

  // Ceiling.
  if (dy > 0) {
    const o: V3 = [pos[0], pos[1] + HEAD - 0.1, pos[2]];
    const h = cast(o, [0, 1, 0], dy + 0.1, world);
    if (h) {
      dy = Math.max(0, h.t - 0.1);
      vy = 0;
    }
  }

  // Floor: snap onto it when falling into it or walking up a step.
  const feet = s.pos[1] - HIP;
  const floor = vy <= 0 ? floorUnder(pos, HIP + Math.max(0, -dy) + 0.2, world) : null;
  if (floor !== null && floor <= feet + STEP + 1e-3 && floor >= pos[1] + dy - HIP - 0.2) {
    pos[1] = floor + HIP;
    vy = 0;
    grounded = true;
  } else {
    pos[1] += dy;
    grounded = false;
  }

  let yaw = s.yaw;
  if (Math.hypot(mx, mz) > 1e-3) {
    const want = Math.atan2(-mx, -mz);
    let diff = want - yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    yaw += diff * Math.min(1, dt * 15);
  }
  return { pos, vy, yaw, grounded };
}

/** The root part's CFrame as a column-major matrix: position plus a turn about Y. */
export function rootMatrix(s: CharacterState): number[] {
  const c = Math.cos(s.yaw);
  const n = Math.sin(s.yaw);
  return [c, 0, -n, 0, 0, 1, 0, 0, n, 0, c, 0, s.pos[0], s.pos[1], s.pos[2], 1];
}

/** Turns a joystick/WASD input (x right, y forward) into ground movement facing the camera. */
export function cameraRelative(input: [number, number], look: V3): [number, number] {
  let fx = look[0];
  let fz = look[2];
  const len = Math.hypot(fx, fz);
  if (len < 1e-6) return [0, 0];
  fx /= len;
  fz /= len;
  // right = forward x up
  const rx = -fz;
  const rz = fx;
  let x = fx * input[1] + rx * input[0];
  let z = fz * input[1] + rz * input[0];
  const m = Math.hypot(x, z);
  if (m > 1) {
    x /= m;
    z /= m;
  }
  return [x, z];
}

// --- R6 animation -----------------------------------------------------------------------

/** R6 limbs: where each sits from the root, and the joint it swings around. */
const R6: Record<string, { offset: V3; pivot: V3 }> = {
  Torso: { offset: [0, 0, 0], pivot: [0, 0, 0] },
  Head: { offset: [0, 1.5, 0], pivot: [0, 1, 0] },
  "Left Arm": { offset: [-1.5, 0, 0], pivot: [-1.5, 0.5, 0] },
  "Right Arm": { offset: [1.5, 0, 0], pivot: [1.5, 0.5, 0] },
  "Left Leg": { offset: [-0.5, -2, 0], pivot: [-0.5, -1, 0] },
  "Right Leg": { offset: [0.5, -2, 0], pivot: [0.5, -1, 0] },
};
export const R6_LIMBS = new Set(Object.keys(R6));

export type PoseInput = {
  /** Seconds since play started. */
  time: number;
  /** Walk cycle phase (advanced by how far the character walked). */
  phase: number;
  /** 0 standing .. 1 walking at full speed. */
  walk: number;
  airborne: boolean;
};

/** How far each limb swings forward (radians, about the character's right axis). */
export function r6Angles(p: PoseInput): Record<string, number> {
  const swing = Math.sin(p.phase) * 0.9 * p.walk;
  const idle = Math.sin(p.time * 1.6) * 0.04 * (1 - p.walk);
  if (p.airborne) {
    // Arms up, legs a little apart, like Roblox's jump/fall pose.
    return {
      "Left Arm": Math.PI * 0.9,
      "Right Arm": Math.PI * 0.9,
      "Left Leg": 0.2,
      "Right Leg": -0.2,
    };
  }
  return {
    "Left Arm": -swing + idle,
    "Right Arm": swing + idle,
    "Left Leg": swing,
    "Right Leg": -swing,
  };
}

/**
 * A limb's CFrame (column-major) for a pose: the root's CFrame, then the limb turned about
 * its joint. Null for parts that aren't R6 limbs.
 */
export function r6LimbMatrix(
  root: ArrayLike<number>,
  name: string,
  angle: number,
): number[] | null {
  const limb = R6[name];
  if (!limb) return null;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // Rotation about X (column-major), positive swings the limb's lower end forward (-Z),
  // then placed so the joint stays put: translation = pivot + R * (offset - pivot).
  const [px, py, pz] = limb.pivot;
  const rx = limb.offset[0] - px;
  const ry = limb.offset[1] - py;
  const rz = limb.offset[2] - pz;
  const local = [
    1,
    0,
    0,
    0,
    0,
    c,
    s,
    0,
    0,
    -s,
    c,
    0,
    px + rx,
    py + c * ry - s * rz,
    pz + s * ry + c * rz,
    1,
  ];
  return mul(root, local);
}

function mul(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array<number>(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}
