# Paragon Clash hero asset pipeline

Builds the 3D hero outfits served from `src/jarvis/server/static/heroes/`, fully offline.

* `build_bodies.py`: MakeHuman CC0 base mesh -> four rigged body variants (`bodies.json` / `bodies.bin`).
* `build_heroes.py`: fits MakeHuman community clothing/armour/hair (.mhclo) to each hero's body, skins it
  to the game skeleton, bakes the hero's costume design into its texture, simplifies heavy meshes
  (Blender decimate) and writes compact binaries (half-float positions/UVs, 8-bit normals) plus WebP textures.
* `designs.py`: the original costume designs (panels, stripes, emblems, glow lines), one function per hero.
* `heroes.json`: which asset, colour, material and design each hero layer uses.

## Rebuild

1. Download the CC0 MakeHuman asset packs (static.makehumancommunity.org/assets/assetpacks) and
   extract them into one folder (e.g. `dl/mhx`). Only CC0 assets are referenced; `CREDITS.md` in the
   output lists every asset with its author and licence, so a non-CC0 asset is easy to spot.
2. Create a Python venv with `bpy`, `numpy` and `pillow` (`pip install bpy numpy pillow`).
3. `python build_heroes.py <folder with base.obj, default.mhskel, default_weights.mhw> <assets folder> <output folder> [hero ids]`
4. Copy the output to the game's `heroes/` folder and run `tests/test_paragon.py`.

## Orbital Forge arena textures and models (`forge/`)

* `phget.py`: lists a Poly Haven asset's downloadable files (CC0).
* `mats.py`: resizes, tints and channel-packs CC0 scans (ambientCG, Poly Haven) into colour / normal / ARM WebP maps.
* `floor_atlas.py`: composites the deck atlas (plates, diamond-plate rows, hazard band, stencils, emblem).
* `export_glb.py` (Blender `bpy`): decimates the Poly Haven pipe and power-box models and exports GLB with WebP textures.

Output goes to `src/jarvis/server/static/assets/arena-forge/`; its `CREDITS.md` lists every source, author and licence.

## Animation clips (`anim/`)

* `build_clips.py`: bakes the CC0 Quaternius Universal Animation Library clips (UAL1 + UAL2, Godot "Standard" GLB)
  plus the hand-keyed Paragon moves (kicks, sweep, uppercut, flying kick, blast, blocks, win) into
  `assets/anim/clips.json` + `clips.bin` (30 fps, int16, 42 channels per frame). Uses `gltfanim.py`, `joints.py`, `rep.py`.
* At runtime `modules/clips3d.js` time-warps each clip to the engine's move frames, pulls the striking hand or foot
  onto the 2D hitbox on active frames, and applies each hero's own stance and rhythm (`STYLE` table).
