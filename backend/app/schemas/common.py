from typing import Annotated

from pydantic import BaseModel, BeforeValidator, ConfigDict, StringConstraints


class Schema(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Ref(Schema):
    """A minimal reference to a named entity."""

    id: int
    name: str


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def RequiredText(max_length: int) -> type[str]:
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=max_length)]  # type: ignore[return-value]


def OptionalText(max_length: int) -> type[str | None]:
    # The length limit applies to the string branch only; blanks become None first
    return Annotated[  # type: ignore[return-value]
        Annotated[str, StringConstraints(max_length=max_length)] | None,
        BeforeValidator(_blank_to_none),
    ]


class Message(Schema):
    message: str
