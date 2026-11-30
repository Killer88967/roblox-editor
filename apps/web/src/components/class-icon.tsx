"use client";

import { memo, type ReactNode } from "react";
import { WasmEditor } from "@/lib/wasm";

/**
 * Explorer icons: our own simple 16px line glyphs (not Roblox's artwork), picked by class
 * and falling back through base classes (a Seat is a Part, a TextButton is a GuiButton…).
 */

type Glyph = { color: string; body: ReactNode };

const box = "M3 5.5 8 3l5 2.5v5L8 13l-5-2.5z M3 5.5 8 8l5-2.5 M8 8v5";
const page = "M4 2h5.5L12 4.5V14H4z M9.5 2v2.5H12";
const lines = "M6 7.5h4 M6 9.5h4 M6 11.5h2.5";
const bolt = "M9 2 4.5 9H8l-1 5 4.5-7H8z";
const person = "M8 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4z M4 13.5c0-2.5 1.8-4 4-4s4 1.5 4 4";
const crate = "M2.5 5h11v8.5h-11z M2 3h12v2H2z M6.5 7.5h3";

const G: Record<string, Glyph> = {
  instance: { color: "#9AA0A6", body: <path d="M8 2.5 13.5 8 8 13.5 2.5 8z" /> },
  workspace: {
    color: "#5AA9FF",
    body: (
      <path d="M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z M2.5 8h11 M8 2.5c-2 2-2 9 0 11 M8 2.5c2 2 2 9 0 11" />
    ),
  },
  camera: { color: "#B8BEC6", body: <path d="M2.5 5.5h8v6h-8z M10.5 7.5 13.5 6v5l-3-1.5" /> },
  terrain: { color: "#7CC46A", body: <path d="M1.5 13 6 6l2.5 3.5L10.5 7l4 6z" /> },
  part: { color: "#C9CDD2", body: <path d={box} /> },
  meshPart: { color: "#B48CFF", body: <path d={`${box} M3 5.5 8 13 M13 5.5 8 13`} /> },
  union: {
    color: "#9FD27A",
    body: <path d="M2.5 6.5h6v6h-6z M7.5 3.5a3.5 3.5 0 1 1 0 7" />,
  },
  spawn: { color: "#6CCB8C", body: <path d={`${box} M8 1v3`} /> },
  model: {
    color: "#D9A066",
    body: <path d="M2 8.5h5v5H2z M9 8.5h5v5H9z M5.5 2.5h5v5h-5z" />,
  },
  folder: {
    color: "#E8B04A",
    body: <path d="M1.5 4h4.5l1.5 1.5h7v7.5h-13z" />,
  },
  script: { color: "#5AA9FF", body: <path d={`${page} ${lines}`} /> },
  localScript: { color: "#63C770", body: <path d={`${page} ${lines}`} /> },
  moduleScript: { color: "#B48CFF", body: <path d={`${page} M6 8h4v3.5H6z`} /> },
  remoteEvent: { color: "#FFD54A", body: <path d={bolt} /> },
  remoteFunction: {
    color: "#FF9E5E",
    body: <path d={`${bolt} M3 4 1.5 8 3 12 M13 4l1.5 4-1.5 4`} />,
  },
  bindableEvent: { color: "#B8E06A", body: <path d={bolt} /> },
  bindableFunction: {
    color: "#E0C46A",
    body: <path d={`${bolt} M3 4 1.5 8 3 12 M13 4l1.5 4-1.5 4`} />,
  },
  value: {
    color: "#4EC9B0",
    body: <path d="M2.5 3.5h11v9h-11z M6.5 5.5l-1 5 M10.5 5.5l-1 5 M4.5 7h7 M4.5 9h7" />,
  },
  players: {
    color: "#5AA9FF",
    body: (
      <path d="M6 3.5a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z M2.5 12.5c0-2.2 1.5-3.6 3.5-3.6s3.5 1.4 3.5 3.6 M11 4.5a1.5 1.5 0 1 1 0 3 M11 9c1.6.2 2.8 1.4 2.8 3.3" />
    ),
  },
  player: { color: "#5AA9FF", body: <path d={person} /> },
  humanoid: { color: "#F2C14E", body: <path d={person} /> },
  lighting: {
    color: "#FFD54A",
    body: (
      <path d="M8 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z M8 1.5v1.5 M8 13v1.5 M1.5 8H3 M13 8h1.5 M3.4 3.4l1 1 M11.6 11.6l1 1 M3.4 12.6l1-1 M11.6 4.4l1-1" />
    ),
  },
  sky: {
    color: "#8FC8FF",
    body: <path d="M4.5 12h7a2.5 2.5 0 0 0 .3-5A3.5 3.5 0 0 0 5 6.5 2.75 2.75 0 0 0 4.5 12z" />,
  },
  effect: {
    color: "#E59BFF",
    body: (
      <path d="M8 2v4 M8 10v4 M2 8h4 M10 8h4 M4.5 4.5l1.8 1.8 M9.7 9.7l1.8 1.8 M4.5 11.5l1.8-1.8 M9.7 6.3l1.8-1.8" />
    ),
  },
  storage: { color: "#C9A26B", body: <path d={crate} /> },
  replicatedFirst: {
    color: "#C9A26B",
    body: <path d={`${crate} M8 12V8.5 M6.5 10 8 8.5 9.5 10`} />,
  },
  serverStorage: { color: "#8FA3B8", body: <path d={crate} /> },
  scriptService: { color: "#5AA9FF", body: <path d={`${crate} M5 9.5h6 M5 11.5h4`} /> },
  starterGui: { color: "#7FB8FF", body: <path d="M2 3h12v8.5H2z M5.5 14h5 M8 11.5V14" /> },
  starterPack: {
    color: "#C98F5A",
    body: <path d="M4 5.5a4 4 0 0 1 8 0V14H4z M6 5.5V4.5a2 2 0 0 1 4 0v1 M6 9h4" />,
  },
  starterPlayer: { color: "#63C770", body: <path d={`${person} M11.5 2.5l3 2-3 2z`} /> },
  teams: { color: "#FF7B7B", body: <path d="M4 14V2.5 M4 3h8l-1.5 2.5L12 8H4" /> },
  sound: {
    color: "#9FD27A",
    body: (
      <path d="M2.5 6h2.5L8.5 3v10L5 10H2.5z M11 5.5a3.5 3.5 0 0 1 0 5 M12.5 4a5.5 5.5 0 0 1 0 8" />
    ),
  },
  chat: { color: "#7FB8FF", body: <path d="M2 3h12v8H7l-3 2.5V11H2z" /> },
  gui: { color: "#7FB8FF", body: <path d="M2 3h12v8.5H2z M5.5 14h5 M8 11.5V14" /> },
  frame: { color: "#9BC4FF", body: <path d="M2.5 3.5h11v9h-11z" /> },
  scrolling: { color: "#9BC4FF", body: <path d="M2.5 3.5h11v9h-11z M11 3.5v9 M11 5h2.5v3H11" /> },
  text: { color: "#C9CDD2", body: <path d="M3.5 4h9 M8 4v9" /> },
  textButton: { color: "#C9CDD2", body: <path d="M1.5 3.5h13v9h-13z M5 6h6 M8 6v4.5" /> },
  textBox: { color: "#C9CDD2", body: <path d="M1.5 4h13v8h-13z M4.5 6v4" /> },
  image: {
    color: "#E59BFF",
    body: <path d="M2 3h12v10H2z M2 11l3.5-3.5 3 3 2-2L14 12 M10.5 5.5a1 1 0 1 1 0 2" />,
  },
  viewport: {
    color: "#E59BFF",
    body: <path d={`M1.5 2.5h13v11h-13z M5 6.2 8 4.7l3 1.5v3.5L8 11.3 5 9.7z`} />,
  },
  uiComponent: { color: "#B48CFF", body: <path d="M3 13V7a4 4 0 0 1 4-4h6" /> },
  light: {
    color: "#FFE07A",
    body: <path d="M8 2a4 4 0 0 1 2.5 7.1V11h-5V9.1A4 4 0 0 1 8 2z M6 13.5h4" />,
  },
  decal: { color: "#E59BFF", body: <path d={`${box} M5 8.5l2 1v2l-2-1z`} /> },
  attachment: {
    color: "#6CCB8C",
    body: <path d="M8 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z M8 1.5V5 M8 11v3.5 M1.5 8H5 M11 8h3.5" />,
  },
  constraint: {
    color: "#E8B04A",
    body: (
      <path d="M6 10 10 6 M4.5 7.5l-1.8 1.8a2.4 2.4 0 0 0 3.4 3.4l1.8-1.8 M11.5 8.5l1.8-1.8a2.4 2.4 0 0 0-3.4-3.4L8.1 5.1" />
    ),
  },
  animation: { color: "#FF9E5E", body: <path d="M5 3v10l8-5z" /> },
  tool: { color: "#C98F5A", body: <path d="M2.5 13.5 9 7 M8 3.5l4.5 4.5 1.5-1.5L9.5 2z" /> },
  accessory: { color: "#E59BFF", body: <path d="M2 11.5h12 M4 11.5c0-4 1.5-7 4-7s4 3 4 7" /> },
  click: { color: "#C9CDD2", body: <path d="M4 2.5 12 9l-3.5.5L10.5 13l-1.5.7-2-3.5L4 12.5z" /> },
  prompt: {
    color: "#C9CDD2",
    body: <path d="M3 3h10v10H3z M6.5 5.5h3 M6.5 8h2.5 M6.5 10.5h3 M6.5 5.5v5" />,
  },
  config: {
    color: "#9AA0A6",
    body: (
      <path d="M8 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z M8 1.5v2 M8 12.5v2 M1.5 8h2 M12.5 8h2 M3.4 3.4l1.4 1.4 M11.2 11.2l1.4 1.4 M3.4 12.6l1.4-1.4 M11.2 4.8l1.4-1.4" />
    ),
  },
  material: {
    color: "#E8B04A",
    body: <path d="M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z M5.5 6a2.5 2.5 0 0 1 2.5-1.5" />,
  },
  weld: { color: "#9AA0A6", body: <path d="M2.5 5.5h5v5h-5z M8.5 5.5h5v5h-5z" /> },
};

/** Class (or base class) -> glyph. The first match walking up the class chain wins. */
const BY_CLASS: Record<string, keyof typeof G> = {
  Workspace: "workspace",
  Camera: "camera",
  Terrain: "terrain",
  SpawnLocation: "spawn",
  MeshPart: "meshPart",
  PartOperation: "union",
  BasePart: "part",
  Model: "model",
  Folder: "folder",
  Script: "script",
  LocalScript: "localScript",
  ModuleScript: "moduleScript",
  RemoteEvent: "remoteEvent",
  UnreliableRemoteEvent: "remoteEvent",
  RemoteFunction: "remoteFunction",
  BindableEvent: "bindableEvent",
  BindableFunction: "bindableFunction",
  ValueBase: "value",
  Players: "players",
  Player: "player",
  Humanoid: "humanoid",
  Lighting: "lighting",
  Sky: "sky",
  Atmosphere: "sky",
  Clouds: "sky",
  PostEffect: "effect",
  ParticleEmitter: "effect",
  Fire: "effect",
  Smoke: "effect",
  Sparkles: "effect",
  Beam: "effect",
  Trail: "effect",
  Highlight: "effect",
  ReplicatedStorage: "storage",
  ReplicatedFirst: "replicatedFirst",
  ServerStorage: "serverStorage",
  ServerScriptService: "scriptService",
  StarterGui: "starterGui",
  StarterPack: "starterPack",
  Backpack: "starterPack",
  StarterPlayer: "starterPlayer",
  StarterPlayerScripts: "folder",
  StarterCharacterScripts: "folder",
  PlayerScripts: "folder",
  PlayerGui: "starterGui",
  Teams: "teams",
  Team: "teams",
  SoundService: "sound",
  Sound: "sound",
  SoundGroup: "sound",
  TextChatService: "chat",
  Chat: "chat",
  LayerCollector: "gui",
  ScrollingFrame: "scrolling",
  ViewportFrame: "viewport",
  CanvasGroup: "frame",
  Frame: "frame",
  TextLabel: "text",
  TextButton: "textButton",
  TextBox: "textBox",
  ImageLabel: "image",
  ImageButton: "image",
  UIComponent: "uiComponent",
  Light: "light",
  Decal: "decal",
  Attachment: "attachment",
  Bone: "attachment",
  Constraint: "constraint",
  JointInstance: "weld",
  WeldConstraint: "weld",
  NoCollisionConstraint: "weld",
  Animator: "animation",
  Animation: "animation",
  AnimationController: "animation",
  KeyframeSequence: "animation",
  Tool: "tool",
  Accoutrement: "accessory",
  ClickDetector: "click",
  DragDetector: "click",
  ProximityPrompt: "prompt",
  Configuration: "config",
  MaterialService: "material",
  MaterialVariant: "material",
};

const cache = new Map<string, Glyph>();

function glyphFor(className: string): Glyph {
  let g = cache.get(className);
  if (g) return g;
  let chain: string[] = [className];
  try {
    chain = WasmEditor.classChain(className);
  } catch {
    // WASM not ready (or an unknown class): use the class name alone.
  }
  const key = (chain.length ? chain : [className]).map((c) => BY_CLASS[c]).find(Boolean);
  g = G[key ?? "instance"];
  cache.set(className, g);
  return g;
}

export const ClassIcon = memo(function ClassIcon({ className }: { className: string }) {
  const g = glyphFor(className);
  return (
    <svg
      viewBox="0 0 16 16"
      width={16}
      height={16}
      aria-hidden
      className="shrink-0"
      fill="none"
      stroke={g.color}
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {g.body}
    </svg>
  );
});
