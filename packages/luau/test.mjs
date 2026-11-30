// Play mode end to end: a place with server, client and module scripts, run through the
// real Luau runtime and the web app's host (apps/web/src/lib/play/host.ts) on the real
// WASM editor. Needs the WASM package built (packages/wasm/pkg) and Node 22.18+.
//
//   node packages/luau/test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LuauVM } from "./index.js";
import { PlayHost } from "../../apps/web/src/lib/play/host.ts";
import {
  obbOf,
  obbOverlap,
  r6Angles,
  r6LimbMatrix,
  stepCharacter,
} from "../../apps/web/src/lib/play/physics.ts";
import { PhysicsWorld } from "../../apps/web/src/lib/play/world.ts";

const here = new URL(".", import.meta.url);
// RBXE_WASM lets a local run swap in a different build of the WASM package.
const wasm = await import(process.env.RBXE_WASM ?? "../wasm/pkg/rbx_wasm.js");
if (process.env.RBXE_WASM) wasm.initSync();
else wasm.initSync({ module: readFileSync(new URL("../wasm/pkg/rbx_wasm_bg.wasm", here)) });
const { WasmEditor } = wasm;

// --- The place ------------------------------------------------------------------------

const place = WasmEditor.empty();
const top = Object.fromEntries(
  place
    .nodes()
    .filter((n) => n.parent === place.rootId())
    .map((n) => [n.class, n.id]),
);
const str = (value) => ({ type: "String", value });
const created = new Map();
function add(parent, className, name, properties = {}) {
  const id = WasmEditor.newId();
  place.apply([{ type: "create", parent, class: className, name, properties, id }]);
  created.set(name, id);
  return id;
}
const script = (parent, className, name, source) =>
  add(parent, className, name, { Source: str(source) });

const rs = top.ReplicatedStorage;
script(rs, "ModuleScript", "Config", `return { Theme = { Raised = true }, Speed = 16 }`);
script(rs, "ModuleScript", "Broken", `error("module exploded")`);
add(rs, "RemoteEvent", "ButtonEvent");
add(rs, "RemoteFunction", "GetCoins");

script(
  top.ServerScriptService,
  "Script",
  "Main",
  `
local RS = game:GetService("ReplicatedStorage")
local Config = require(RS.Config)
print("speed", Config.Speed, Config.Theme.Raised)

local part = Instance.new("Part")
part.Name = "Spawned"
part.Anchored = true
part.Size = Vector3.new(4, 1, 2)
part.Position = Vector3.new(0, 10, 0)
part.BrickColor = BrickColor.new("Really red")
part.Material = Enum.Material.Neon
part:SetAttribute("Health", 50)
part.Parent = workspace
print("part", part:GetFullName(), part.Position, part:GetAttribute("Health"), part.Material)

RS.ButtonEvent.OnServerEvent:Connect(function(player, msg)
	print("server got", player.Name, msg)
	RS.ButtonEvent:FireClient(player, "thanks")
end)
RS.GetCoins.OnServerInvoke = function(player, n)
	task.wait(0.1)
	return n * 2
end

local ok, err = pcall(require, RS.Broken)
print("broken", ok, err)

local tween = game:GetService("TweenService"):Create(part, TweenInfo.new(0.5, Enum.EasingStyle.Linear), { Transparency = 1 })
tween.Completed:Connect(function(state)
	print("tween", state.Name, part.Transparency)
end)
tween:Play()

game:GetService("Players").PlayerAdded:Connect(function(p)
	print("joined", p.Name)
end)

local folder = Instance.new("Folder", workspace)
folder.Name = "Stuff"
folder.ChildAdded:Connect(function(c)
	print("added", c.Name)
end)
local copy = part:Clone()
copy.Name = "Copy"
copy.Parent = folder
copy:GetPropertyChangedSignal("Name"):Connect(function()
	print("renamed", copy.Name)
end)
copy.Name = "Copy2"
copy:Destroy()
print("destroyed", copy.Parent, copy.Name)

local ok2, err2 = pcall(function()
	part.Transparency = "lots"
end)
print("bad set", err2)
print("ctx", game:GetService("RunService"):IsServer(), game:GetService("Players").LocalPlayer)

task.spawn(function()
	error("thread oops")
end)
local t = os.clock()
task.wait(0.25)
print("waited", time() >= 0.25)
`,
);

const menu = add(top.StarterGui, "ScreenGui", "Menu");
const panel = add(menu, "Frame", "Panel", {
  Position: { type: "UDim2", value: { x: { scale: 0, offset: 0 }, y: { scale: 0, offset: 0 } } },
});
add(panel, "TextButton", "Buy", { Text: str("Buy") });
script(
  menu,
  "LocalScript",
  "MenuScript",
  `
local Players = game:GetService("Players")
local RS = game:GetService("ReplicatedStorage")
local button = script.Parent.Panel.Buy
print("client", script.Parent.Parent.Name, Players.LocalPlayer.Name, game:GetService("RunService"):IsClient())
button.MouseButton1Click:Connect(function()
	RS.ButtonEvent:FireServer("buy pressed")
	local coins = RS.GetCoins:InvokeServer(21)
	button.Text = "Coins: " .. coins
end)
RS.ButtonEvent.OnClientEvent:Connect(function(msg)
	print("client got", msg)
end)
script.Parent.Panel:TweenPosition(UDim2.new(0.5, 0, 0.5, 0), "Out", "Quad", 0.3, true)
`,
);

const starterPlayerScripts = add(top.StarterPlayer, "StarterPlayerScripts", "StarterPlayerScripts");
script(
  starterPlayerScripts,
  "LocalScript",
  "Input",
  `
local UIS = game:GetService("UserInputService")
local gui = game:GetService("Players").LocalPlayer:WaitForChild("PlayerGui"):WaitForChild("Menu")
print("found", gui.Name, gui.Panel.Buy.Text)
UIS.InputBegan:Connect(function(input, processed)
	print("key", input.KeyCode.Name, processed)
end)
`,
);

script(
  top.ServerScriptService,
  "Script",
  "Extras",
  `
print("types", typeof(workspace), typeof(Vector3.new()), typeof(CFrame.new()), typeof(Enum.Material.Neon), typeof(game.Changed), typeof(UDim2.new()))
local cf = CFrame.new(1, 2, 3) * CFrame.Angles(0, math.rad(90), 0)
local p = cf * Vector3.new(1, 0, 0)
print("cframe", math.round(p.X), math.round(p.Y), math.round(p.Z), cf:Inverse() * cf == CFrame.identity or (cf:Inverse() * cf):FuzzyEq(CFrame.identity))
print("color", Color3.fromRGB(255, 128, 0):ToHex(), Color3.fromHex("#00ff00").G, UDim2.fromScale(0.5, 1) + UDim2.fromOffset(10, 0))

local CollectionService = game:GetService("CollectionService")
local a = Instance.new("Part", workspace)
a.Name = "TaggedA"
CollectionService:AddTag(a, "Lava")
CollectionService:GetInstanceAddedSignal("Lava"):Connect(function(i) print("tag added", i.Name) end)
local b = Instance.new("Part", workspace)
b.Name = "TaggedB"
b:AddTag("Lava")
print("tagged", #CollectionService:GetTagged("Lava"), b:HasTag("Lava"))

local store = game:GetService("DataStoreService"):GetDataStore("Coins")
store:SetAsync("u1", { coins = 5 })
store:UpdateAsync("u1", function(old) old.coins += 1 return old end)
print("datastore", store:GetAsync("u1").coins, store:IncrementAsync("visits", 2))

local fn = Instance.new("BindableFunction")
fn.OnInvoke = function(x) return x + 1, "ok" end
print("bindable", fn:Invoke(41))
local ok, err = pcall(function() return fn.OnInvoke end)
print("callback read", ok, err)

local holder = Instance.new("Folder")
holder:GetAttributeChangedSignal("Level"):Connect(function() print("level", holder:GetAttribute("Level")) end)
holder:SetAttribute("Level", 3)

local t = task.delay(10, function() print("never") end)
task.cancel(t)

local v = Instance.new("NumberValue", workspace)
v.Changed:Connect(function(n) print("value changed", n) end)
v.Value = 7
local tween = game:GetService("TweenService"):Create(v, TweenInfo.new(0.1, Enum.EasingStyle.Linear, Enum.EasingDirection.In, 1, true), { Value = 10 })
tween.Completed:Connect(function(s) print("yoyo", s.Name, v.Value) end)
tween:Play()

print("find", workspace:FindFirstChildWhichIsA("BasePart") ~= nil, workspace:FindFirstChildOfClass("NumberValue") == v, #workspace:GetDescendants() > 3)
print("enum missing", pcall(function() return Enum.NotAThing end))
print("member missing", select(2, pcall(function() return workspace.NotAChild end)))
print("bad class", select(2, pcall(Instance.new, "NotAClass")))
print("timeout child", workspace:WaitForChild("Nope", 0.1))
`,
);
script(
  top.ServerScriptService,
  "Script",
  "Legacy",
  `
game.Players.PlayerAdded:Connect(function(player)
	player.CharacterAdded:Connect(function(character)
		local humanoid = character:WaitForChild("Humanoid")
		print("character added", character.Name, humanoid.Health, humanoid.RootPart.Name, character.PrimaryPart == humanoid.RootPart)
		humanoid.Died:Connect(function() print("died", humanoid.Health) end)
		humanoid.HealthChanged:Connect(function(h) print("health", h) end)
	end)
	player.CharacterRemoving:Connect(function(old) print("removing", old.Name) end)
end)
print("legacy ws", game.Workspace == workspace, game.workspace == workspace)
local MS = game:GetService("MessagingService")
local sub = MS:SubscribeAsync("bans", function(msg) print("message", msg.Data) end)
MS:PublishAsync("bans", "user 1")
task.wait()
sub:Disconnect()
MS:PublishAsync("bans", "after disconnect")
game:GetService("TextChatService").OnIncomingMessage = function() end
local physics = PhysicalProperties.new(2, 0.4, 0.1)
print("physics", typeof(physics), physics.Density, physics.AcousticAbsorption)
print("asset require", select(2, pcall(require, 123)))
print("enum alias", Enum.KeyCode.Unknown == Enum.KeyCode.None, Enum.Font.GothamSemibold.Name)
local floor = Instance.new("Part")
floor.Anchored = true
floor.Size = Vector3.new(10, 1, 10)
floor.Position = Vector3.new(50, 0, 50)
floor.Name = "RayFloor"
floor.Parent = workspace
local down = workspace:Raycast(Vector3.new(50, 10, 50), Vector3.new(0, -20, 0))
print("ray", typeof(down), down.Instance.Name, down.Position.Y, down.Normal.Y, down.Distance, down.Material.Name)
local params = RaycastParams.new()
params.FilterDescendantsInstances = { floor }
print("ray filtered", workspace:Raycast(Vector3.new(50, 10, 50), Vector3.new(0, -20, 0), params))
params.FilterType = Enum.RaycastFilterType.Include
print("ray include", workspace:Raycast(Vector3.new(50, 10, 50), Vector3.new(0, -20, 0), params).Instance.Name)
print("ray short", workspace:Raycast(Vector3.new(50, 10, 50), Vector3.new(0, -5, 0)))
local hit, pos = workspace:FindPartOnRay(Ray.new(Vector3.new(50, 10, 50), Vector3.new(0, -20, 0)))
print("old ray", hit.Name, pos.Y)
print("in radius", #workspace:GetPartBoundsInRadius(Vector3.new(50, 1.5, 50), 1.2), #workspace:GetPartBoundsInRadius(Vector3.new(50, 3, 50), 1))
print("in box", workspace:GetPartBoundsInBox(CFrame.new(54, 0, 54), Vector3.new(2, 2, 2))[1].Name)
`,
);
script(top.Workspace, "Script", "Spin", `while true do end`);
script(top.Workspace, "Script", "Syntax", `local x = = 1`);
script(top.ServerStorage ?? rs, "Script", "Template", `print("templates don't run")`);

// --- Play -----------------------------------------------------------------------------

const editor = place.fork();
// The play copy keeps instance ids, so selection and open scripts carry over.
if (!process.env.RBXE_WASM) assert.equal(editor.node(menu)?.name, "Menu");
const output = [];
const host = new PlayHost(editor, WasmEditor, {
  output: (kind, text) => output.push(`${kind}: ${text}`),
});
const { player, playerGui } = host.setupPlayer();
const vm = await LuauVM.create({
  bytes: readFileSync(new URL("./wasm/luau.wasm", here)),
  onHost: (m) => host.handle(m),
  onOutput: (t) => output.push(`stdout: ${t}`),
});
const send = (msg) => vm.send(JSON.stringify(msg));
send({ op: "start", game: host.wire(editor.rootId()), player: host.wire(player), timeout: 0.3 });
for (let i = 0; i < 60; i++) send({ op: "step", dt: 1 / 60 });

const byName = (root, name) => host.descendants(root).find((id) => host.node(id)?.name === name);
const buy = byName(playerGui, "Buy");
assert.ok(buy, "StarterGui was copied into PlayerGui");
send({ op: "gui", id: buy, event: "MouseButton1Click" });
for (let i = 0; i < 30; i++) send({ op: "step", dt: 1 / 60 });
send({ op: "input", state: "Begin", type: "Keyboard", key: "W" });
// Pointer lock: mouse deltas reach GetMouseDelta, and LockCenter is visible to the client.
send({ op: "mouse", x: 640, y: 360, dx: 5, dy: -3 });
send({ op: "eval", source: `local uis = game:GetService("UserInputService") print("delta", uis:GetMouseDelta()) uis.MouseBehavior = Enum.MouseBehavior.LockCenter` });
const uisId = host.descendants(editor.rootId()).find((id) => host.node(id)?.class === "UserInputService");
assert.equal(editor.property(uisId, "MouseBehavior")?.value, 1, "MouseBehavior is mirrored for the client");
// Sounds: Stop rewinds, PlayLocalSound plays.
send({ op: "eval", source: `local s = Instance.new("Sound") s.SoundId = "rbxassetid://1" s.Parent = workspace s.TimePosition = 3 s:Play() print("sound playing", s.Playing) s:Stop() print("sound stopped", s.Playing, s.TimePosition) game:GetService("SoundService"):PlayLocalSound(s) print("local sound", s.Playing)` });
// Damage, death and a respawn (what the client controller does after RespawnTime).
send({ op: "eval", source: `local h = workspace.Player1.Humanoid h:TakeDamage(30) h.Health = 0 h.Health = 0` });
const firstCharacter = host.descendants(editor.rootId()).find((id) => host.node(id)?.class === "Model" && host.node(id)?.name === "Player1");
const newCharacter = host.respawnCharacter();
send({ op: "character", old: host.wire(firstCharacter), new: host.wire(newCharacter) });
for (let i = 0; i < 5; i++) send({ op: "step", dt: 1 / 60 });

const has = (pattern) =>
  output.some((line) =>
    typeof pattern === "string" ? line.includes(pattern) : pattern.test(line),
  );
const expectations = [
  "print: speed 16 true",
  "print: part Workspace.Spawned 0, 10, 0 50 Enum.Material.Neon",
  "print: broken false Requested module experienced an error while loading",
  /error: ReplicatedStorage\.Broken:1: module exploded/,
  "print: joined Player1",
  "print: added Copy",
  "print: renamed Copy2",
  "print: destroyed nil Copy2",
  /print: bad set ServerScriptService\.Main:\d+: Unable to assign property Transparency\. number expected, got string$/,
  "print: ctx true nil",
  /error: ServerScriptService\.Main:\d+: thread oops/,
  "print: waited true",
  "print: tween Completed 1",
  "print: client PlayerGui Player1 true",
  "print: found Menu Buy",
  "print: server got Player1 buy pressed",
  "print: client got thanks",
  "print: key W false",
  "error: Script timeout: exhausted allowed execution time",
  /error: Workspace\.Syntax:1: Expected identifier/,
  "print: types Instance Vector3 CFrame EnumItem RBXScriptSignal UDim2",
  "print: cframe 1 2 2 true",
  "print: color FF8000 1 {0.5, 10}, {1, 0}",
  "print: tag added TaggedB",
  "print: tagged 2 true",
  "print: datastore 6 2",
  "print: bindable 42 ok",
  /print: callback read false ServerScriptService\.Extras:\d+: OnInvoke is a callback member of BindableFunction; you can only set the callback value, get is not available/,
  "print: level 3",
  "print: value changed 7",
  "print: yoyo Completed 7",
  "print: find true true true",
  /print: enum missing false .*NotAThing is not a valid member of "Enum"/,
  /print: member missing .*NotAChild is not a valid member of Workspace "Workspace"/,
  /print: bad class .*Unable to create an Instance of type "NotAClass"/,
  "print: timeout child nil",
  "print: legacy ws true true",
  "print: message user 1",
  "print: physics PhysicalProperties 2 1",
  "print: enum alias true GothamMedium",
  "print: ray RaycastResult RayFloor 0.5 1 9.5 Plastic",
  "print: ray filtered nil",
  "print: ray include RayFloor",
  "print: ray short nil",
  "print: old ray RayFloor 0.5",
  "print: in radius 1 0",
  "print: in box RayFloor",
  "print: character added Player1 100 HumanoidRootPart true",
  "print: delta 5, -3",
  "print: sound playing true",
  "print: sound stopped false 0",
  "print: local sound true",
  "print: health 70",
  "print: died 0",
  "print: removing Player1",
  /print: asset require .*require\(123\): play mode can't download modules from Roblox/,
];
const missing = expectations.filter((e) => !has(e));
if (missing.length) {
  console.log(output.join("\n"));
  assert.fail(`missing output: ${missing.join(" | ")}`);
}
assert.ok(!has("templates don't run"), "scripts in ServerStorage don't run");
assert.ok(!has("never"), "task.cancel stops a delayed thread");
assert.equal(output.filter((l) => l.startsWith("print: died")).length, 1, "Died fires once");
assert.equal(output.filter((l) => l.startsWith("print: character added")).length, 2, "respawn fires CharacterAdded");
assert.ok(!host.node(firstCharacter ?? ""), "the old character is removed on respawn");
assert.ok(!has("after disconnect"), "a disconnected MessagingService subscription gets nothing");
assert.ok(!output.some((l) => l.startsWith("stdout:")), "nothing printed outside the runtime");

const prop = (id, key) => editor.property(id, key);
const workspace = host
  .node(editor.rootId())
  .children.find((c) => host.node(c).class === "Workspace");
const spawned = byName(workspace, "Spawned");
assert.deepEqual(prop(spawned, "Color").value, [255, 0, 0]);
assert.equal(prop(spawned, "Material").value, 288);
assert.equal(prop(spawned, "Transparency").value, 1);
assert.deepEqual(prop(spawned, "CFrame").value.position, [0, 10, 0]);
assert.equal(prop(buy, "Text").value, "Coins: 42");
assert.deepEqual(prop(byName(playerGui, "Panel"), "Position").value, {
  x: { scale: 0.5, offset: 0 },
  y: { scale: 0.5, offset: 0 },
});
assert.equal(host.node(byName(workspace, "Stuff")).children.length, 0);
// The edit copy is untouched.
assert.equal(
  place.nodes().some((n) => n.name === "Spawned"),
  false,
);

// --- Character controller ----------------------------------------------------------------

const at = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const world = [
  obbOf("floor", at(0, -0.5, 0), [200, 1, 200]),
  obbOf("wall", at(0, 5, -10), [20, 10, 1]),
  obbOf("ledge", at(10, 0.75, 0), [4, 1.5, 4]),
  obbOf("tall", at(-10, 2.5, 0), [4, 5, 4]),
];
const walk = (s, move, frames, jump = false) => {
  for (let i = 0; i < frames; i++) {
    s = stepCharacter(s, { move, jump: jump && i === 0, walkSpeed: 16, jumpVelocity: 53 }, world, 1 / 60);
  }
  return s;
};
const landed = walk({ pos: [0, 10, 0], vy: 0, yaw: 0, grounded: false }, [0, 0], 120);
assert.ok(landed.grounded && Math.abs(landed.pos[1] - 3) < 1e-6, "falls and lands on the floor");
assert.ok(Math.abs(walk(landed, [0, -1], 120).pos[2] + 8.5) < 0.01, "stops at a wall");
assert.ok(Math.abs(walk(landed, [1, 0], 38).pos[1] - 4.5) < 0.01, "steps onto a 1.5 stud ledge");
assert.ok(Math.abs(walk(landed, [-1, 0], 120).pos[0] + 7) < 0.01, "can't walk through a 5 stud box");
let peak = 0;
for (let s = walk(landed, [0, 0], 1, true), i = 0; i < 60; i++) {
  s = walk(s, [0, 0], 1);
  peak = Math.max(peak, s.pos[1] - 3);
}
assert.ok(peak > 6 && peak < 8.5, `jumps about JumpHeight (${peak.toFixed(2)})`);
assert.ok(obbOverlap(obbOf("leg", at(0, 1, 0), [1, 2.1, 1]), world[0]), "a foot on the floor touches it");

const near = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < 1e-6);
const standing = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 3, 0, 1];
assert.ok(near(r6LimbMatrix(standing, "Left Leg", 0).slice(12, 15), [-0.5, 1, 0]), "rest pose");
assert.ok(near(r6LimbMatrix(standing, "Left Leg", Math.PI / 2).slice(12, 15), [-0.5, 2, -1]), "a leg swings forward about the hip");
const walking = r6Angles({ time: 0, phase: Math.PI / 2, walk: 1, airborne: false });
assert.ok(walking["Left Leg"] > 0 && walking["Right Leg"] < 0 && walking["Left Arm"] < 0, "arms and legs swing in opposition");
assert.ok(r6Angles({ time: 0, phase: 0, walk: 0, airborne: true })["Left Arm"] > 2, "arms up in the air");

// --- Physics (Rapier) ---------------------------------------------------------------------

const physicsWorld = await PhysicsWorld.create();
const solid = (id, m, size, anchored = false, shape = "block") => ({
  id,
  shape,
  size,
  matrix: m,
  anchored,
  canCollide: true,
  canTouch: true,
  density: 0.7,
  friction: 0.3,
  elasticity: 0,
});
physicsWorld.build(
  [
    solid("floor", at(0, -0.5, 0), [100, 1, 100], true),
    solid("box", at(0, 10, 0), [2, 2, 2]),
    solid("a", at(10, 10, 0), [2, 1, 2]),
    solid("b", at(12, 10, 0), [2, 1, 2]),
  ],
  [["a", "b"]],
);
const latest = {};
const contacts = new Set();
for (let i = 0; i < 180; i++) {
  const { moved, touches } = physicsWorld.step(1 / 60);
  for (const [id, m] of moved) latest[id] = m;
  for (const t of touches) if (t.started) contacts.add([t.a, t.b].sort().join("-"));
}
assert.ok(Math.abs(latest.box[13] - 1) < 0.1, `an unanchored box falls and rests on the floor (${latest.box[13]})`);
assert.ok(Math.abs(latest.b[12] - latest.a[12] - 2) < 1e-3, "welded parts move as one assembly");
assert.ok(contacts.has("box-floor"), "contacts start Touched");
physicsWorld.dispose();

console.log(`play mode: ${expectations.length} checks passed, character controller and physics ok`);
