import json
from pathlib import Path

from app.config import Settings
from app.main import create_app

OUT = Path(__file__).resolve().parent.parent / "openapi.json"


def main() -> None:
    app = create_app(Settings(_env_file=None, faz3a_env="dev"))
    schema = app.openapi()
    OUT.write_text(json.dumps(schema, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {OUT.name}: {len(schema.get('paths', {}))} paths")  # noqa: T201


if __name__ == "__main__":
    main()
