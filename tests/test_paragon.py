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
