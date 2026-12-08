from pydantic import BaseModel, Field

from app.domain.catalog import BloodGroup, Category, Icon, Need, Skill, Urgency


class Health(BaseModel):
    ok: bool


class Ready(BaseModel):
    ok: bool
    db_ms: float | None


class NeedInfo(BaseModel):
    id: Need
    label: str
    icon: Icon
    ttl_hours: int
    skills: list[Skill] = Field(description="Skills that fit, best first.")
    required_skill: Skill | None


class CategoryInfo(BaseModel):
    id: Category
    label: str
    shades: tuple[str, str, str] = Field(description="Pin colours for urgency 1, 2 and 3.")
    needs: list[NeedInfo]


class SkillInfo(BaseModel):
    id: Skill
    label: str


class UrgencyInfo(BaseModel):
    level: Urgency
    label: str
    description: str


class EmergencyNumber(BaseModel):
    name: str
    number: str


class Meta(BaseModel):
    categories: list[CategoryInfo]
    skills: list[SkillInfo]
    urgency: list[UrgencyInfo]
    emergency_numbers: list[EmergencyNumber]
    blood_groups: list[BloodGroup]
    map_style_url: str
    tunisia_bbox: tuple[float, float, float, float] = Field(description="west, south, east, north")
    dev_tools: bool = Field(
        description="Whether this API serves the /dev routes: the simulator, the "
        "privacy audit and the persona switcher. False in prod, where they aren't mounted."
    )
