/**
 * Play mode physics with Rapier: unanchored parts are rigid bodies that fall, tumble, stack
 * and get pushed. Parts joined by welds (Weld, WeldConstraint, Motor6D, …) form one
 * assembly that moves as a whole, like Roblox; an assembly with an anchored part doesn't
 * fall but can still be moved by scripts (it's kinematic, so it pushes things). The
 * player's character is a kinematic box that pushes parts too. Units: studs, seconds.
 */
import type RAPIER_NS from "@dimforge/rapier3d-compat";

type Rapier = typeof RAPIER_NS;
type V3 = [number, number, number];
type Quat = { x: number; y: number; z: number; w: number };

export type WorldPart = {
  id: string;
  shape: string;
  size: V3;
  /** CFrame as a 4x4 column-major matrix. */
  matrix: number[];
  anchored: boolean;
  canCollide: boolean;
  canTouch: boolean;
  density: number;
  friction: number;
  elasticity: number;
};

export const GRAVITY = 196.2;
const STEP = 1 / 60;

type Assembly = {
  root: string;
  body: RAPIER_NS.RigidBody;
  dynamic: boolean;
  /** Each part's CFrame relative to the root's. */
  parts: { id: string; rel: number[] }[];
};

// --- small matrix helpers (column-major 4x4) -------------------------------------------

function mul(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}

/** Inverse of a rigid transform (rotation + translation). */
function invRigid(m: ArrayLike<number>): number[] {
  const t: V3 = [m[12], m[13], m[14]];
  // Transposed rotation.
  const r = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
  return [
    r[0],
    r[1],
    r[2],
    0,
    r[3],
    r[4],
    r[5],
    0,
    r[6],
    r[7],
    r[8],
    0,
    -(r[0] * t[0] + r[3] * t[1] + r[6] * t[2]),
    -(r[1] * t[0] + r[4] * t[1] + r[7] * t[2]),
    -(r[2] * t[0] + r[5] * t[1] + r[8] * t[2]),
    1,
  ];
}

function quatOf(m: ArrayLike<number>): Quat {
  const [m00, m10, m20, , m01, m11, m21, , m02, m12, m22] = Array.from(m);
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = s / 4;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = s / 4;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = s / 4;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = s / 4;
  }
  const n = Math.hypot(x, y, z, w) || 1;
  return { x: x / n, y: y / n, z: z / n, w: w / n };
}

function matrixOf(t: { x: number; y: number; z: number }, q: Quat): number[] {
  const { x, y, z, w } = q;
  const xx = x * x,
    yy = y * y,
    zz = z * z;
  const xy = x * y,
    xz = x * z,
    yz = y * z,
    wx = w * x,
    wy = w * y,
    wz = w * z;
  return [
    1 - 2 * (yy + zz),
    2 * (xy + wz),
    2 * (xz - wy),
    0,
    2 * (xy - wz),
    1 - 2 * (xx + zz),
    2 * (yz + wx),
    0,
    2 * (xz + wy),
    2 * (yz - wx),
    1 - 2 * (xx + yy),
    0,
    t.x,
    t.y,
    t.z,
    1,
  ];
}

const qmul = (a: Quat, b: Quat): Quat => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
/** Roblox cylinders run along X; Rapier's along Y. */
const CYLINDER_TURN: Quat = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };

function shapeDesc(R: Rapier, p: WorldPart): RAPIER_NS.ColliderDesc | null {
  const [sx, sy, sz] = p.size.map((n) => Math.max(Math.abs(n), 0.05));
  const hx = sx / 2,
    hy = sy / 2,
    hz = sz / 2;
  switch (p.shape) {
    case "ball":
      return R.ColliderDesc.ball(Math.min(sx, sy, sz) / 2);
    case "cylinder":
      return R.ColliderDesc.cylinder(hx, Math.min(sy, sz) / 2);
    case "wedge":
      // Tall at the back (+Z), slope facing the front (-Z).
      return R.ColliderDesc.convexHull(
        new Float32Array([
          -hx,
          -hy,
          -hz,
          hx,
          -hy,
          -hz,
          -hx,
          -hy,
          hz,
          hx,
          -hy,
          hz,
          -hx,
          hy,
          hz,
          hx,
          hy,
          hz,
        ]),
      );
    case "cornerWedge":
      // Square base, peak above the right-front corner.
      return R.ColliderDesc.convexHull(
        new Float32Array([-hx, -hy, -hz, hx, -hy, -hz, -hx, -hy, hz, hx, -hy, hz, hx, hy, -hz]),
      );
    default:
      return R.ColliderDesc.cuboid(hx, hy, hz);
  }
}

/** Groups parts joined by welds: part id -> assembly root id. */
function assemblies(parts: WorldPart[], joints: [string, string][]) {
  const parent = new Map(parts.map((p) => [p.id, p.id]));
  const find = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(id, r);
    return r;
  };
  for (const [a, b] of joints) {
    if (!parent.has(a) || !parent.has(b)) continue;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  }
  const groups = new Map<string, WorldPart[]>();
  for (const p of parts) {
    const r = find(p.id);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = []));
    g.push(p);
  }
  return [...groups.values()];
}

export class PhysicsWorld {
  private world: RAPIER_NS.World;
  private events: RAPIER_NS.EventQueue;
  private list: Assembly[] = [];
  private byRoot = new Map<string, Assembly>();
  private colliderPart = new Map<number, { id: string; touch: boolean }>();
  private character: RAPIER_NS.RigidBody | null = null;
  private acc = 0;
  private R: Rapier;

  private constructor(R: Rapier) {
    this.R = R;
    this.world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = STEP;
    this.events = new R.EventQueue(true);
  }

  /** Loads Rapier (only when play mode needs it) and makes an empty world. */
  static async create(): Promise<PhysicsWorld> {
    const mod = await import("@dimforge/rapier3d-compat");
    const R = (mod.default ?? mod) as Rapier;
    await R.init();
    return new PhysicsWorld(R);
  }

  /** The assembly a part's root is, if it moves (dynamic). */
  dynamicRoots() {
    return this.list.filter((a) => a.dynamic).map((a) => a.root);
  }

  /** Assemblies whose root is an anchored part (moved only by scripts). */
  kinematicRoots() {
    return this.list.filter((a) => !a.dynamic).map((a) => a.root);
  }

  /**
   * (Re)builds every body from the place's parts and joints. Moving assemblies keep their
   * velocity across rebuilds (matched by root part).
   */
  build(parts: WorldPart[], joints: [string, string][]) {
    const velocities = new Map<string, { lin: RAPIER_NS.Vector; ang: RAPIER_NS.Vector }>();
    for (const a of this.list) {
      if (a.dynamic) velocities.set(a.root, { lin: a.body.linvel(), ang: a.body.angvel() });
      this.world.removeRigidBody(a.body);
    }
    this.list = [];
    this.byRoot.clear();
    this.colliderPart.clear();
    const R = this.R;

    for (const group of assemblies(parts, joints)) {
      const anchored = group.find((p) => p.anchored);
      const root = anchored ?? group.reduce((a, b) => (volume(b) > volume(a) ? b : a));
      const dynamic = !anchored;
      const desc = dynamic ? R.RigidBodyDesc.dynamic() : R.RigidBodyDesc.kinematicPositionBased();
      desc.setTranslation(root.matrix[12], root.matrix[13], root.matrix[14]);
      desc.setRotation(quatOf(root.matrix));
      if (dynamic) desc.setCcdEnabled(true);
      const body = this.world.createRigidBody(desc);
      const v = velocities.get(root.id);
      if (v && dynamic) {
        body.setLinvel(v.lin, true);
        body.setAngvel(v.ang, true);
      }
      const inv = invRigid(root.matrix);
      const a: Assembly = { root: root.id, body, dynamic, parts: [] };
      for (const p of group) {
        const rel = mul(inv, p.matrix);
        a.parts.push({ id: p.id, rel });
        const shape = shapeDesc(R, p);
        if (!shape) continue;
        let q = quatOf(rel);
        if (p.shape === "cylinder") q = qmul(q, CYLINDER_TURN);
        shape
          .setTranslation(rel[12], rel[13], rel[14])
          .setRotation(q)
          .setDensity(Math.max(p.density, 0.01))
          .setFriction(p.friction)
          .setRestitution(p.elasticity)
          .setSensor(!p.canCollide);
        if (p.canTouch) shape.setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
        const collider = this.world.createCollider(shape, body);
        this.colliderPart.set(collider.handle, { id: p.id, touch: p.canTouch });
      }
      this.list.push(a);
      this.byRoot.set(root.id, a);
    }
  }

  /** The character as a kinematic box (from the root part's CFrame), or none. */
  setCharacter(root: number[] | null) {
    if (!root) {
      if (this.character) this.world.removeRigidBody(this.character);
      this.character = null;
      return;
    }
    if (!this.character) {
      const body = this.world.createRigidBody(
        this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(root[12], root[13], root[14]),
      );
      this.world.createCollider(
        this.R.ColliderDesc.cuboid(1, 2.5, 0.5).setTranslation(0, -0.5, 0),
        body,
      );
      this.character = body;
    }
    this.character.setNextKinematicTranslation({ x: root[12], y: root[13], z: root[14] });
    this.character.setNextKinematicRotation(quatOf(root));
  }

  /** A script moved an anchored assembly's root: move the kinematic body there. */
  moveKinematic(root: string, matrix: number[]) {
    const a = this.byRoot.get(root);
    if (!a || a.dynamic) return;
    a.body.setNextKinematicTranslation({ x: matrix[12], y: matrix[13], z: matrix[14] });
    a.body.setNextKinematicRotation(quatOf(matrix));
  }

  /** A script teleported a moving assembly (set its CFrame): put the body there, at rest. */
  teleport(root: string, matrix: number[]) {
    const a = this.byRoot.get(root);
    if (!a || !a.dynamic) return;
    a.body.setTranslation({ x: matrix[12], y: matrix[13], z: matrix[14] }, true);
    a.body.setRotation(quatOf(matrix), true);
    a.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    a.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  /** Sets a moving assembly's velocity (AssemblyLinearVelocity / ApplyImpulse from scripts). */
  setVelocity(root: string, v: V3) {
    const a = this.byRoot.get(root);
    if (a?.dynamic) a.body.setLinvel({ x: v[0], y: v[1], z: v[2] }, true);
  }

  /**
   * Advances time in fixed 1/60 s steps. Returns the new CFrame of every part that moved,
   * and contacts that started or ended between parts that can touch.
   */
  step(dt: number) {
    this.acc = Math.min(this.acc + dt, STEP * 4);
    const touches: { a: string; b: string; started: boolean }[] = [];
    let steps = 0;
    while (this.acc >= STEP && steps < 4) {
      this.world.step(this.events);
      this.acc -= STEP;
      steps++;
      this.events.drainCollisionEvents((h1, h2, started) => {
        const a = this.colliderPart.get(h1);
        const b = this.colliderPart.get(h2);
        if (a && b && a.touch && b.touch) touches.push({ a: a.id, b: b.id, started });
      });
    }
    const moved = new Map<string, number[]>();
    if (steps > 0) {
      for (const a of this.list) {
        if (!a.dynamic || a.body.isSleeping()) continue;
        const m = matrixOf(a.body.translation(), a.body.rotation());
        for (const p of a.parts) moved.set(p.id, mul(m, p.rel));
      }
    }
    return { moved, touches };
  }

  dispose() {
    this.world.free();
    this.events.free();
  }
}

const volume = (p: WorldPart) => Math.abs(p.size[0] * p.size[1] * p.size[2]);
