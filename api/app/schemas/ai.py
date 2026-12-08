from typing import Annotated, Literal, Self

from pydantic import BaseModel, Field, model_validator

from app.domain.catalog import Category, Need, Urgency
from app.schemas.common import Input


class DraftIn(Input):
    text: Annotated[str, Field(min_length=1, max_length=500)]


class Draft(BaseModel):
    category: Category
    need: Need
    urgency: Urgency
    title: str
    confidence: Annotated[float, Field(ge=0, le=1)]


class ChatMessage(Input):
    role: Literal["user", "assistant"]
    content: Annotated[str, Field(min_length=1, max_length=2000)]


class ChatIn(Input):
    messages: Annotated[list[ChatMessage], Field(min_length=1, max_length=20)]

    @model_validator(mode="after")
    def _ends_with_a_question(self) -> Self:
        if self.messages[-1].role != "user":
            raise ValueError("the last message must be the user's")
        return self


class ChatEvent(BaseModel):
    type: Literal["delta", "done", "error"]
    text: str


class Place(BaseModel):
    label: str
    lon: float
    lat: float
