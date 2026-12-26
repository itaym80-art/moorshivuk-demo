"""What a fault is in (device, transformer, bottle, pipe, ...). The technicians and the operations
manager keep this list themselves, from the fault report form."""

from fastapi import APIRouter, status
from sqlalchemy import func, select

from app.deps import DbSession, FieldOrOperations, bad_request, conflict, not_found
from app.models import FaultFaultPart, FaultPart
from app.schemas.common import RequiredText, Schema

router = APIRouter(prefix="/fault-parts", tags=["faults"])


class FaultPartIn(Schema):
    name: RequiredText(50)


class FaultPartOut(Schema):
    id: int
    name: str


@router.get("", response_model=list[FaultPartOut])
def list_parts(db: DbSession, _: FieldOrOperations) -> list[FaultPart]:
    return list(db.scalars(select(FaultPart).where(FaultPart.is_active).order_by(FaultPart.id)))


@router.post("", response_model=FaultPartOut, status_code=status.HTTP_201_CREATED)
def add_part(body: FaultPartIn, db: DbSession, _: FieldOrOperations) -> FaultPart:
    existing = db.scalar(select(FaultPart).where(func.lower(FaultPart.name) == body.name.lower()))
    if existing is not None:
        if existing.is_active:
            raise conflict(f'האפשרות "{existing.name}" כבר קיימת ברשימה.')
        existing.is_active = True  # removed earlier while in use - bring it back
        db.commit()
        return existing
    part = FaultPart(name=body.name)
    db.add(part)
    db.commit()
    return part


@router.delete("/{part_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_part(part_id: int, db: DbSession, _: FieldOrOperations) -> None:
    """Removes the option from the list. Past faults that used it keep showing it."""
    part = db.get(FaultPart, part_id)
    if part is None or not part.is_active:
        raise not_found("האפשרות")
    if db.scalar(select(FaultFaultPart.fault_id).where(FaultFaultPart.part_id == part_id).limit(1)) is None:
        db.delete(part)
    else:
        part.is_active = False
    db.commit()


def load_parts(db: DbSession, part_ids: list[int]) -> list[FaultPart]:
    """The chosen parts of a new fault report; each must be on the current list."""
    ids = list(dict.fromkeys(part_ids))
    if not ids:
        return []
    parts = list(db.scalars(select(FaultPart).where(FaultPart.id.in_(ids), FaultPart.is_active)))
    if len(parts) != len(ids):
        raise bad_request("אחת מהאפשרויות שסומנו כבר לא קיימת ברשימה. יש לרענן ולסמן מחדש.")
    return sorted(parts, key=lambda p: p.id)
