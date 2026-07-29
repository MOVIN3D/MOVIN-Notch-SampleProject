# MOVIN → Notch Sample Projects

Two Notch Builder sample projects that receive **live motion capture** and a **live point cloud** from
MOVIN and drive a skinned character in real time.

| Project | Character | Rig units | Character height | Notes |
|---|---|---|---|---|
| [`movinman_motion+pointcloud.dfx`](movinman_motion+pointcloud.dfx) | MOVINman V3 | meters | 1.76 m | Reference setup — 1:1 scale, nothing to convert |
| [`ch14_motion+pointcloud.dfx`](ch14_motion+pointcloud.dfx) | Ch14 (Mixamo) | centimeters | 133.18 units | Shows how to drive a non-metric / stylized rig |

You need Notch **Builder** to open these (a Playback licence cannot open `.dfx` sources), and the
MOVIN Notch blocks installed, which provide the two nodes used here: `MOVIN Mocap Skeleton` and
`MOVIN Point Cloud`. The character FBX is packed inside each `.dfx`, so there is nothing else to
download.

---

## Important: Actor streaming only

**MOVIN must stream in Actor mode.** The `MOVIN Mocap Skeleton` node only accepts Actor streams — no
other MOVIN streaming mode is supported. If Actor streaming is off, the node stays idle and the
character never moves, with no error shown.

---

## Quick start

1. Start MOVIN and begin streaming **as an Actor**.
2. Open one of the `.dfx` files in Notch Builder.
3. Select the `MOVIN Mocap Skeleton` node and make sure **Actor Name** matches the actor being
   streamed (see [Actor Name](#actor-name) below).
4. The character should start moving and the point cloud should appear around it.

If you swap in your own character, the one value you almost certainly have to change is
**Input Skeleton Scale** — see below.

---

## `MOVIN Mocap Skeleton`

Values as shipped in the samples:

| Attribute | `movinman` | `ch14` | What it does |
|---|---|---|---|
| Actor Name | `MOVINMan` | `MOVINMan` | Must match the actor being streamed |
| Select Actor Name | On | Off | On = pick from the discovered actor list; Off = type the name manually |
| **Input Skeleton Scale** | **1.0** | **50.0** | Converts the incoming skeleton into the character rig's unit scale |
| Mirrored | On | On | Mirrors the skeleton across the sagittal plane |
| Flip Z | On | On | Handedness fix between MOVIN and Notch |
| Keep Alive Time | 1.0 | 1.0 | Seconds to hold the last pose after the stream drops |

### Actor Name

The name depends on which MOVIN product is sending the stream:

| Source | Actor name |
|---|---|
| **MOVIN Studio** app | `MOVINMan` — always this fixed name |
| **MOVIN TRACIN STAGE** | `MOVIN_0`, `MOVIN_1`, … — one per tracked person |

Both samples are set to `MOVINMan`, i.e. they expect a MOVIN Studio stream. To use them with
TRACIN STAGE, change **Actor Name** to `MOVIN_0` (or whichever index you want), or turn on
**Select Actor Name** and pick from the discovered list.

For multiple people from TRACIN STAGE, add one `MOVIN Mocap Skeleton` node per actor — one set to
`MOVIN_0`, the next to `MOVIN_1`, and so on — each driving its own character.

### Input Skeleton Scale — how to pick a value

MOVIN sends skeleton data **in meters**. Your rig is not necessarily in meters. This value multiplies
the incoming skeleton so its bone positions land on your rig.

**Step 1 — start from the rig's unit scale.**

| Rig / FBX unit | Starting value |
|---|---|
| Meters (FBX `UnitScaleFactor` = 100) | `1` |
| Centimeters (FBX `UnitScaleFactor` = 1) | `100` |

**Step 2 — correct for character height.** The rule above only holds if the character is a
real-scale human (~1.7 m). For a stylized or non-real-scale rig, scale by the height ratio:

```
Input Skeleton Scale  ≈  units per meter  ×  (character height in meters / 1.7)
```

**Step 3 — fine-tune by eye.** Increase the value if the mocap skeleton is larger than the rig
(limbs stretched, character pulled apart, feet sinking through the floor); decrease it if the pose
collapses toward the origin.

**Why the samples use these values:**

- `movinman_v3.fbx` is a metric, real-scale rig (1.76 m tall, hips at 0.909 m), so `1.0` is exact.
- `ch14_nonpbr.fbx` is in centimeters but is *not* real-scale — 133.18 units tall with hips at
  35.07 units. The unit rule alone (`100`) is far too large. `50.0` was tuned by eye and sits between
  the hips-based estimate (35.07 / 0.9 ≈ 39) and the height-based estimate (133.18 / 1.76 ≈ 76).

### Related: the `3D Scene` node scale

`Input Skeleton Scale` only fixes the *skeleton*. The imported mesh still arrives in raw FBX units,
so a non-metric character also needs a scale on the `3D Scene` node to bring the whole scene back to
meters:

| Project | `3D Scene` Scale |
|---|---|
| `movinman` | 1.0 (already metric) |
| `ch14` | 0.01 (centimeters → meters) |

---

## `MOVIN Point Cloud`

| Attribute | `movinman` | `ch14` | What it does |
|---|---|---|---|
| OSC Address | `/MOVIN/PointCloud` | `/MOVIN/PointCloud` | Address the node listens on |
| Radius | 0.005 | 0.01834 | Per-point size |

**Radius is a look setting only** — it does not need to track character scale. The two samples differ
purely for visual taste.

---

## Project-level settings

Identical in both samples, and left at Notch defaults:

| Setting | Value |
|---|---|
| OSC | Enabled |
| OSC address | `127.0.0.1` |
| OSC send port | `4000` |
| OSC listener port | `11235` |
| Network port | `3776` |

If MOVIN and Notch run on different machines, change the OSC address accordingly and make sure the
listener port is open in the firewall.

---

## Troubleshooting

**Nothing moves, no error.**
Most likely MOVIN is not streaming in Actor mode — see
[Actor streaming only](#important-actor-streaming-only). Next, check that **Actor Name** matches the
actor being streamed: `MOVINMan` for MOVIN Studio, `MOVIN_0` / `MOVIN_1` / … for TRACIN STAGE.

**Character explodes, limbs stretch, or feet punch through the floor.**
`Input Skeleton Scale` is wrong for your rig. Start from the unit table above.

**Character is mirrored, or facing/leaning the wrong way.**
Toggle **Mirrored** and **Flip Z**. Both samples need both enabled; a rig authored with different
axis conventions may not.

**Character freezes in its last pose instead of resetting.**
That is **Keep Alive Time** doing its job. Raise it to ride out brief network dropouts, lower it to
fail fast.

**Point cloud and character are aligned but different sizes.**
Adjust the character, not the cloud. The point cloud arrives in meters and is not affected by
`Input Skeleton Scale`; if it does not match the character, the character's scale chain
(`Input Skeleton Scale` + `3D Scene` Scale) is off.

**Notch asks for a missing resource on open.**
The character FBX is packed into the `.dfx`, but the recorded path points at the machine the samples
were authored on. Dismiss the prompt — the embedded copy is used — or point Notch at your own copy.

---

## What's inside each `.dfx`

A `.dfx` is a ZIP archive: the node graph lives in `Demolition.script`, and assets are stored under
their original authoring paths. Each sample carries exactly one character:

| Project | Packed asset |
|---|---|
| `movinman_motion+pointcloud.dfx` | `movinman_v3.fbx` |
| `ch14_motion+pointcloud.dfx` | `ch14_nonpbr.fbx` |

---

## Rig bone naming

The two samples use different bone naming conventions, which the `MOVIN Mocap Skeleton` node handles
without extra configuration:

- **movinman** — MOVIN naming: `Hips`, `Spine`/`Spine1`–`Spine3`, `Neck`/`Neck1`, `Head`,
  `Left`/`RightShoulder`–`Arm`–`ForeArm`–`Hand`, finger chains including `Pinky`,
  `Left`/`RightUpLeg`–`Leg`–`Foot`–`ToeBase`
- **ch14** — Mixamo naming: the same hierarchy with a `mixamorig:` prefix, no `Pinky` chain, and an
  extra `HeadTop_End` / `Toe_End` terminator per chain
