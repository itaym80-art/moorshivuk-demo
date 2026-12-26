"""Photo upload / download (fault photos, device treatment photos)."""

import uuid

from fastapi import APIRouter, HTTPException, Response, UploadFile, status
from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.deps import CurrentEmployee, DbSession, not_found
from app.models import Photo
from app.schemas.common import Schema
from app.services.photos import InvalidPhotoError, process_photo

router = APIRouter(prefix="/photos", tags=["photos"])


class PhotoOut(Schema):
    id: uuid.UUID
    width: int
    height: int
    size_bytes: int


@router.post("", response_model=PhotoOut, status_code=status.HTTP_201_CREATED)
async def upload_photo(file: UploadFile, db: DbSession, employee: CurrentEmployee) -> Photo:
    settings = get_settings()
    limit = settings.photo_max_upload_mb * 1024 * 1024
    raw = await file.read(limit + 1)
    if len(raw) > limit:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE, f"התמונה גדולה מדי (עד {settings.photo_max_upload_mb}MB)."
        )
    if not raw:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "הקובץ ריק.")
    try:
        processed = await run_in_threadpool(process_photo, raw, settings.photo_max_side_px)
    except InvalidPhotoError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    photo = Photo(
        content_type=processed.content_type,
        data=processed.data,
        width=processed.width,
        height=processed.height,
        size_bytes=len(processed.data),
        uploaded_by_id=employee.id,
    )
    db.add(photo)
    db.commit()
    return photo


@router.get("/{photo_id}")
def get_photo(photo_id: uuid.UUID, db: DbSession, _: CurrentEmployee) -> Response:
    photo = db.get(Photo, photo_id)
    if photo is None:
        raise not_found("התמונה")
    return Response(
        content=photo.data,
        media_type=photo.content_type,
        headers={"Cache-Control": "private, max-age=86400, immutable", "X-Content-Type-Options": "nosniff"},
    )
