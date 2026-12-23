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
