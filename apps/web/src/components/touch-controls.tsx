"use client";

import { useRef, useState } from "react";
import { controls, toggleShiftLock } from "@/lib/play/controls";
import { mouseLockAllowed } from "@/stores/play";

const STICK = 128;
const KNOB = 52;

/**
 * Roblox's mobile controls while playing on a touch screen: a thumbstick (bottom left) that
 * walks the character and a jump button (bottom right).
 */
export function TouchControls() {
  const [knob, setKnob] = useState<[number, number]>([0, 0]);
  const [jumping, setJumping] = useState(false);
  const [locked, setLocked] = useState(controls.shiftLock);
  const base = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  const moveTo = (x: number, y: number) => {
    const r = base.current?.getBoundingClientRect();
    if (!r) return;
    let dx = x - (r.left + r.width / 2);
    let dy = y - (r.top + r.height / 2);
    const max = STICK / 2;
    const len = Math.hypot(dx, dy);
    if (len > max) {
      dx = (dx / len) * max;
      dy = (dy / len) * max;
    }
    setKnob([dx, dy]);
    controls.stick = [dx / max, -dy / max];
  };
  const release = () => {
    pointer.current = null;
    setKnob([0, 0]);
    controls.stick = [0, 0];
  };

  return (
    <>
      <div
        ref={base}
        className="absolute bottom-6 left-6 z-20 touch-none rounded-full border-2 border-white/30 bg-black/25"
        style={{ width: STICK, height: STICK }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current = e.pointerId;
          moveTo(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (pointer.current === e.pointerId) moveTo(e.clientX, e.clientY);
        }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <div
          className="pointer-events-none absolute rounded-full bg-white/50"
          style={{
            width: KNOB,
            height: KNOB,
            left: STICK / 2 - KNOB / 2 + knob[0] - 2,
            top: STICK / 2 - KNOB / 2 + knob[1] - 2,
          }}
        />
      </div>
      <button
        type="button"
        aria-label="Jump"
        className={`absolute bottom-28 right-6 z-20 h-20 w-20 touch-none rounded-full border-2 border-white/30 text-sm font-semibold text-white ${
          jumping ? "bg-white/40" : "bg-black/25"
        }`}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          controls.jump = true;
          setJumping(true);
        }}
        onPointerUp={() => {
          controls.jump = false;
          setJumping(false);
        }}
        onPointerCancel={() => {
          controls.jump = false;
          setJumping(false);
        }}
      >
        Jump
      </button>
      {mouseLockAllowed() && (
        <button
          type="button"
          aria-label="Shift lock"
          aria-pressed={locked}
          className={`absolute bottom-52 right-9 z-20 h-12 w-12 touch-none rounded-full border-2 border-white/30 text-lg ${
            locked ? "bg-[#0B5AAF]/80" : "bg-black/25"
          }`}
          onPointerDown={(e) => {
            e.stopPropagation();
            toggleShiftLock();
            setLocked(controls.shiftLock);
          }}
        >
          🔒
        </button>
      )}
    </>
  );
}
