"""Paragon Clash on the Games page: its own page, framed only by the dashboard, with no inline code and no network."""

import re
from pathlib import Path

from test_dashboard import call

STATIC = Path(__file__).resolve().parents[1] / "src" / "jarvis" / "server" / "static"


def test_the_game_page_needs_your_sign_in_and_only_the_dashboard_may_frame_it(dash):
    d, *_ = dash
    assert call(d, "/games/paragon", cookie=False)[0] == 401
    status, headers, body = call(d, "/games/paragon")
    assert status == 200 and b"PARAGON CLASH" in body
    assert "frame-ancestors 'self'" in headers["Content-Security-Policy"] and headers["X-Frame-Options"] == "SAMEORIGIN"
    assert "script-src 'self'" in headers["Content-Security-Policy"]                 # same strict policy otherwise
    assert "frame-ancestors 'none'" in call(d, "/api/state")[1]["Content-Security-Policy"]   # the rest stays unframeable
    for path in ("/static/paragon.js", "/static/paragon.css"):
        assert call(d, path)[0] == 200 and call(d, path, cookie=False)[0] == 401


def test_no_inline_code_and_nothing_from_outside():
    html = (STATIC / "paragon.html").read_text()
    assert "<script>" not in html and "<style" not in html and not re.search(r"\sstyle=", html)
    assert '<script src="/static/paragon.js" defer></script>' in html
    code = (STATIC / "paragon.js").read_text() + (STATIC / "paragon.css").read_text()
    for banned in ("fetch(", "XMLHttpRequest", "WebSocket", "googleapis", "http://", "https://", "eval(", "localStorage"):
        assert banned not in code, banned
    assert "/static/fonts/rajdhani-600.woff2" in code                               # the dashboard's own font


def test_the_games_page_has_a_tab_that_frames_it():
    js = (STATIC / "app.js").read_text()
    assert '["fight", "✦ Paragon Clash"]' in js and 'src: "/games/paragon"' in js
    assert 'if (GM.game === "fight") { renderFight(); return; }' in js


def test_the_3d_renderer_is_served_like_the_game_and_loads_only_its_own_files(dash):
    d, *_ = dash
    for path in ("/static/paragon3d.js", "/static/three-bundle.js", "/static/bodies.json", "/static/bodies.bin"):
        assert call(d, path)[0] == 200 and call(d, path, cookie=False)[0] == 401
    html = (STATIC / "paragon.html").read_text()
    assert '<script type="module" src="/static/paragon3d.js"></script>' in html
    js = (STATIC / "paragon3d.js").read_text()
    assert re.findall(r"fetch\(([^)]*)\)", js) == ["new URL('./bodies.json', import.meta.url", "new URL('./bodies.bin', import.meta.url"]
    for banned in ("XMLHttpRequest", "WebSocket", "http://", "https://", "eval(", "localStorage"):
        assert banned not in js, banned
    assert "import * as T from './three-bundle.js';" in js


def test_the_body_meshes_are_whole_and_credited():
    import json
    meta = json.loads((STATIC / "bodies.json").read_text())
    assert "CC0" in meta["license"] and "MakeHuman" in meta["license"]
    size = (STATIC / "bodies.bin").stat().st_size
    n = meta["count"]
    for v in meta["variants"].values():
        assert v["pos"] + n * 12 <= size
    assert set(meta["variants"]) == {"hero", "brute", "youth", "female"}


MODULES = ("arena-roof", "arena-forge", "arena-neon", "pipeline", "vfx3d", "anim3d", "outfits", "clips3d", "gear3d", "rig38")


def test_the_3d_modules_are_served_only_by_name_and_load_nothing_from_outside(dash):
    d, *_ = dash
    for name in MODULES + ("city-kit", "costume"):
        path = f"/static/modules/{name}.js"
        assert call(d, path)[0] == 200 and call(d, path, cookie=False)[0] == 401
    for bad in ("/static/modules/other.js", "/static/modules/../app.py", "/static/modules/pipeline.js.map"):
        assert call(d, bad)[0] == 404
    js = (STATIC / "paragon3d.js").read_text()
    for name in MODULES:
        assert f"from './modules/{name}.js'" in js
    assert "from './city-kit.js'" in (STATIC / "modules" / "arena-roof.js").read_text()
    assert "from './city-kit.js'" in (STATIC / "modules" / "arena-neon.js").read_text()
    assert "from './costume.js'" in (STATIC / "modules" / "outfits.js").read_text()
    for name in MODULES + ("city-kit", "costume"):
        code = (STATIC / "modules" / f"{name}.js").read_text()
        for banned in ("XMLHttpRequest", "WebSocket", "http://", "https://", "eval(", "new Function", "innerHTML"):
            assert banned not in code, (name, banned)
        fetches = re.findall(r"fetch\(([^)]*)\)", code)
        if name == "outfits":   # the outfit loader reads only the game's own heroes/ folder
            assert fetches and all(re.match(r"new URL\([`']heroes/", f) for f in fetches), fetches
        elif name == "clips3d":  # the clip driver reads only the game's own assets/anim folder
            assert fetches and all(re.match(r"new URL\('clips\.(json|bin)', BASE", f) for f in fetches), fetches
            assert "new URL('../assets/anim/', import.meta.url)" in code
        elif name == "gear3d":  # hero gear: no fetch; GLTFLoader reads only the game's own assets/heroes-gear folder
            assert not fetches, fetches
            assert re.findall(r"new URL\(([^)]*)\)", code) == ["`../assets/heroes-gear/${id}.glb`, import.meta.url"]
        elif name == "costume":  # costume detail maps: no fetch; TextureLoader reads only the game's own heroes/tex folder
            assert not fetches, fetches
            assert re.findall(r"new URL\(([^)]*)\)", code) == ["`heroes/tex/detail-${fam}.webp`, base"]
        elif name == "city-kit":  # the city kit reads only the game's own assets/arena-city folder
            assert fetches == ["BASE + 'models/' + name + '.glb'"], fetches
            assert "const BASE = new URL('../assets/arena-city/', import.meta.url).href;" in code
        else:
            assert not fetches, (name, fetches)
        if name != "pipeline":
            assert "localStorage" not in code, name
    # the one thing kept on the device: the graphics quality choice
    assert re.findall(r"localStorage\.(\w+)\(", (STATIC / "modules" / "pipeline.js").read_text()) == ["getItem", "setItem"]
    assert "const QKEY = 'pc3d-quality'" in (STATIC / "modules" / "pipeline.js").read_text()


def test_hero_outfits_are_served_only_by_exact_name_and_credited(dash):
    import json
    d, *_ = dash
    ids = json.loads((STATIC / "heroes" / "index.json").read_text())
    assert ids and set(ids) <= {"warden", "volt", "flux", "aerion", "kitsune", "graven", "flailo"}
    for hid in ids:
        meta = json.loads((STATIC / "heroes" / f"{hid}.json").read_text())
        for path in (f"/static/heroes/{hid}.json", f"/static/heroes/{hid}.bin"):
            assert call(d, path)[0] == 200 and call(d, path, cookie=False)[0] == 401
        for layer in meta["layers"]:
            for key in ("map", "normalMap", "ormMap", "emissiveMap"):
                if isinstance(layer["mat"].get(key), str):
                    assert call(d, "/static/heroes/" + layer["mat"][key])[0] == 200
    for bad in ("/static/heroes/../app.py", "/static/heroes/someone.json", "/static/heroes/tex/x.png", "/static/heroes/CREDITS.md"):
        assert call(d, bad)[0] == 404
    credits = (STATIC / "heroes" / "CREDITS.md").read_text()
    assert "CC0" in credits and "MakeHuman" in credits
    assert "from './modules/outfits.js'" in (STATIC / "paragon3d.js").read_text()


def test_arena_assets_are_served_only_by_exact_name(dash):
    d, *_ = dash
    folder = STATIC / "assets" / "arena-forge"
    files = sorted(p.name for p in folder.iterdir() if p.suffix in (".webp", ".glb"))
    assert files and "CC0" in (folder / "CREDITS.md").read_text()
    for name in files:
        assert call(d, f"/static/assets/arena-forge/{name}")[0] == 200
        assert call(d, f"/static/assets/arena-forge/{name}", cookie=False)[0] == 401
    for bad in ("/static/assets/arena-forge/CREDITS.md", "/static/assets/arena-forge/../../app.py",
                "/static/assets/arena-forge/x.png", "/static/assets/other/pipes.glb"):
        assert call(d, bad)[0] == 404


def test_city_arena_assets_are_served_only_by_exact_name(dash):
    d, *_ = dash
    folder = STATIC / "assets" / "arena-city"
    files = sorted(str(p.relative_to(folder)) for p in folder.rglob("*") if p.suffix in (".webp", ".glb"))
    credits = (folder / "CREDITS.md").read_text()
    assert files and "CC0" in credits
    for name in files:
        assert call(d, f"/static/assets/arena-city/{name}")[0] == 200
        assert call(d, f"/static/assets/arena-city/{name}", cookie=False)[0] == 401
        assert name.rsplit("/", 1)[1].split("_")[0] in credits or name.startswith("tex/"), name
    for bad in ("/static/assets/arena-city/CREDITS.md", "/static/assets/arena-city/../../app.py",
                "/static/assets/arena-city/tex/x.png", "/static/assets/arena-city/models/../tex/floor_d.webp"):
        assert call(d, bad)[0] == 404


def test_hero_gear_models_are_served_only_by_exact_name(dash):
    d, *_ = dash
    folder = STATIC / "assets" / "heroes-gear"
    assert "original" in (folder / "CREDITS.md").read_text()
    for name in ("volt", "kitsune", "graven", "rocks"):
        assert (folder / f"{name}.glb").is_file()
        assert call(d, f"/static/assets/heroes-gear/{name}.glb")[0] == 200
        assert call(d, f"/static/assets/heroes-gear/{name}.glb", cookie=False)[0] == 401
    for bad in ("/static/assets/heroes-gear/CREDITS.md", "/static/assets/heroes-gear/warden.glb", "/static/assets/heroes-gear/../anim/clips.bin"):
        assert call(d, bad)[0] == 404


def test_animation_clips_are_served_and_credited(dash):
    d, *_ = dash
    for name in ("clips.json", "clips.bin"):
        assert call(d, f"/static/assets/anim/{name}")[0] == 200
        assert call(d, f"/static/assets/anim/{name}", cookie=False)[0] == 401
    assert call(d, "/static/assets/anim/CREDITS.md")[0] == 404
    assert "CC0" in (STATIC / "assets" / "anim" / "CREDITS.md").read_text()
    assert "from './modules/clips3d.js'" in (STATIC / "paragon3d.js").read_text()
