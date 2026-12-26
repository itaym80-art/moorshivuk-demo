"""Raw materials (inventory). Scents are raw materials of category 'scent'."""

from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, status
from pydantic import Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.deps import CurrentEmployee, DbSession, InventoryStaff, bad_request, conflict, not_found
from app.enums import MaterialCategory, MaterialUnit
from app.models import Device, LoadItem, RawMaterial, SiteCard
from app.schemas.common import RequiredText, Schema

router = APIRouter(tags=["materials"])

StockLevel = Literal["ok", "warning", "urgent"]
Quantity = Field(ge=0, le=Decimal("99999999.99"), decimal_places=2)


class MaterialIn(Schema):
    name: RequiredText(50)
    category: MaterialCategory = MaterialCategory.SCENT
    unit: MaterialUnit = MaterialUnit.LITERS
    quantity_on_hand: Decimal = Quantity
    safe_minimum_stock: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("99999999.99"), decimal_places=2)
    safe_maximum_stock: Decimal = Field(
        default=Decimal(1000), gt=0, le=Decimal("99999999.99"), decimal_places=2
    )
    alert_threshold_first_warning: int = Field(default=25, ge=0, le=100)
    alert_threshold_urgent: int = Field(default=10, ge=0, le=100)

    @model_validator(mode="after")
    def check_ranges(self) -> "MaterialIn":
        if self.safe_minimum_stock > self.safe_maximum_stock:
            raise ValueError("מלאי מינימום חייב להיות קטן ממלאי מקסימום.")
        if self.alert_threshold_urgent > self.alert_threshold_first_warning:
            raise ValueError("סף ההתראה הדחופה חייב להיות נמוך מסף האזהרה הראשונה.")
        return self


class MaterialOut(Schema):
    id: int
    name: str
    category: MaterialCategory
    unit: MaterialUnit
    quantity_on_hand: Decimal
    safe_minimum_stock: Decimal
    safe_maximum_stock: Decimal
    alert_threshold_first_warning: int
    alert_threshold_urgent: int
    stock_level: StockLevel


class ScentOut(Schema):
    id: int
    name: str
    quantity_on_hand: Decimal
    unit: MaterialUnit


def stock_level(material: RawMaterial) -> StockLevel:
    """Stock as a percentage of the safe maximum, against the material's alert thresholds."""
    if material.safe_maximum_stock <= 0:
        return "ok"
    percent = material.quantity_on_hand / material.safe_maximum_stock * 100
    if percent <= material.alert_threshold_urgent or material.quantity_on_hand < material.safe_minimum_stock:
        return "urgent"
    if percent <= material.alert_threshold_first_warning:
        return "warning"
    return "ok"


def _material_out(m: RawMaterial) -> MaterialOut:
    return MaterialOut(
        id=m.id,
        name=m.name,
        category=m.category,
        unit=m.unit,
        quantity_on_hand=m.quantity_on_hand,
        safe_minimum_stock=m.safe_minimum_stock,
        safe_maximum_stock=m.safe_maximum_stock,
        alert_threshold_first_warning=m.alert_threshold_first_warning,
        alert_threshold_urgent=m.alert_threshold_urgent,
        stock_level=stock_level(m),
    )


def _name_taken(db: DbSession, name: str, exclude_id: int | None = None) -> bool:
    query = select(RawMaterial.id).where(func.lower(RawMaterial.name) == name.lower())
    if exclude_id is not None:
        query = query.where(RawMaterial.id != exclude_id)
    return db.scalar(query) is not None


def resolve_scent(db: DbSession, scent_id: int | None, other: str | None) -> int | None:
    """The scent a site or device uses: one picked from the list, or one typed under "אחר".
    A typed name that is not a scent yet is added to the scents (with no stock), so loads and
    inventory keep working with it."""
    if other is not None:
        existing = db.scalar(select(RawMaterial).where(func.lower(RawMaterial.name) == other.lower()))
        if existing is not None:
            if existing.category != MaterialCategory.SCENT:
                raise bad_request(f'"{other}" כבר קיים במלאי כחומר שאינו ריח. יש להקליד שם אחר.')
            return existing.id
        scent = RawMaterial(name=other, category=MaterialCategory.SCENT, unit=MaterialUnit.LITERS)
        db.add(scent)
        db.flush()
        return scent.id
    if scent_id is None:
        return None
    scent = db.get(RawMaterial, scent_id)
    if scent is None or scent.category != MaterialCategory.SCENT:
        raise bad_request("יש לבחור ריח קיים.")
    return scent_id


@router.get("/scents", response_model=list[ScentOut])
def list_scents(db: DbSession, _: CurrentEmployee) -> list[RawMaterial]:
    return list(
        db.scalars(
            select(RawMaterial)
            .where(RawMaterial.category == MaterialCategory.SCENT)
            .order_by(RawMaterial.name)
        )
    )


@router.get("/materials", response_model=list[MaterialOut])
def list_materials(db: DbSession, _: InventoryStaff) -> list[MaterialOut]:
    materials = db.scalars(select(RawMaterial).order_by(RawMaterial.category, RawMaterial.name))
    return [_material_out(m) for m in materials]


@router.post("/materials", response_model=MaterialOut, status_code=status.HTTP_201_CREATED)
def create_material(body: MaterialIn, db: DbSession, _: InventoryStaff) -> MaterialOut:
    if _name_taken(db, body.name):
        raise conflict("כבר קיים חומר בשם זה.")
    material = RawMaterial(**body.model_dump())
    db.add(material)
    db.commit()
    return _material_out(material)


@router.put("/materials/{material_id}", response_model=MaterialOut)
def update_material(material_id: int, body: MaterialIn, db: DbSession, _: InventoryStaff) -> MaterialOut:
    material = db.get(RawMaterial, material_id)
    if material is None:
        raise not_found("החומר")
    if _name_taken(db, body.name, exclude_id=material_id):
        raise conflict("כבר קיים חומר בשם זה.")
    if material.category == MaterialCategory.SCENT and body.category != MaterialCategory.SCENT:
        in_use = db.scalar(select(func.count()).select_from(SiteCard).where(SiteCard.scent_id == material_id))
        if in_use:
            raise conflict(f"לא ניתן לשנות את קטגוריית הריח: {in_use} אתרים משתמשים בו.")
    for key, value in body.model_dump().items():
        setattr(material, key, value)
    db.commit()
    return _material_out(material)


@router.delete("/materials/{material_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_material(material_id: int, db: DbSession, _: InventoryStaff) -> None:
    material = db.get(RawMaterial, material_id)
    if material is None:
        raise not_found("החומר")
    # A material in use cannot be deleted: sites/devices use it as their scent and
    # load items reference it
    sites = db.scalar(select(func.count()).select_from(SiteCard).where(SiteCard.scent_id == material_id)) or 0
    if sites:
        raise conflict(
            f'לא ניתן למחוק את "{material.name}": {sites} אתרים משתמשים בו. יש לשנות את הריח באתרים אלה תחילה.'
        )
    devices = db.scalar(select(func.count()).select_from(Device).where(Device.scent_id == material_id)) or 0
    if devices:
        raise conflict(f'לא ניתן למחוק את "{material.name}": {devices} מכשירים משתמשים בו.')
    items = (
        db.scalar(select(func.count()).select_from(LoadItem).where(LoadItem.material_id == material_id)) or 0
    )
    if items:
        raise conflict(f'לא ניתן למחוק את "{material.name}": הוא מופיע ב-{items} פריטי המלצות העמסה.')
    db.delete(material)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise conflict(f'לא ניתן למחוק את "{material.name}": הוא בשימוש.') from exc
