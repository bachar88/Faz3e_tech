from typing import Any

from fastapi import FastAPI
from pydantic import BaseModel, TypeAdapter

from app.schemas.common import ErrorResponse
from app.schemas.ws import WsClientMessage, WsServerEvent

REF = "#/components/schemas/"

_DESCRIPTIONS = {
    400: "Bad request",
    401: "Not signed in",
    403: "Not allowed for you",
    404: "Not found",
    409: "Conflict with the request's current state",
    422: "Validation error",
    429: "Too many requests",
    503: "Unavailable",
}


def errors(*statuses: int) -> dict[int | str, dict[str, Any]]:
    return {
        status: {"model": ErrorResponse, "description": _DESCRIPTIONS[status]}
        for status in statuses
    }


def _replace_refs(node: Any, old: str, new: str) -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "$ref" and value == old:
                node[key] = new
            else:
                _replace_refs(value, old, new)
    elif isinstance(node, list):
        for item in node:
            _replace_refs(item, old, new)


def _add_schema(components: dict[str, Any], name: str, schema: dict[str, Any]) -> None:
    for def_name, definition in schema.pop("$defs", {}).items():
        components.setdefault(def_name, definition)
    components.setdefault(name, schema)


def _schema_of(target: type[BaseModel] | TypeAdapter[Any], mode: str) -> dict[str, Any]:
    if isinstance(target, TypeAdapter):
        return target.json_schema(ref_template=REF + "{model}", mode=mode)  # type: ignore[arg-type]
    return target.model_json_schema(ref_template=REF + "{model}", mode=mode)  # type: ignore[arg-type]


def install_openapi(app: FastAPI) -> None:
    generate = app.openapi

    def openapi() -> dict[str, Any]:
        if app.openapi_schema is not None:
            return app.openapi_schema
        schema = generate()
        components: dict[str, Any] = schema.setdefault("components", {}).setdefault("schemas", {})

        _add_schema(components, "ErrorResponse", _schema_of(ErrorResponse, "serialization"))
        _replace_refs(schema["paths"], REF + "HTTPValidationError", REF + "ErrorResponse")
        components.pop("HTTPValidationError", None)
        components.pop("ValidationError", None)

        _add_schema(
            components, "WsClientMessage", _schema_of(TypeAdapter(WsClientMessage), "validation")
        )
        _add_schema(
            components, "WsServerEvent", _schema_of(TypeAdapter(WsServerEvent), "serialization")
        )
        schema["components"]["schemas"] = dict(sorted(components.items()))
        return schema

    app.openapi = openapi  # type: ignore[method-assign]
