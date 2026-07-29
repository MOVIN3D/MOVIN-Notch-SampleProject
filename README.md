# MOVIN → Notch Sample Project

A Notch Builder sample that receives **live motion capture** and a **live point cloud** from MOVIN and
drives a skinned character in real time.

| | |
|---|---|
| Project | [`js_movinman_motion+pointcloud.dfx`](js_movinman_motion+pointcloud.dfx) |
| MOVIN streaming target | **`NotchJS (Beta)`** |
| Characters | MOVINman V3 (54 bones) and Ch14 / Mixamo (57 bones) |
| Saved with | Notch Builder `1.0.2.017` |

The sample carries **both** characters and drives whichever one MOVIN is streaming — switch between
Actor and Character streaming and the scene follows, while the character you left behind returns to its
bind pose.

You need Notch **Builder** to open it (a Playback licence cannot open `.dfx` sources) and the
`MOVIN Point Cloud` block. Both character FBX files and the receiver script are packed inside the
`.dfx`, so there is nothing else to download.

## How it works

MOVIN sends the whole skeleton as a **JSON string** over two OSC addresses, and a Notch JavaScript node
parses it and drives the rig's bones directly.

That is deliberately not what the `MOVIN Mocap Skeleton` block does. The block has a built-in
retargeter that cannot be disabled, which forces MOVIN to send source motion (MOVINMan) rather than an
already-retargeted character, and it discards the per-bone local positions MOVIN sends — the actor's
calibrated skeleton offsets. This path bypasses the block, so both restrictions go away.

Be clear about what "offsets applied" means: the streamed offsets **replace** the rig's own bone
offsets, so the rig takes on the actor's limb lengths. That is the point — grounding and proportions
follow the person in front of the sensor. But the skin was bound to the rig's original proportions, so
it deforms accordingly, and for a body far from the rig's build that deformation is visible. There is no
runtime fix; a mesh can only be re-bound offline.

## Quick start

1. In MOVIN, set the streaming target to **`NotchJS (Beta)`** and start streaming.
2. Open the `.dfx` in Notch Builder.
3. Play the timeline. **OSC is only processed while the play head is running.**
4. The character matching the stream should move, and the point cloud should appear around it.

Nothing to configure — the receiver ships with its working values baked in. If nothing moves, open
**View → Log Window** and see [Diagnostics](#diagnostics).

---

## What the project contains

Everything must live in **one Layer** — the script only searches `UpdateContext.Layer`.

| Node | Type | Name | OSC address |
|---|---|---|---|
| Skeleton receiver | OSC Text | `movin_skeleton_json` | `/MOVIN/Notch/Skeleton` |
| Frame receiver | OSC Text | `movin_frame_json` | `/MOVIN/Notch/Frame` |
| Receiver script | Javascript Node | any | — |
| Character hierarchies | 3D Scene → bones | any | — |
| Point cloud | `MOVIN Point Cloud` | any | `/MOVIN/PointCloud` |

The script is [`movin_notch_mocap_receiver.js`](movin_notch_mocap_receiver.js), added as a JavaScript
resource and assigned to the Javascript Node. The `.dfx` references this repo's copy, so editing it here
and **reloading the resource in Notch** is how you change its behaviour — Notch packs the file as it was
when the resource was added, and a plain re-save will not pick up your edits. The original lives in the
MOVIN Studio repo under `Assets/notch streaming/`; the two are kept identical.

The two OSC Text node names above are load-bearing: the script resolves them by name.

## The 180° correction

MOVIN's rig and the FBX Notch imports face **opposite directions** — every bone's rest offset differs
from the streamed offset by a negated X and Z, with the magnitudes matching exactly. Negating two axes
is a 180° rotation about Y.

Correcting it takes **two settings that do different jobs**, and the sample ships both:

| Where | Setting |
|---|---|
| Script defaults | `position_x_sign = -1`, `position_z_sign = -1`, `euler_x_sign = -1`, `euler_z_sign = -1` |
| **Each** `3D Scene` node | `Rotation Heading = -180°` |

They are not alternatives. The signs conjugate each bone's *local* transform, which aligns the bone
frames — reflecting an axis negates that axis's translation and the rotation about the other two, so an
X-and-Z flip is those four values. But conjugating every local transform leaves the accumulated result
rotated by the same 180°, and the root rotation cancels that remainder. Apply one without the other and
the character is wrong in a different way.

`position_y_sign` and `euler_y_sign` stay at `1.0` — Y is the axis being rotated about.

Both sample rigs need the same values: of the Ch14 bones whose offsets can tell the two conventions
apart, every one favours the flip and none argue against it. The signs are shared by every rig because
they live on the script; the heading is per-rig because it lives on each `3D Scene` node. For a rig that
already agrees with MOVIN's orientation, set the four signs back to `1.0` and that rig's heading to `0`.

## Multiple characters in one project

Import as many rigs into the layer as you like. The receiver scores every hierarchy by how many
incoming bone names it matches **exactly** and drives the best one, so it follows whichever character
MOVIN is streaming:

```
movin selected hierarchy 'Root' (54/55 exact bone matches)
```

That works because the two rigs share no bone names — MOVINman uses `Hips`, `Spine`, while Ch14 uses
`mixamorig:Hips`. Streaming MOVINMan scores 54, streaming Ch14 scores 57, and the other rig scores 0.

Only exact matches count towards the choice. The case-insensitive and namespace-stripped fallbacks still
apply when *binding* bones inside the chosen hierarchy, but they are deliberately excluded from the
choice — those are precisely the matches that would let one rig's names bind to another's.

Switching characters is handled end to end. The receiver releases the previous rig's handles as soon as
the streamed `id` changes, so the outgoing character drops straight back to its bind pose instead of
freezing half-posed, and frames whose `id` does not match the current mapping are ignored, which stops
one rig's values being pushed through another's bone indices during the changeover.

Two things to know:

- **Notch's FBX importer names every hierarchy root `Scene Transform Root`**, so two rigs give you two
  nodes with the same name. That is fine here — auto-selection never looks the root up by name. It only
  matters if you pin one with `scene_transform_root_name`, since `FindNode` returns just one of them and
  you cannot say which. Rename the roots if you want to pin.
- Rigs that **do** share bone names cannot be told apart this way. Pin one.

## How bones are driven

The script does not write to bone nodes directly — Notch bones ignore `SetFloat` on their transform. Per
bone it creates a Null named `movin_handle_<bone>` and connects it to that bone's
**`Local Transform Override`** input, then writes position and rotation to the Null every frame. The
bone's own rest matrix is never touched, so skinning is unaffected.

Three consequences:

- **Do not create nodes named `movin_handle_*`.** On script reload, `Init()` deletes *every* node in the
  layer with that prefix, regardless of type.
- Handle Nulls accumulate flat in the layer — one per driven bone. They cannot be parented under the
  Javascript Node; doing so stops them updating.
- **`apply_position = 0` does not mean "keep the rig's own bone offsets" — it collapses the skeleton.**
  The override replaces a bone's whole local transform, so writing no position leaves the handle at
  `(0,0,0)` and every bone lands on top of its parent. The character becomes a knot at the origin and
  looks like it is not moving at all. There is no way to drive rotation while leaving the rig's offsets
  intact through this mechanism.

## Overriding the defaults

**The sample creates no global inputs or outputs.** Every value is a top-level `var` in the script,
already set to the working configuration.

Create a global input only to override one from the node instead of editing the script. Use the
**Add Global Input (float)** / **(string)** button on the Javascript Node; it creates the parameter named
`UnnamedInputParam…`, and **it does nothing until you rename it to match a script variable exactly.**

| Name | Type | Default | Purpose |
|---|---|---|---|
| `scene_transform_root_name` | string | empty = auto-select | Pin one hierarchy by node name |
| `skeleton_text_node_name` | string | `movin_skeleton_json` | Skeleton OSC Text node to read |
| `frame_text_node_name` | string | `movin_frame_json` | Frame OSC Text node to read |
| `skeleton_json` / `frame_json` | string | empty | Wire an OSC Text value in directly instead of looking the node up by name |
| `input_skeleton_scale` | float | `1.0` | Multiplies position only. `100` if your scene is in cm |
| `position_x_sign` / `_y_` / `_z_` | float | `-1` / `1` / `-1` | Per-axis sign for position |
| `euler_x_sign` / `_y_` / `_z_` | float | `-1` / `1` / `-1` | Per-axis sign for rotation |
| `apply_position` | float | `1.0` | Gate; on above 0.5. Leave it on |
| `apply_rotation` | float | `1.0` | Gate; on above 0.5 |
| `use_namespace_alias` | float | `1.0` | Let `mixamorig:Hips` bind to a node named `Hips` |
| `enabled_bone_names` | string | a 7-name list | Must be non-empty, but does **not** filter |
| `local_transform_override_input_name` | string | `Local Transform Override` | Bone input the handles connect to |
| `handle_node_type` | string | `3D::Null` | Type created for bone handles |
| `handle_node_prefix` | string | `movin_handle_` | Handle naming and cleanup prefix |

Two traps if you do create inputs:

- **A string input you create and leave blank replaces a working default with nothing**, and the required
  ones then throw every update. Fill it or delete it.
- **A float input left at `0` silently disables a feature.** `apply_position`, `apply_rotation` and
  `use_namespace_alias` are switches that are only on above `0.5`, and a `0` in `input_skeleton_scale` or
  any `*_sign` multiplies the value away.

`enabled_bone_names` is a leftover: the filter it fed is disabled, so every bone that resolves to a node
is applied. The value must still be non-empty, and changing it forces a re-map.

The script also writes six float diagnostics — `skeleton_valid`, `received_frame_index`,
`mapped_bone_count`, `applied_bone_count`, `handle_node_count`, `deleted_handle_node_count` — which you
can expose with **Add Global Output (float)**, renamed to match. The sample exposes none: the log reports
the same things and does not need an `Extractor` node per value.

## Diagnostics

Open **View → Log Window** and play. A healthy run looks like this:

```
movin_notch_mocap_receiver loaded, deleted handles: 0
movin_notch_mocap_receiver ready, auto-selecting among 1 of 8 layer nodes
movin selected hierarchy 'Root' (54/55 exact bone matches)
movin skeleton mapped: 54/55
```

| Log | Meaning |
|---|---|
| no `movin` lines at all | The script is not running. Check that a Javascript File is assigned on the node, and that the timeline is playing |
| `ready` but no `selected hierarchy` | No skeleton packet parsed. Check the OSC Text node names and addresses |
| `mapped: 0/N` | Skeleton arrived but no bone names matched. Compare rig node names against what MOVIN streams |
| `mapped: <n>/<total>`, `n` < total | Partial match, usually fine — see `RootBone` below |
| `could not drive: <names>` | Those names resolved to nodes that refused the override connection |
| `released N handles from the previous rig` | A character switch; expected when you change what MOVIN streams |
| mapped fully but nothing moves | Look for a leftover hierarchy — a second `3D Scene` with no resource, or duplicate node names. The receiver may be driving bones that render nothing |

`RootBone` is the usual partial-match culprit. MOVIN streams it as bone 0, and some rigs import a plain
transform of that name which has no `Local Transform Override` input. It is skipped safely —
`FlattenJoint` zeroes that bone on the actor path, so nothing is lost.

## Known limitations

- **One character at a time.** MOVIN streams a single character, and the receiver drives a single
  hierarchy. Two rigs cannot move simultaneously.
- Handle Nulls clutter the layer, and `handle_node_count` does not decrease when a skeleton shrinks.
- The frame packet is not chunked. A 55-bone rig is roughly 3 KB, which exceeds the Ethernet MTU and gets
  IP-fragmented. Fine over localhost; over a real network a single lost fragment drops the frame.
- A malformed OSC string throws out of the script's update.
- Orientation signs are shared by every rig in the project — see
  [The 180° correction](#the-180-correction).

---

# Setting up your own character

Building this from an empty Notch project. Nothing here is specific to the sample rigs.

## 1. Project settings

Enable OSC input and set the listener port to **`11235`**, which is what MOVIN's `NotchJS (Beta)`
target sends to. If MOVIN runs on another machine, set MOVIN's stream host to this one and open the
port in the firewall.

## 2. Import your character

Add a `3D Scene` node and point it at your FBX. Notch builds the hierarchy underneath it — a root
(usually named `Scene Transform Root`), the bone nodes, and the mesh.

**The bone node names have to match what MOVIN streams.** That is the one hard requirement, and it is
satisfied automatically when the FBX you load in Notch is the same rig you loaded in MOVIN. If the names
differ you can rename the Notch nodes, or rely on the case-insensitive and namespace-stripped fallbacks
— a rig whose bones are `mixamorig:Hips` binds to a node named `Hips`.

To see exactly what MOVIN is sending, start streaming and read the `Current Value` of the skeleton OSC
Text node once step 3 is done; it is the bone-name list verbatim.

## 3. Add the two OSC Text nodes

Names and addresses must be exact — the script resolves these nodes by name.

| Node name | OSC Address |
|---|---|
| `movin_skeleton_json` | `/MOVIN/Notch/Skeleton` |
| `movin_frame_json` | `/MOVIN/Notch/Frame` |

## 4. Add the receiver script

Add [`movin_notch_mocap_receiver.js`](movin_notch_mocap_receiver.js) as a JavaScript resource and assign
it to a `Javascript Node`.

**Do not create any global inputs or outputs.** The script's defaults are the working configuration, and
a parameter created but left unset is worse than no parameter at all — see
[Overriding the defaults](#overriding-the-defaults).

## 5. Keep it all in one Layer

The Javascript Node, both OSC Text nodes and the character hierarchy must share a Layer. The script only
searches `UpdateContext.Layer`.

## 6. Point cloud (optional)

Add a `MOVIN Point Cloud` node with OSC Address `/MOVIN/PointCloud`. Worth having even if you do not want
it in the final look — it arrives in true metres and is never transformed, so it is the reference that
tells you whether the character is the thing that is wrong.

## 7. Run it

Set MOVIN's streaming target to `NotchJS (Beta)`, start streaming, and **play the Notch timeline** — OSC
is only processed while the play head moves. Open **View → Log Window** and look for:

```
movin skeleton mapped: <n>/<total>
```

`n` should be within one or two of `total`. If it is `0`, the bone names do not match (step 2). See
[Diagnostics](#diagnostics) for the rest.

## 8. Fix the orientation

Expect the character to be facing backwards at this point, because MOVIN's rig and the FBX Notch imports
are 180° apart about Y. Apply both halves of [the 180° correction](#the-180-correction): the four sign
values, and `Rotation Heading = -180°` on your `3D Scene` node.

If your rig disagrees differently — mirrored rather than turned around, say — change one axis at a time
and judge against the point cloud rather than against your expectation.

## 9. Save

Two things to know about saving:

- **Editing the script does not update the project.** Notch packs the `.js` as it was when the resource
  was added, so after editing it you must reload the resource. A plain re-save keeps the stale copy.
- The `movin_handle_*` Nulls the script creates at runtime may end up saved in the project. Harmless —
  `Init()` deletes them by prefix on load — but they inflate the file. To avoid it, stop playback, reload
  the script resource, and save without playing again.

---

## `MOVIN Point Cloud`

| Attribute | Value |
|---|---|
| OSC Address | `/MOVIN/PointCloud` |
| Radius | `0.005` |

**Radius is a look setting only** — it does not track character scale.

The point cloud arrives in true metres and is unaffected by actor calibration, skeleton offsets or
`input_skeleton_scale`. That makes it a useful reference: if the character's feet do not sit where the
point cloud's feet are, the character's scale chain is off, not the cloud.

## Project-level settings

Left at Notch defaults:

| Setting | Value |
|---|---|
| OSC | Enabled |
| OSC address | `127.0.0.1` |
| OSC send port | `4000` |
| OSC listener port | `11235` |
| Network port | `3776` |

MOVIN defaults to port `11235` for the `NotchJS (Beta)` target. If MOVIN and Notch run on different
machines, set MOVIN's stream host accordingly and open the listener port in the firewall.

## Troubleshooting

**Nothing moves.**
Check the streaming target is `NotchJS (Beta)` — the `Notch` target speaks VMC and shares no OSC address
with this one, so the wrong choice produces silence. Then check the timeline is playing, then read the
log.

**Character explodes or limbs stretch.**
Check `input_skeleton_scale`, and that the rig hierarchy matches what MOVIN is sending.

**Character is mirrored or facing the wrong way.**
See [The 180° correction](#the-180-correction). Change one axis at a time and read the result against the
point cloud, which arrives in MOVIN's own space and is never transformed.

**Pose is right but the mesh looks wrong.**
Expected when the actor's proportions differ from the rig's — the offsets are applied by design. See
[How it works](#how-it-works).

**A character you switched away from stays mangled.**
Reload the JavaScript resource. Handle release depends on the current script.

**Notch asks for a missing resource on open.**
The assets are packed into the `.dfx`, but the recorded paths point at the machine the sample was
authored on. Dismiss the prompt — the embedded copies are used.

## What's inside the `.dfx`

A `.dfx` is a ZIP archive: the node graph lives in `Demolition.script`, and assets are stored under their
original authoring paths.

| Packed asset | |
|---|---|
| `movinman_v3.fbx` | MOVINman V3 rig |
| `ch14_nonpbr.fbx` + diffuse / normal / specular | Ch14 rig |
| `movin_notch_mocap_receiver.js` | the receiver script |

## Rig bone naming

- **MOVINman V3** — MOVIN naming: `Hips`, `Spine`/`Spine1`–`Spine3`, `Neck`/`Neck1`, `Head`,
  `Left`/`RightShoulder`–`Arm`–`ForeArm`–`Hand`, finger chains including `Pinky`,
  `Left`/`RightUpLeg`–`Leg`–`Foot`–`ToeBase`
- **Ch14** — Mixamo naming: the same hierarchy with a `mixamorig:` prefix, no `Pinky` chain, and an extra
  `HeadTop_End` / `Toe_End` terminator per chain

The receiver matches on name, with a case-insensitive and namespace-stripped fallback — see
[Multiple characters in one project](#multiple-characters-in-one-project).
