PARAGON CLASH: an original arena fighting game, seven heroes

In JARVIS: Games page, Paragon Clash tab (served from src/jarvis/server/static, 3D on).

This folder: index.html is the game. Opened straight from disk it plays with the built-in 2D renderer.
For the 3D renderer, put paragon3d.js, three-bundle.js, bodies.json and bodies.bin from
src/jarvis/server/static next to index.html and serve the folder locally, for example:
  python3 -m http.server 8000      then open http://localhost:8000
Nothing is loaded from the web: the Rajdhani font (SIL Open Font Licence, fonts/OFL-Rajdhani.txt) ships with the game and it falls back to condensed system fonts if that folder is missing.

3D: three.js r170 (MIT, bundled in three-bundle.js). Hero bodies are built from the MakeHuman base mesh
and body-shape targets (CC0 1.0, makehumancommunity.org), rigged to the game's skeleton; costumes are
painted in a shader. Arenas: Harbor Rooftop (overcast concrete, rain) and Orbital Forge.

Heroes (all original characters):
  NIGHTWARDEN   gadget vigilante     special: Grapple line   super: BLACKOUT
  VOLTCASE      armoured inventor    special: Ion lance      super: OVERCLOCK
  FLUX          shape-shifting kid   special: Stone fist     super: FULL SHIFT
  AERION        sky-born powerhouse  special: Comet tackle   super: SKY BREAKER
  KITSUNE-9     blade ninja          special: Shuriken fan   super: NINE TAILS
  GRAVEN        gravity tyrant       special: Gravity well   super: EVENT HORIZON
  FLAILO        inflatable showman   special: Leaf-blower gust  super: GRAND OPENING

Each hero also has a second special (down + special): Cape glide, Repulsor burst, Speed shift, Sonic clap,
Shadow step, Mass slam and Noodle spin.

Modes: Arcade (beat the whole roster in a row; the CPU gets tougher), versus CPU (easy / normal / hard) or two
players on one keyboard. Arenas: Harbor Rooftop, Orbital Forge.
Best of three rounds, 99-second timer. A VS screen opens each match; heavy hits near a wall bounce the
opponent back for longer combos. Each arena has a prop you can grab and throw.

Controls
  Player 1: A D move, W jump, S crouch; J light, K heavy, L special, I super / EX, U grab (throw or prop)
  Player 2: arrow keys; , light  . heavy  / special  ; super / EX  ' grab (or numpad 1 2 3 5 0)
  Touch screens get on-screen buttons. Esc or P pauses.
  Block: hold away from your opponent (and down against low attacks).
  Combos: light, light, light; cancel lights into heavy; cancel any hit into your special.
  Heavy + toward = launcher, heavy + down = sweep. Double-tap toward to dash, away to backdash.
  Grab next to your opponent throws them (throws beat blocking).
  Super with a third of a bar = EX special (stronger); with a full bar = your super.
