# Play mode

**▶ Play** runs the place's Scripts and LocalScripts on a copy of it, like Studio's Play
Solo. The Explorer, Properties, 3D view and GUIs show the running game; **■ Stop** throws the
copy away and brings the place back exactly as it was. Saving, downloading and autosave always
use the place, never the play copy.

- **Output** shows `print`, `warn` and errors (with the script and line), and has a command
  bar that runs Luau as server code while playing.
- **GUIs**: the player's PlayerGui (a copy of StarterGui) is drawn over the 3D view. Buttons
  fire `MouseButton1Down/Up/Click`, `Activated`, `MouseEnter/Leave`; TextBoxes can be typed
  in (`Focused`, `FocusLost`, `Text` changes). `AbsoluteSize`/`AbsolutePosition` are real.
- **Input**: keys go to `UserInputService` and `ContextActionService` (not editor shortcuts)
  while playing; taps and clicks too. Tapping a part with a **ClickDetector** fires
  `MouseClick`.
- There's no physics: parts only move when scripts set their `CFrame`, `Position`, etc.

## What runs

One player (`Players.Player1`) joins after server scripts start. Server and client code share
one Luau VM, each with its own context (`RunService:IsServer()` / `IsClient()`), and separate
`require` caches.

| Script                     | Runs in                                                               |
| -------------------------- | --------------------------------------------------------------------- |
| Script (RunContext Legacy) | Workspace, ServerScriptService                                        |
| Script (Server / Client)   | anywhere except StarterGui, StarterPack, StarterPlayer, ServerStorage |
| LocalScript                | PlayerGui, Backpack, PlayerScripts, ReplicatedFirst                   |
| ModuleScript               | when required                                                         |

Scripts also start when they're parented somewhere they run (e.g. a cloned tool or GUI).
A script that runs for 5 seconds without yielding is stopped with Roblox's timeout error.

## The API

- **Globals**: `game`, `workspace`, `script`, `task.*`, `wait`/`delay`/`spawn`, `tick`,
  `time`, `typeof`, `require`, `print`/`warn`, `shared`, `_G`, `Instance.new`.
- **Datatypes**: Vector3, Vector2, CFrame (full math), Color3, UDim, UDim2, BrickColor,
  NumberRange, NumberSequence, ColorSequence, Rect, Font, TweenInfo, Enum, Random, DateTime,
  Ray.
- **Instances**: properties (type-checked like Roblox), children by name, `Changed`,
  `GetPropertyChangedSignal`, `ChildAdded/Removed`, `DescendantAdded`, `Destroying`,
  `FindFirstChild*`, `WaitForChild`, `GetChildren/Descendants`, `IsA`, `Clone`, `Destroy`,
  attributes and tags, `PivotTo`/`GetPivot`, `Model:GetBoundingBox`, ...
- **Services**: TweenService (all easing styles, repeat/reverse), RunService
  (Heartbeat/RenderStepped/Stepped, BindToRenderStep), Players, UserInputService,
  ContextActionService, RemoteEvent/RemoteFunction (delivered on the next resumption, like a
  real network hop), BindableEvent/Function, CollectionService, DataStoreService (in memory
  for the session), MessagingService (messages reach this server's own subscribers),
  HttpService (JSON, GUIDs), Debris, TextService, MarketplaceService, TextChatService
  callbacks and others as harmless stand-ins.

## Playing like a client

- **Player1** gets a UserId that's random per opened file (kept by autosave, so it stays
  the same between play tests until you open the file again; fixed per cloud project). It's
  printed when play starts, for scripts that key data on it.
- **Character**: an R6-style character on the first SpawnLocation. WASD/arrow keys walk it
  (relative to the camera) at `Humanoid.WalkSpeed`, Space jumps (`JumpHeight`, or
  `JumpPower` with `UseJumpPower`), with gravity, ledges up to 2 studs, and sliding along
  walls (parts with `CanCollide`, including invisible ones). On touch screens there's a
  thumbstick and a Jump button. `Humanoid.MoveDirection`, `Running` and `Jumping` are kept
  up to date. The R6 limbs animate: a walk cycle that follows the distance walked, arms up
  while jumping or falling, and a slight idle sway.
- **Physics** (Rapier, loaded only for play mode): unanchored parts fall, tumble, stack and
  get pushed by the character; parts joined by welds (Weld, WeldConstraint, Motor6D, …)
  move as one assembly; anchored parts moved by scripts push things out of the way. Setting
  a part's CFrame teleports it; setting `AssemblyLinearVelocity` launches it.
  `CustomPhysicalProperties` sets density, friction and elasticity. Contacts between parts
  fire `Touched` / `TouchEnded`.
- **Sounds** (Web Audio): a Sound in Workspace, SoundService, PlayerGui or the character
  plays while `Playing` is true, with `Volume`, `PlaybackSpeed`, `Looped` and
  `TimePosition` (written back as it plays; Pause/Resume continue where it was, Stop
  rewinds). Sounds in a part or attachment are 3D (quieter with distance between
  `RollOffMinDistance` and `RollOffMaxDistance`, panned around the camera). `Loaded`,
  `TimeLength`, `IsLoaded` and `Ended` work, and `SoundService:PlayLocalSound` plays.
  Audio comes through the asset proxy, so it needs you to be signed in (accounts on) and
  the audio to be downloadable; others stay silent with one warning each.
- **Touched / TouchEnded** fire between the character's parts and parts with `CanTouch`.
- **Health**: setting `Humanoid.Health` fires `HealthChanged`, and `Died` once at 0;
  falling below -500 kills. The character respawns after 5 seconds (`CharacterRemoving`,
  then a new character with `CharacterAdded`).
- **Raycasts**: `workspace:Raycast` with `RaycastParams` (Exclude/Include filters,
  `RespectCanCollide`, `CanQuery`), the old `FindPartOnRay*` functions, and
  `GetPartBoundsInBox` / `GetPartBoundsInRadius` / `GetPartsInPart` with `OverlapParams`.
  Parts are tested as oriented boxes (balls and wedges too).
- **Camera**: follows the character (drag to orbit, scroll/pinch to zoom) and writes its
  CFrame back to `workspace.CurrentCamera`. Zooming all the way in (or
  `CameraMode = LockFirstPerson`) is first person: your own character is hidden and turns
  with the camera. Shift (or the lock button on touch screens) toggles shift-lock: the
  camera goes over the right shoulder, the character faces where it looks, and with a
  mouse the pointer is locked so moving it looks around (`StarterPlayer.EnableMouseLockOption`
  turns it off). A script's `UserInputService.MouseBehavior = LockCenter` locks the pointer
  on the next click, and `GetMouseDelta` reports locked mouse movement.
  `CameraMinZoomDistance` / `CameraMaxZoomDistance` are respected. When a script sets `CameraType` to Scriptable
  (or Fixed), the view uses `CurrentCamera.CFrame` and `FieldOfView`, so menu cameras and
  cutscenes work.

## Not yet

Physics constraints other than welds (hinges, springs, ropes…), forces/movers
(BodyVelocity, LinearVelocity…), terrain collisions, Blockcast/Spherecast, animations, sounds, BillboardGui and SurfaceGui, HTTP requests,
`require(assetId)`, and more than one player.

## How it works

- `packages/luau`: Luau (the VM and compiler from luau-lang/luau) compiled to WebAssembly,
  plus the runtime: a small Roblox engine written in Luau (`runtime/*.luau`) with the
  scheduler, signals, datatypes, services and tweens.
- `apps/web/src/lib/play/host.ts` answers the runtime's requests (read or set a property,
  create, clone, destroy, ...) against the play copy of the place, a fork of the WASM editor
  with the same instance ids.
- `apps/web/src/stores/play.ts` runs the frame loop, collects output, and swaps the play copy
  into the editor store so every panel shows it.
- `packages/luau/test.mjs` runs a place end to end in Node (CI runs it too).
