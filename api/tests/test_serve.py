from pathlib import Path

from starlette.testclient import TestClient

from app.serve import create_combined


def _site(tmp_path: Path) -> tuple[Path, Path]:
    admin, web = tmp_path / "admin", tmp_path / "web"
    admin.mkdir()
    web.mkdir()
    (admin / "index.html").write_text("admin console")
    (web / "index.html").write_text("citizen app")
    (web / "app.js").write_text("render()")
    return admin, web


def test_the_citizen_app_is_at_the_root_and_the_console_under_admin(tmp_path: Path) -> None:
    admin, web = _site(tmp_path)
    client = TestClient(create_combined(admin, web))
    assert client.get("/").text == "citizen app"
    assert client.get("/app.js").headers["cache-control"] == "no-cache"
    assert client.get("/missing.js").status_code == 404
    redirect = client.get("/admin", follow_redirects=False)
    assert (redirect.status_code, redirect.headers["location"]) == (308, "/admin/")
    assert client.get("/admin/").text == "admin console"
    assert client.get("/admin/cockpit").text == "admin console"
    assert client.get("/api/healthz").json() == {"ok": True}


def test_without_the_citizen_app_the_console_stays_at_the_root(tmp_path: Path) -> None:
    admin, _ = _site(tmp_path)
    client = TestClient(create_combined(admin, tmp_path / "absent"))
    assert client.get("/").text == "admin console"
    assert client.get("/cockpit").text == "admin console"
