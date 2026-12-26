"""Resume upload, listing, review/edit, and deletion routes."""

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.db import get_db
from app.models.entities import Resume, StudentProfile
from app.schemas.api import ResumeOut, ResumeUpdate
from app.services.resume_parser import ResumeExtractionError, extract_raw_text, parse_resume_structured
from app.services.security import sanitize_filename

router = APIRouter(prefix="/api/resumes", tags=["resumes"])


@router.post("/upload", response_model=ResumeOut, status_code=status.HTTP_201_CREATED)
async def upload_resume(
    file: UploadFile = File(...),
    profile_id: str | None = Form(default=None),
    db: Session = Depends(get_db),
):
    cfg = get_settings()
    safe_name = sanitize_filename(file.filename or "resume.txt")
    # Read incrementally to avoid exhausting RAM on oversized uploads (e.g., 512 MB Render Free)
    chunks: list[bytes] = []
    total_read = 0
    limit = cfg.max_resume_bytes
    while True:
        chunk = await file.read(65536)
        if not chunk:
            break
        total_read += len(chunk)
        if total_read > limit:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Resume exceeds maximum allowed size of {cfg.max_resume_size_mb} MB.",
            )
        chunks.append(chunk)
    content = b"".join(chunks)

    if profile_id:
        if not db.get(StudentProfile, profile_id):
            raise HTTPException(status_code=404, detail="Selected student profile not found.")

    try:
        raw_text, file_type, file_warnings = extract_raw_text(content, safe_name)
    except ResumeExtractionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    structured, method, parse_warnings = await parse_resume_structured(raw_text)
    resume = Resume(
        profile_id=profile_id or None,
        filename=safe_name,
        file_type=file_type,
        file_size_bytes=len(content),
        raw_text=raw_text,
        structured_data=structured,
        extraction_method=method,
        extraction_warnings=file_warnings + parse_warnings,
    )
    db.add(resume)
    db.commit()
    db.refresh(resume)
    return resume


@router.get("", response_model=list[ResumeOut])
def list_resumes(profile_id: str | None = None, db: Session = Depends(get_db)):
    stmt = select(Resume).order_by(Resume.updated_at.desc())
    if profile_id:
        stmt = stmt.where(Resume.profile_id == profile_id)
    return db.execute(stmt).scalars().all()


@router.get("/{resume_id}", response_model=ResumeOut)
def get_resume(resume_id: str, db: Session = Depends(get_db)):
    resume = db.get(Resume, resume_id)
    if not resume:
        raise HTTPException(status_code=404, detail="Resume not found.")
    return resume


@router.put("/{resume_id}", response_model=ResumeOut)
def update_resume(resume_id: str, payload: ResumeUpdate, db: Session = Depends(get_db)):
    resume = db.get(Resume, resume_id)
    if not resume:
        raise HTTPException(status_code=404, detail="Resume not found.")
    resume.structured_data = payload.structured_data
    resume.extraction_method = "user_verified"
    db.commit()
    db.refresh(resume)
    return resume


@router.delete("/{resume_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_resume(resume_id: str, db: Session = Depends(get_db)):
    resume = db.get(Resume, resume_id)
    if not resume:
        raise HTTPException(status_code=404, detail="Resume not found.")
    db.delete(resume)
    db.commit()
