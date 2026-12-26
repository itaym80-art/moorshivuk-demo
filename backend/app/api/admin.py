"""Employee lists for filters."""

from fastapi import APIRouter
from sqlalchemy import select

from app.deps import DbSession, OperationsManager
from app.enums import EmployeeStatus, Role
from app.models import Employee
from app.schemas.common import Schema

router = APIRouter(tags=["admin"])


class EmployeeOption(Schema):
    id: int
    full_name: str
    role: Role
    is_active: bool


def _employees(db: DbSession, *roles: Role) -> list[EmployeeOption]:
    employees = db.scalars(select(Employee).where(Employee.role.in_(roles)).order_by(Employee.full_name))
    return [
        EmployeeOption(
            id=e.id, full_name=e.full_name, role=e.role, is_active=e.status == EmployeeStatus.ACTIVE
        )
        for e in employees
    ]


@router.get("/employees/technicians", response_model=list[EmployeeOption])
def list_technicians(db: DbSession, _: OperationsManager) -> list[EmployeeOption]:
    return _employees(db, Role.FIELD_TECHNICIAN)


@router.get("/employees/visit-documenters", response_model=list[EmployeeOption])
def list_visit_documenters(db: DbSession, _: OperationsManager) -> list[EmployeeOption]:
    """Who documents visits - the technicians and the operations manager: the visit history filter."""
    return _employees(db, Role.FIELD_TECHNICIAN, Role.OPERATIONS_MANAGER)
