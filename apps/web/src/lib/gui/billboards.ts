import * as THREE from "three";
import type { NodeInfo, RenderPart } from "@/lib/types";
import type { Billboard } from "./layout";

/**
 * Places BillboardGuis over the 3D view each frame: at their adornee's position plus the
 * stud offsets, scaled for distance (Size scale is studs, offset is pixels). The overlay
 * registers each billboard's element; the canvas calls updateBillboards every frame.
 */

const registered = new Map<string, { b: Billboard; el: HTMLDivElement }>();

export function registerBillboard(b: Billboard, el: HTMLDivElement | null) {
  if (el) registered.set(b.id, { b, el });
  else registered.delete(b.id);
}

/** The world point a billboard sits at: its part's center, or a model's primary part. */
function anchor(
  id: string | undefined,
  nodes: Map<string, NodeInfo>,
  parts: Map<string, RenderPart>,
) {
  for (let cur = id, depth = 0; cur && depth < 3; depth++) {
    const part = parts.get(cur);
    if (part) return new THREE.Vector3(part.matrix[12], part.matrix[13], part.matrix[14]);
    const node = nodes.get(cur);
    if (!node) return null;
    if (node.class === "Model") {
      // The first part in it (the primary part is usually its root).
      const stack = [...node.children];
      while (stack.length) {
        const c = stack.shift()!;
        const p = parts.get(c);
        if (p) return new THREE.Vector3(p.matrix[12], p.matrix[13], p.matrix[14]);
        stack.push(...(nodes.get(c)?.children ?? []));
      }
      return null;
    }
    // An Attachment (or anything else) inside a part: use the part.
    cur = node.parent;
  }
  return null;
}

const v = new THREE.Vector3();
const right = new THREE.Vector3();
const up = new THREE.Vector3();
const back = new THREE.Vector3();

export function updateBillboards(
  camera: THREE.Camera,
  size: { width: number; height: number },
  nodes: Map<string, NodeInfo>,
  parts: Map<string, RenderPart>,
) {
  if (registered.size === 0) return;
  const cam = camera as THREE.PerspectiveCamera;
  camera.updateMatrixWorld();
  right.setFromMatrixColumn(camera.matrixWorld, 0);
  up.setFromMatrixColumn(camera.matrixWorld, 1);
  back.setFromMatrixColumn(camera.matrixWorld, 2);
  const camPos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const tanHalf = Math.tan(THREE.MathUtils.degToRad((cam.fov ?? 70) / 2));

  for (const { b, el } of registered.values()) {
    const at = anchor(b.adornee, nodes, parts);
    if (!at) {
      el.style.display = "none";
      continue;
    }
    at.add(v.set(...b.studsOffsetWorld));
    at.addScaledVector(right, b.studsOffset[0]);
    at.addScaledVector(up, b.studsOffset[1]);
    at.addScaledVector(back, b.studsOffset[2]);
    const dist = at.distanceTo(camPos);
    v.copy(at).project(camera);
    if (dist > b.maxDistance || v.z > 1 || v.z < -1) {
      el.style.display = "none";
      continue;
    }
    const pps = size.height / (2 * Math.max(dist, 0.01) * tanHalf);
    const w = b.size.x.scale * pps + b.size.x.offset;
    const h = b.size.y.scale * pps + b.size.y.offset;
    if (w <= 0 || h <= 0 || b.w <= 0 || b.h <= 0) {
      el.style.display = "none";
      continue;
    }
    const x = ((v.x + 1) / 2) * size.width - w / 2 + b.sizeOffset[0] * w;
    const y = ((1 - v.y) / 2) * size.height - h / 2 - b.sizeOffset[1] * h;
    el.style.display = "block";
    el.style.transform = `translate(${x}px, ${y}px) scale(${w / b.w}, ${h / b.h})`;
    // Nearer ones on top; AlwaysOnTop ones above the rest.
    el.style.zIndex = String(
      (b.alwaysOnTop ? 200000 : 0) + Math.max(0, 100000 - Math.round(dist * 10)),
    );
  }
}
