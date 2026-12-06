"""Request bodies for the REST API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

UserType = Literal["casual", "visually_impaired", "handicapped"]
Language = Literal["en", "hi", "kn"]


class PairRequest(BaseModel):
    code: str = Field(min_length=1, max_length=12)
    name: str = Field(min_length=1, max_length=200)
    emergency_contact: str = Field(min_length=1, max_length=200)
    user_type: UserType
    height_cm: float = Field(gt=0, le=300)
    language: Language = "en"
    gps_enabled: bool = True
    device_id: str = Field(min_length=1, max_length=128)


class RoomMarkerInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    x: float
    y: float
    z: float = 0.0


class FeatureInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    class_name: str = Field(alias="class", min_length=1, max_length=64)
    x: float
    y: float
    working: bool = True
    note: str | None = Field(default=None, max_length=500)


class ZoneInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    class_name: str = Field(default="red_zone", alias="class", max_length=64)
    polygon: list[list[float]] | None = None
    reason: str = Field(min_length=1, max_length=500)
    x: float | None = None
    y: float | None = None
    radius: float | None = None


class FloorSaveRequest(BaseModel):
    origin_px: list[float] = Field(
        default_factory=lambda: [0.0, 0.0], min_length=2, max_length=2
    )
    scale_m_per_px: float = Field(gt=0, le=100)
    scale_points: list[list[float]] | None = None
    north_deg: float = 0.0
    walls: list[list[list[float]]] = Field(default_factory=list)
    markers: list[RoomMarkerInput] = Field(default_factory=list)
    features: list[FeatureInput] = Field(default_factory=list)
    zones: list[ZoneInput] = Field(default_factory=list)


class SubmissionApproveRequest(BaseModel):
    floor_id: str | None = None
    note: str | None = Field(default=None, max_length=500)
