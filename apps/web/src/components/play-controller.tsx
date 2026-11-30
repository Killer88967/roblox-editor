"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useEditor } from "@/stores/editor";
import { playLog, playSession } from "@/stores/play";
import { PlayAudio, type SoundState } from "@/lib/play/audio";
import { assetIdOf, assetUrl } from "@/lib/asset-id";
import { controls, jumpHeld, lockPointer, moveInput } from "@/lib/play/controls";
import {
  aabbOf,
  cameraRelative,
  GRAVITY,
  obbOf,
  obbOverlap,
  r6Angles,
  r6LimbMatrix,
  R6_LIMBS,
  rootMatrix,
  stepCharacter,
  type CharacterState,
  type Obb,
  type V3,
} from "@/lib/play/physics";
import type { NodeInfo, RenderPart, Value } from "@/lib/types";
import { PhysicsWorld, type WorldPart } from "@/lib/play/world";

/**
 * Play mode's client, like Roblox's player scripts: walks the character with WASD/arrows
 * (or the on-screen stick), jumps with Space, fires Touched/TouchEnded, respawns after
 * dying, and runs the camera (following the character, or workspace.CurrentCamera's CFrame
 * when a script makes it Scriptable). The camera's CFrame is written back for scripts.
 */

const CAMERA_SCRIPTABLE = 6;
/** Player.CameraMode: LockFirstPerson. */
const LOCK_FIRST_PERSON = 1;
/** UserInputService.MouseBehavior: LockCenter, LockCurrentPosition. */
const MOUSE_LOCKED = new Set([1, 2]);
const SHOULDER = 1.75;
/** Joints that weld parts into one assembly. */
const JOINTS = new Set([
  "Weld",
  "WeldConstraint",
  "ManualWeld",
  "Motor6D",
  "Motor",
  "Snap",
  "Glue",
  "ManualGlue",
  "Rotate",
  "RotateP",
  "RotateV",
]);
/** How often the physics world checks for new, removed or (un)anchored parts. */
const SCAN_INTERVAL = 0.5;

type Physics = {
  world: PhysicsWorld | null;
  signature: string;
  nextScan: number;
  /** Render data last seen per anchored root (a new object means a script moved it). */
  kinematic: Map<string, RenderPart>;
  /** CFrames we wrote per moving part (anything else means a script teleported it). */
  written: Map<string, number[]>;
  /** AssemblyLinearVelocity last seen per moving root. */
  velocity: Map<string, string>;
};
const CAMERA_FIXED = 0;
const RESPAWN_TIME = 5;
const FALLEN_HEIGHT = -500;
const NEAR = 60;

const refOf = (v: unknown) => {
  const value = v as Value | undefined;
  return value?.type === "Ref" ? value.value : undefined;
};
const numberOf = (v: unknown, fallback: number) => {
  const value = v as Value | undefined;
  return value && typeof value.value === "number" ? value.value : fallback;
};
const boolOf = (v: unknown, fallback: boolean) => {
  const value = v as Value | undefined;
  return value?.type === "Bool" ? value.value : fallback;
};

/** A CFrame value as a column-major matrix. */
function matrixOf(v: unknown): number[] | null {
  const value = v as Value | undefined;
  if (value?.type !== "CFrame") return null;
  const [r0, r1, r2] = value.value.orientation;
  const p = value.value.position;
  return [
    r0[0],
    r1[0],
    r2[0],
    0,
    r0[1],
    r1[1],
    r2[1],
    0,
    r0[2],
    r1[2],
    r2[2],
    0,
    p[0],
    p[1],
    p[2],
    1,
  ];
}

function cframeOf(m: ArrayLike<number>): Value {
  return {
    type: "CFrame",
    value: {
      position: [m[12], m[13], m[14]],
      orientation: [
        [m[0], m[4], m[8]],
        [m[1], m[5], m[9]],
        [m[2], m[6], m[10]],
      ],
    },
  };
}

function descendants(nodes: Map<string, NodeInfo>, id: string): string[] {
  const out: string[] = [];
  const stack = [...(nodes.get(id)?.children ?? [])];
  while (stack.length) {
    const c = stack.pop()!;
    out.push(c);
    stack.push(...(nodes.get(c)?.children ?? []));
  }
  return out;
}

/** Per part (by render data object): its box, bounds and collision flags. */
const boxCache = new WeakMap<RenderPart, { obb: Obb; aabb: [V3, V3] }>();
function boxOf(p: RenderPart) {
  let b = boxCache.get(p);
  if (!b) {
    const obb = obbOf(p.id, p.matrix, p.size);
    b = { obb, aabb: aabbOf(obb) };
    boxCache.set(p, b);
  }
  return b;
}

type Orbit = {
  target: THREE.Vector3;
  enabled: boolean;
  enablePan: boolean;
  minDistance: number;
  maxDistance: number;
  update: () => void;
};

/** The camera and OrbitControls, read when needed (not render values). */
const parts3 = (state: { camera: THREE.Camera; controls: unknown }) => ({
  camera: state.camera as THREE.PerspectiveCamera,
  orbit: state.controls as Orbit | null,
});

type ClientState = {
  character?: string;
  move: CharacterState;
  deadAt: number | null;
  time: number;
  touching: Set<string>;
  running: boolean;
  /** Walk cycle phase and how much of a walk (0..1) the limbs are doing. */
  phase: number;
  walk: number;
  moveDir: string;
  cameraMode: "follow" | "script" | null;
  target: THREE.Vector3 | null;
  lastCamera: string;
  flags: Map<string, { collide: boolean; touch: boolean }>;
};

/** A property's plain value from the play copy (for event arguments). */
function editorValue(id: string, key: string) {
  const v = useEditor.getState().editor?.property(id, key) as Value | undefined;
  return v && "value" in v ? (v.value as unknown) : null;
}

/** Services where Sounds can play (with PlayerGui and the character). */
const SOUND_HOMES = new Set(["Workspace", "SoundService"]);

/** Plays every Sound whose Playing is on, where Sounds play, and writes back TimePosition. */
function updateSounds(
  audio: PlayAudio,
  camera: THREE.Camera,
  editor: { property(id: string, key: string): unknown },
  nodes: Map<string, NodeInfo>,
  parts: Map<string, RenderPart>,
  rootId: string,
  playerGui: string,
  character: string | undefined,
  ops: unknown[],
) {
  const pos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const fwd = new THREE.Vector3();
  camera.getWorldDirection(fwd);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  audio.listener([pos.x, pos.y, pos.z], [fwd.x, fwd.y, fwd.z], [up.x, up.y, up.z]);

  const alive = new Set<string>();
  for (const [id, n] of nodes) {
    if (n.class !== "Sound") continue;
    // Only Sounds somewhere that plays them.
    let home = false;
    for (let cur = n.parent; cur && cur !== rootId; cur = nodes.get(cur)?.parent) {
      if (cur === playerGui || cur === character) home = true;
      const parentNode = nodes.get(cur);
      if (parentNode?.parent === rootId && SOUND_HOMES.has(parentNode.class)) home = true;
    }
    if (!home) continue;
    const playing = boolOf(editor.property(id, "Playing"), false);
    if (!playing) {
      audio.update(id, { playing: false } as SoundState);
      continue;
    }
    alive.add(id);
    // A Sound in a part (or an attachment in one) is 3D.
    let position: SoundState["position"] = null;
    for (let cur = n.parent, depth = 0; cur && depth < 2; cur = nodes.get(cur)?.parent, depth++) {
      const p = parts.get(cur);
      if (p) {
        position = [p.matrix[12], p.matrix[13], p.matrix[14]];
        break;
      }
      if (nodes.get(cur)?.class !== "Attachment") break;
    }
    const content = editor.property(id, "SoundId") as Value | undefined;
    const raw = content && typeof content.value === "string" ? content.value : "";
    const timePosition = numberOf(editor.property(id, "TimePosition"), 0);
    const now = audio.update(id, {
      assetId: assetIdOf(raw),
      playing,
      volume: numberOf(editor.property(id, "Volume"), 0.5),
      speed: numberOf(editor.property(id, "PlaybackSpeed"), 1),
      looped: boolOf(editor.property(id, "Looped"), false),
      timePosition,
      position,
      rollOffMin: numberOf(editor.property(id, "RollOffMinDistance"), 10),
      rollOffMax: numberOf(editor.property(id, "RollOffMaxDistance"), 10000),
    });
    if (now !== null && Math.abs(now - timePosition) > 0.1) {
      ops.push({
        type: "setProperty",
        target: id,
        key: "TimePosition",
        value: { type: "Float64", value: now },
      });
    }
  }
  audio.prune(alive);
}

/** Rebuilds the physics world when parts were added, removed, (un)anchored or re-welded. */
function scanWorld(
  ph: Physics,
  editor: { property(id: string, key: string): unknown },
  nodes: Map<string, NodeInfo>,
  parts: Map<string, RenderPart>,
  own: Set<string>,
) {
  const list: WorldPart[] = [];
  const sig: string[] = [];
  for (const p of parts.values()) {
    if (own.has(p.id)) continue;
    const anchored = boolOf(editor.property(p.id, "Anchored"), false);
    const canCollide = boolOf(editor.property(p.id, "CanCollide"), true);
    const canTouch = boolOf(editor.property(p.id, "CanTouch"), true);
    const custom = editor.property(p.id, "CustomPhysicalProperties") as Value | undefined;
    const phys = custom?.type === "PhysicalProperties" ? custom.value : null;
    list.push({
      id: p.id,
      shape: p.shape,
      size: p.size,
      matrix: p.matrix,
      anchored,
      canCollide,
      canTouch,
      density: phys?.density ?? 0.7,
      friction: phys?.friction ?? 0.3,
      elasticity: phys?.elasticity ?? 0,
    });
    sig.push(`${p.id}${anchored ? "a" : ""}${canCollide ? "c" : ""}${p.shape}${p.size.join(",")}`);
  }
  const joints: [string, string][] = [];
  for (const [id, n] of nodes) {
    if (!JOINTS.has(n.class)) continue;
    if (n.class === "WeldConstraint" && !boolOf(editor.property(id, "Enabled"), true)) continue;
    const a = refOf(editor.property(id, "Part0"));
    const b = refOf(editor.property(id, "Part1"));
    if (a && b) {
      joints.push([a, b]);
      sig.push(`j${a}${b}`);
    }
  }
  const signature = sig.join("|");
  if (signature === ph.signature || !ph.world) return;
  ph.signature = signature;
  ph.world.build(list, joints);
  ph.kinematic.clear();
  ph.written.clear();
}

export function PlayController() {
  const playing = useEditor((s) => s.playing);
  const get = useThree((s) => s.get);
  const st = useRef<ClientState | null>(null);
  const wantLock = useRef(false);
  const physics = useRef<Physics | null>(null);
  const audio = useRef<PlayAudio | null>(null);

  // The editor camera comes back as it was when play mode ends.
  useEffect(() => {
    if (!playing) return;
    const { camera, orbit } = parts3(get());
    if (!orbit) return;
    const saved = {
      pos: camera.position.clone(),
      quat: camera.quaternion.clone(),
      target: orbit.target.clone(),
      fov: camera.fov,
      near: camera.near,
      far: camera.far,
      pan: orbit.enablePan,
      min: orbit.minDistance,
      max: orbit.maxDistance,
    };
    // Framing a big place pushes the near plane out (drei Bounds' clip); up close it must be
    // small, or the character and the ground around it get cut away.
    camera.near = 0.1;
    camera.far = 10000;
    camera.updateProjectionMatrix();
    orbit.enablePan = false;
    orbit.minDistance = 0.5;
    orbit.maxDistance = 128;
    st.current = null;

    // Sounds (Web Audio). Browsers only start audio after a click or key press.
    const sound = new PlayAudio({
      url: (id) => {
        const { assetsEnabled, cloud } = useEditor.getState();
        return assetsEnabled ? assetUrl(id, cloud?.shareToken ?? null) : null;
      },
      loaded: (id, length) => {
        const session = playSession();
        if (!session || !useEditor.getState().nodes.has(id)) return;
        session.host.write([
          {
            type: "setProperty",
            target: id,
            key: "TimeLength",
            value: { type: "Float64", value: length },
          },
          {
            type: "setProperty",
            target: id,
            key: "IsLoaded",
            value: { type: "Bool", value: true },
          },
        ]);
        const soundId = editorValue(id, "SoundId");
        session.fire(id, "Loaded", [soundId]);
      },
      ended: (id) => {
        const session = playSession();
        if (!session || !useEditor.getState().nodes.has(id)) return;
        session.host.write([
          {
            type: "setProperty",
            target: id,
            key: "Playing",
            value: { type: "Bool", value: false },
          },
          {
            type: "setProperty",
            target: id,
            key: "TimePosition",
            value: { type: "Float64", value: 0 },
          },
        ]);
        session.fire(id, "Ended", [editorValue(id, "SoundId")]);
      },
      warn: (message) => playLog("warn", message),
    });
    audio.current = sound;
    const wake = () => sound.resume();
    window.addEventListener("pointerdown", wake, true);
    window.addEventListener("keydown", wake, true);
    sound.resume();

    // Physics loads on first play (Rapier is only downloaded for play mode).
    const ph: Physics = {
      world: null,
      signature: "",
      nextScan: 0,
      kinematic: new Map(),
      written: new Map(),
      velocity: new Map(),
    };
    physics.current = ph;
    let disposed = false;
    PhysicsWorld.create()
      .then((world) => {
        if (disposed) world.dispose();
        else ph.world = world;
      })
      .catch((e) => console.warn("Physics unavailable:", e));

    // Mouse look while the pointer is locked (shift-lock, or a script's LockCenter).
    const canvas = get().gl.domElement;
    controls.canvas = canvas;
    const onMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== canvas) return;
      controls.look[0] += e.movementX;
      controls.look[1] += e.movementY;
      const r = canvas.getBoundingClientRect();
      playSession()?.mouse(r.width / 2, r.height / 2, e.movementX, e.movementY);
    };
    // A script asked for LockCenter: the next click on the view locks the pointer.
    const onDown = () => {
      if (wantLock.current) lockPointer(true);
    };
    const onLockChange = () => {
      if (document.pointerLockElement !== canvas) controls.shiftLock = false;
    };
    document.addEventListener("mousemove", onMove);
    canvas.addEventListener("pointerdown", onDown);
    document.addEventListener("pointerlockchange", onLockChange);
    return () => {
      document.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerlockchange", onLockChange);
      disposed = true;
      ph.world?.dispose();
      window.removeEventListener("pointerdown", wake, true);
      window.removeEventListener("keydown", wake, true);
      sound.dispose();
      audio.current = null;
      physics.current = null;
      lockPointer(false);
      controls.shiftLock = false;
      controls.localHidden = new Set();
      controls.canvas = null;
      camera.position.copy(saved.pos);
      camera.quaternion.copy(saved.quat);
      camera.fov = saved.fov;
      camera.near = saved.near;
      camera.far = saved.far;
      camera.updateProjectionMatrix();
      orbit.target.copy(saved.target);
      orbit.enablePan = saved.pan;
      orbit.minDistance = saved.min;
      orbit.maxDistance = saved.max;
      orbit.enabled = true;
      orbit.update();
      st.current = null;
    };
  }, [playing, get]);

  useFrame((state, delta) => {
    const { camera, orbit } = parts3(state);
    const session = playSession();
    const { editor, nodes, parts, rootId } = useEditor.getState();
    if (!playing || !session || !editor || !rootId || !orbit) return;
    const dt = Math.min(delta, 1 / 20);
    const s: ClientState = (st.current ??= {
      move: { pos: [0, 0, 0], vy: 0, yaw: 0, grounded: false },
      deadAt: null,
      time: 0,
      touching: new Set(),
      running: false,
      phase: 0,
      walk: 0,
      moveDir: "",
      cameraMode: null,
      target: null,
      lastCamera: "",
      flags: new Map(),
    });
    s.time += dt;
    const ops: unknown[] = [];
    const flags = (id: string) => {
      let f = s.flags.get(id);
      if (!f) {
        f = {
          collide: boolOf(editor.property(id, "CanCollide"), true),
          touch: boolOf(editor.property(id, "CanTouch"), true),
        };
        s.flags.set(id, f);
      }
      return f;
    };

    // Camera settings: the player's own (scripts can change them), else StarterPlayer's.
    const starterPlayer = nodes
      .get(rootId)
      ?.children.find((id) => nodes.get(id)?.class === "StarterPlayer");
    const setting = (key: string) =>
      (editor.property(session.player, key) as Value | undefined) ??
      (starterPlayer ? (editor.property(starterPlayer, key) as Value | undefined) : undefined);
    const lockFirstPerson = numberOf(setting("CameraMode"), 0) === LOCK_FIRST_PERSON;
    orbit.minDistance = Math.max(0.5, numberOf(setting("CameraMinZoomDistance"), 0.5));
    orbit.maxDistance = lockFirstPerson
      ? 0.5
      : Math.max(orbit.minDistance, numberOf(setting("CameraMaxZoomDistance"), 128));
    const firstPerson =
      lockFirstPerson ||
      (s.cameraMode === "follow" && camera.position.distanceTo(orbit.target) < 1.2);
    const look = new THREE.Vector3();
    camera.getWorldDirection(look);
    const cameraYaw = Math.atan2(-look.x, -look.z);

    // --- Physics -----------------------------------------------------------------------
    const character = refOf(editor.property(session.player, "Character"));
    const ph = physics.current;
    if (ph?.world) {
      const ownParts = new Set(character ? descendants(nodes, character) : []);
      if (s.time >= ph.nextScan) {
        ph.nextScan = s.time + SCAN_INTERVAL;
        scanWorld(ph, editor, nodes, parts, ownParts);
      }
      const world = ph.world;
      for (const root of world.kinematicRoots()) {
        const p = parts.get(root);
        if (p && ph.kinematic.get(root) !== p) {
          ph.kinematic.set(root, p);
          world.moveKinematic(root, p.matrix);
        }
      }
      for (const root of world.dynamicRoots()) {
        const now = matrixOf(editor.property(root, "CFrame"));
        const mine = ph.written.get(root);
        if (now && mine && now.some((n, i) => Math.abs(n - mine[i]) > 1e-3)) {
          world.teleport(root, now);
        }
        const v = editor.property(root, "AssemblyLinearVelocity") as Value | undefined;
        if (v?.type === "Vector3") {
          const key = v.value.join(",");
          if (ph.velocity.has(root) && ph.velocity.get(root) !== key)
            world.setVelocity(root, v.value);
          ph.velocity.set(root, key);
        }
      }
      const charRoot = character
        ? descendants(nodes, character).find((id) => nodes.get(id)?.name === "HumanoidRootPart")
        : undefined;
      world.setCharacter(charRoot ? matrixOf(editor.property(charRoot, "CFrame")) : null);
      const { moved, touches } = world.step(dt);
      for (const [id, m] of moved) {
        ops.push({ type: "setProperty", target: id, key: "CFrame", value: cframeOf(m) });
        ph.written.set(id, m);
      }
      for (const t of touches) {
        if (!nodes.has(t.a) || !nodes.has(t.b)) continue;
        const event = t.started ? "Touched" : "TouchEnded";
        session.fire(t.a, event, [session.host.wire(t.b)]);
        session.fire(t.b, event, [session.host.wire(t.a)]);
      }
    }

    // --- Character ---------------------------------------------------------------------
    const charNode = character ? nodes.get(character) : undefined;
    let rootPos: THREE.Vector3 | null = null;
    if (character && charNode) {
      const inside = descendants(nodes, character);
      const own = new Set(inside);
      const humanoid = inside.find((id) => nodes.get(id)?.class === "Humanoid");
      const root =
        inside.find((id) => nodes.get(id)?.name === "HumanoidRootPart" && parts.has(id)) ??
        refOf(editor.property(character, "PrimaryPart"));
      const rootM = root ? matrixOf(editor.property(root, "CFrame")) : null;

      if (character !== s.character) {
        s.character = character;
        s.deadAt = null;
        s.touching = new Set();
        s.flags.clear();
        if (rootM)
          s.move = {
            pos: [rootM[12], rootM[13], rootM[14]],
            vy: 0,
            yaw: Math.atan2(rootM[8], rootM[0]),
            grounded: false,
          };
      }

      if (root && rootM) {
        // Scripts may have moved the character (teleports): start from where it is now.
        s.move.pos = [rootM[12], rootM[13], rootM[14]];
        const health = humanoid ? numberOf(editor.property(humanoid, "Health"), 100) : 100;
        if (health > 0 && s.move.pos[1] < FALLEN_HEIGHT && humanoid) {
          ops.push({
            type: "setProperty",
            target: humanoid,
            key: "Health",
            value: { type: "Float32", value: 0 },
          });
          session.fire(humanoid, "HealthChanged", [0]);
          session.fire(humanoid, "Died");
          s.deadAt = s.time;
        } else if (health <= 0) {
          s.deadAt ??= s.time;
          if (s.time - s.deadAt >= RESPAWN_TIME) {
            session.respawn(character);
            s.character = undefined;
          }
        } else if (humanoid) {
          const walkSpeed = numberOf(editor.property(humanoid, "WalkSpeed"), 16);
          const usePower = boolOf(editor.property(humanoid, "UseJumpPower"), false);
          const jumpVelocity = usePower
            ? numberOf(editor.property(humanoid, "JumpPower"), 50)
            : Math.sqrt(2 * GRAVITY * numberOf(editor.property(humanoid, "JumpHeight"), 7.2));
          const move = cameraRelative(moveInput(), [look.x, look.y, look.z]);

          // Nearby solid parts, as boxes.
          const world: Obb[] = [];
          const [px, py, pz] = s.move.pos;
          for (const p of parts.values()) {
            if (own.has(p.id)) continue;
            const { obb, aabb } = boxOf(p);
            if (
              aabb[1][0] < px - NEAR ||
              aabb[0][0] > px + NEAR ||
              aabb[1][1] < py - NEAR ||
              aabb[0][1] > py + NEAR ||
              aabb[1][2] < pz - NEAR ||
              aabb[0][2] > pz + NEAR
            )
              continue;
            if (flags(p.id).collide) world.push(obb);
          }

          const wasGrounded = s.move.grounded;
          const jump = jumpHeld() && wasGrounded;
          s.move = stepCharacter(s.move, { move, jump, walkSpeed, jumpVelocity }, world, dt);
          // Shift-lock and first person: the character faces where the camera looks.
          if (controls.shiftLock || firstPerson) s.move.yaw = cameraYaw;
          if (jump) session.fire(humanoid, "Jumping", [true]);

          const running = Math.hypot(move[0], move[1]) > 0.05 && s.move.grounded;
          if (running !== s.running) {
            s.running = running;
            session.fire(humanoid, "Running", [running ? walkSpeed : 0]);
          }
          const dir: V3 = [move[0], 0, move[1]];
          const dirKey = dir.map((n) => n.toFixed(3)).join(",");
          if (dirKey !== s.moveDir) {
            s.moveDir = dirKey;
            ops.push({
              type: "setProperty",
              target: humanoid,
              key: "MoveDirection",
              value: { type: "Vector3", value: dir },
            });
          }

          // Animation: the walk cycle follows the distance walked; arms up in the air.
          const nextRoot = rootMatrix(s.move);
          const stepped = Math.hypot(nextRoot[12] - rootM[12], nextRoot[14] - rootM[14]);
          s.phase += stepped * 0.55;
          const target = Math.min(1, stepped / Math.max(dt * walkSpeed, 1e-6));
          s.walk += (target - s.walk) * Math.min(1, dt * 10);
          const angles = r6Angles({
            time: s.time,
            phase: s.phase,
            walk: s.walk,
            airborne: !s.move.grounded && Math.abs(s.move.vy) > 1,
          });

          // Move every part of the character by how much the root moved; R6 limbs are posed.
          const next = new THREE.Matrix4().fromArray(nextRoot);
          const prev = new THREE.Matrix4().fromArray(rootM);
          const changed = next.elements.some((n, i) => Math.abs(n - rootM[i]) > 1e-5);
          const limbs: Obb[] = [];
          const deltaM = next.clone().multiply(prev.clone().invert());
          for (const id of inside) {
            const part = parts.get(id);
            if (!part) continue;
            const m = id === root ? rootM : matrixOf(editor.property(id, "CFrame"));
            if (!m) continue;
            const name = nodes.get(id)?.name ?? "";
            const posed =
              nodes.get(id)?.parent === character && R6_LIMBS.has(name)
                ? r6LimbMatrix(nextRoot, name, angles[name] ?? 0)
                : null;
            const moved =
              posed ??
              (changed ? deltaM.clone().multiply(new THREE.Matrix4().fromArray(m)).elements : m);
            if (moved.some((n, i) => Math.abs(n - m[i]) > 1e-4)) {
              ops.push({ type: "setProperty", target: id, key: "CFrame", value: cframeOf(moved) });
            }
            const size = part.size;
            limbs.push(obbOf(id, moved, [size[0] + 0.1, size[1] + 0.1, size[2] + 0.1]));
          }

          // Touched / TouchEnded between the character's parts and the world.
          const touching = new Set<string>();
          for (const p of parts.values()) {
            if (own.has(p.id)) continue;
            const { obb, aabb } = boxOf(p);
            if (
              aabb[1][0] < px - 8 ||
              aabb[0][0] > px + 8 ||
              aabb[1][1] < py - 8 ||
              aabb[0][1] > py + 8 ||
              aabb[1][2] < pz - 8 ||
              aabb[0][2] > pz + 8
            )
              continue;
            if (!flags(p.id).touch) continue;
            for (const limb of limbs) {
              if (obbOverlap(limb, obb)) touching.add(`${limb.id}|${p.id}`);
            }
          }
          for (const key of touching) {
            if (s.touching.has(key)) continue;
            const [limb, part] = key.split("|");
            session.fire(part, "Touched", [session.host.wire(limb)]);
            session.fire(limb, "Touched", [session.host.wire(part)]);
          }
          for (const key of s.touching) {
            if (touching.has(key)) continue;
            const [limb, part] = key.split("|");
            if (nodes.has(part)) session.fire(part, "TouchEnded", [session.host.wire(limb)]);
            if (nodes.has(limb)) session.fire(limb, "TouchEnded", [session.host.wire(part)]);
          }
          s.touching = touching;
        }
        rootPos = new THREE.Vector3(...s.move.pos);
      }
      controls.localHidden = firstPerson
        ? new Set(inside.filter((id) => parts.has(id)))
        : controls.localHidden.size
          ? new Set()
          : controls.localHidden;
    }

    // --- Camera ------------------------------------------------------------------------
    const workspace = nodes
      .get(rootId)
      ?.children.find((id) => nodes.get(id)?.class === "Workspace");
    const cam = workspace ? refOf(editor.property(workspace, "CurrentCamera")) : undefined;
    if (cam) {
      const fov = numberOf(editor.property(cam, "FieldOfView"), 70);
      if (Math.abs(camera.fov - fov) > 1e-3) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      const type = numberOf(editor.property(cam, "CameraType"), 5);
      if (type === CAMERA_SCRIPTABLE || type === CAMERA_FIXED) {
        const m = matrixOf(editor.property(cam, "CFrame"));
        if (m) {
          new THREE.Matrix4()
            .fromArray(m)
            .decompose(camera.position, camera.quaternion, new THREE.Vector3());
          camera.updateMatrixWorld();
        }
        orbit.enabled = false;
        s.cameraMode = "script";
      } else {
        orbit.enabled = true;
        if (rootPos) {
          const target = rootPos.clone().add(new THREE.Vector3(0, 1.5, 0));
          if (controls.shiftLock && !firstPerson) {
            // Over the right shoulder.
            target.add(new THREE.Vector3(-look.z, 0, look.x).normalize().multiplyScalar(SHOULDER));
          }
          if (s.cameraMode !== "follow" || !s.target) {
            // Start behind the character, a little above.
            const yaw = s.move.yaw;
            camera.position
              .copy(target)
              .add(new THREE.Vector3(Math.sin(yaw) * 12, 4, Math.cos(yaw) * 12));
          } else {
            camera.position.add(target.clone().sub(s.target));
          }
          orbit.target.copy(target);
          s.target = target;
          s.cameraMode = "follow";
          const [lx, ly] = controls.look;
          if (lx || ly) {
            const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
            sph.theta -= lx * 0.004;
            sph.phi = Math.min(Math.PI - 0.05, Math.max(0.05, sph.phi - ly * 0.004));
            camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(sph));
            controls.look = [0, 0];
          }
          orbit.update();
        }
        // Scripts read the camera (LookVector for movement, etc.).
        camera.updateMatrixWorld();
        const value = cframeOf(camera.matrixWorld.elements);
        const key = JSON.stringify(value.value);
        if (key !== s.lastCamera) {
          s.lastCamera = key;
          ops.push({ type: "setProperty", target: cam, key: "CFrame", value });
          if (s.target) {
            const focus = new THREE.Matrix4().makeTranslation(s.target.x, s.target.y, s.target.z);
            ops.push({
              type: "setProperty",
              target: cam,
              key: "Focus",
              value: cframeOf(focus.elements),
            });
          }
        }
      }
    }

    // --- Sounds ------------------------------------------------------------------------
    if (audio.current)
      updateSounds(
        audio.current,
        camera,
        editor,
        nodes,
        parts,
        rootId,
        session.playerGui,
        character,
        ops,
      );

    // UserInputService.MouseBehavior = LockCenter: lock on the next click; unlock when done.
    const uis = nodes
      .get(rootId)
      ?.children.find((id) => nodes.get(id)?.class === "UserInputService");
    const scriptLock = uis
      ? MOUSE_LOCKED.has(numberOf(editor.property(uis, "MouseBehavior"), 0))
      : false;
    wantLock.current = scriptLock || controls.shiftLock;
    if (!wantLock.current && document.pointerLockElement === controls.canvas) lockPointer(false);

    session.host.write(ops);
  });

  return null;
}
