# Animation clips: sources and licences

`clips.bin` and `clips.json` hold 30 baked clips (30 fps, int16, 42 channels per frame) for the 3D heroes.
They were made offline by `tools/build_clips.py` from these sources:

| Source | Author | Licence | Clips used |
|---|---|---|---|
| Universal Animation Library (Standard), `AnimationLibrary_Godot_Standard.glb` | Quaternius (quaternius.com) | CC0 1.0 Universal (public domain dedication) | Idle_Loop, Punch_Enter, Punch_Jab, Punch_Cross, Walk_Loop, Sprint_Loop, Hit_Head, Hit_Chest, Death01 |
| Universal Animation Library 2 (Standard), `UAL2_Standard.glb` | Quaternius (quaternius.com) | CC0 1.0 Universal (public domain dedication) | NinjaJump_Start, NinjaJump_Idle_Loop, NinjaJump_Land, Hit_Knockback, LayToIdle, OverhandThrow, Idle_FoldArms_Loop |

Licence text shipped with both packs: "CC0 1.0 Universal (CC0 1.0) Public Domain Dedication,
https://creativecommons.org/publicdomain/zero/1.0/ . Models by @Quaternius". Attribution is not required; it is given here anyway.

Hand-keyed for Paragon Clash (original, built on the mocap guard pose): fight idle bounce, crouch, block,
crouch block, lead hook, lead kick, sweep, lead uppercut, flying kick, two-hand blast, back dash, win fist-pump.
Composites: fight walk (Walk_Loop legs + guard), forward dash (Sprint_Loop legs + guard), crouching jab and
air punch (Punch_Jab upper body on the crouch / NinjaJump tuck).

Only joint rotations/directions were taken; no meshes or textures from these packs are shipped.
