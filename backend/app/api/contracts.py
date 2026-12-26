"""Customer contracts per site (marketing manager; operations manager too)."""

from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, status
from pydantic import Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.deps import ContractStaff, DbSession, bad_request, conflict, not_found
from app.enums import BillingCycle, ContractStatus
from app.models import Contract, SiteCard
from app.schemas.common import OptionalText, Ref, Schema

router = APIRouter(prefix="/contracts", tags=["contracts"])


class ContractIn(Schema):
    site_id: int
    start_date: date
    end_date: date
    monthly_fee: Decimal = Field(gt=0, le=Decimal("99999999.99"), decimal_places=2)
    billing_cycle: BillingCycle = BillingCycle.MONTHLY
    service_terms: OptionalText(4000) = None
    renewal_terms: OptionalText(4000) = None
    status: ContractStatus = ContractStatus.ACTIVE

    @model_validator(mode="after")
    def check_dates(self) -> "ContractIn":
        if self.end_date <= self.start_date:
            raise ValueError("תאריך הסיום חייב להיות אחרי תאריך ההתחלה.")
        return self


class ContractOut(Schema):
    id: int
    site: Ref
    site_address: str
    start_date: date
    end_date: date
    monthly_fee: Decimal
    billing_cycle: BillingCycle
    service_terms: str | None
    renewal_terms: str | None
    status: ContractStatus
    renewed_from_id: int | None
    created_at: datetime


def contract_out(c: Contract) -> ContractOut:
    return ContractOut(
        id=c.id,
        site=Ref(id=c.site.id, name=c.site.name),
        site_address=c.site.full_address,
        start_date=c.start_date,
        end_date=c.end_date,
        monthly_fee=c.monthly_fee,
        billing_cycle=c.billing_cycle,
        service_terms=c.service_terms,
        renewal_terms=c.renewal_terms,
        status=c.status,
        renewed_from_id=c.renewed_from_id,
        created_at=c.created_at,
    )


def _get(db: DbSession, contract_id: int) -> Contract:
    c = db.get(Contract, contract_id, options=[selectinload(Contract.site)])
    if c is None:
        raise not_found("החוזה")
    return c


@router.get("", response_model=list[ContractOut])
def list_contracts(db: DbSession, _: ContractStaff) -> list[ContractOut]:
    contracts = db.scalars(select(Contract).options(selectinload(Contract.site)).order_by(Contract.end_date))
    return [contract_out(c) for c in contracts]


@router.post("", response_model=ContractOut, status_code=status.HTTP_201_CREATED)
def create_contract(body: ContractIn, db: DbSession, _: ContractStaff) -> ContractOut:
    if db.get(SiteCard, body.site_id) is None:
        raise bad_request("יש לבחור אתר.")
    c = Contract(**body.model_dump())
    db.add(c)
    db.commit()
    return contract_out(_get(db, c.id))


@router.put("/{contract_id}", response_model=ContractOut)
def update_contract(contract_id: int, body: ContractIn, db: DbSession, _: ContractStaff) -> ContractOut:
    c = _get(db, contract_id)
    if db.get(SiteCard, body.site_id) is None:
        raise bad_request("יש לבחור אתר.")
    for key, value in body.model_dump().items():
        setattr(c, key, value)
    db.commit()
    db.expire(c)
    return contract_out(_get(db, contract_id))


@router.delete("/{contract_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_contract(contract_id: int, db: DbSession, _: ContractStaff) -> None:
    c = _get(db, contract_id)
    if db.scalar(select(Contract.id).where(Contract.renewed_from_id == contract_id)) is not None:
        raise conflict("לא ניתן למחוק חוזה שחודש - החידוש מפנה אליו.")
    db.delete(c)
    db.commit()
