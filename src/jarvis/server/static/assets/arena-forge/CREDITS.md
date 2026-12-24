# Orbital Forge arena: asset credits

Every third-party asset used here is released under **CC0 1.0 Universal** (public domain dedication).
No attribution is required; it is recorded here for provenance. Files were resized, re-tinted,
channel-packed (ARM = R ambient occlusion, G roughness, B metalness) and re-encoded as WebP;
the glTF models were decimated and re-exported with WebP textures using Blender's Python module.

## Textures

| Shipped file(s) | Source asset | Author | Licence | Source URL |
|---|---|---|---|---|
| `floor_color/normal/arm.webp` (composited deck atlas: worn steel plates) | Metal055A | ambientCG (Lennart Demes) | CC0 1.0 | https://ambientcg.com/view?id=Metal055A |
| `floor_*.webp` (diamond-plate rows), `dia_*.webp` | Metal Plate (`metal_plate`) | Rob Tuytel / Poly Haven | CC0 1.0 | https://polyhaven.com/a/metal_plate |
| `floor_*.webp` (paint wear on the hazard band, stencils, emblem), `paint_*.webp`, `haz_*.webp` | PaintedMetal012 | ambientCG (Lennart Demes) | CC0 1.0 | https://ambientcg.com/view?id=PaintedMetal012 |
| `plate_*.webp` | Metal Plate 02 (`metal_plate_02`) | Rob Tuytel / Poly Haven | CC0 1.0 | https://polyhaven.com/a/metal_plate_02 |
| `blue_*.webp` | Blue Metal Plate (`blue_metal_plate`) | Rob Tuytel / Poly Haven | CC0 1.0 | https://polyhaven.com/a/blue_metal_plate |
| `steel_*.webp`, `haz_color.webp` (bare steel under the chips) | Metal055A | ambientCG (Lennart Demes) | CC0 1.0 | https://ambientcg.com/view?id=Metal055A |
| `grate_*.webp` (with opacity in alpha) | MetalWalkway004 | ambientCG (Lennart Demes) | CC0 1.0 | https://ambientcg.com/view?id=MetalWalkway004 |
| `rubber_*.webp` | Rubber004 | ambientCG (Lennart Demes) | CC0 1.0 | https://ambientcg.com/view?id=Rubber004 |
| `shutter_*.webp` | Painted Metal Shutter (`painted_metal_shutter`) | Dario Barresi, Rico Cilliers, Charlotte Baglioni / Poly Haven | CC0 1.0 | https://polyhaven.com/a/painted_metal_shutter |

Download endpoints used: `https://ambientcg.com/get?file=<ID>_1K-JPG.zip` (Metal055A also `_2K-JPG`),
`https://api.polyhaven.com/files/<id>` (1k glTF packages from `dl.polyhaven.org`).

## Models

| Shipped file | Source asset | Author | Licence | Source URL |
|---|---|---|---|---|
| `pipes.glb` | Modular Industrial Pipes 01 | Jorge Camacho / Poly Haven | CC0 1.0 | https://polyhaven.com/a/modular_industrial_pipes_01 |
| `powerbox.glb` | Power Box 01 | Rico Cilliers, Yann Kervran / Poly Haven | CC0 1.0 | https://polyhaven.com/a/power_box_01 |

## Made for this project

- Floor atlas layout, hazard stripes, stencils ("DECK 07", "FORGE BAY", "KEEP CLEAR", "OF-07"), the
  centre emblem and scuff/grime passes were composited procedurally (`_src` tooling, numpy + Pillow).
  Stencil lettering was rasterised from DejaVu Sans Bold (Bitstream Vera / DejaVu licence, free to
  embed in raster output).
- Deck wear pass (Dec 2026): grime packed into the plate seams and corners (rougher, darker, less metallic),
  a traffic-polished lane streaked along the fighting axis, and boot scuffs, baked into `floor_arm.webp` and
  `floor_color.webp` from the earlier atlas with numpy + Pillow (no new third-party source).
- Mid-ground foundry structure (Dec 2026): the gantry crane (braced portal legs, box girder, service catwalk,
  side work platforms, ladders), the underhung trolley and hanging ladle with its molten-metal shader and
  embers, coolant mains with flanges, gate valves, handwheels and gauges, cable bundles, the ribbed hull walls
  with viewports and portholes, and the deck drain grates are all modelled in code in `modules/arena-forge.js`
  and reuse the CC0 materials listed above. No new files were added for them.
- All structural geometry (deck plates, curb, rails, catwalks, I-beams, trusses, vessels, presses,
  turbine set, docking arm, freighter, station modules), the planet/cloud/atmosphere shaders, window and
  solar-cell textures are authored in code in `modules/arena-forge.js`.
