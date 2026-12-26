import io

from docx import Document
import fitz
import pytest

from app.services.resume_parser import (
    ResumeExtractionError,
    build_resume_context_summary,
    extract_raw_text,
    parse_resume_heuristic,
)

SAMPLE_RESUME = """Aarav Sharma
aarav.sharma@example.com | +91-9876543210

Education
B.Tech in Computer Science, NIT Trichy (2021 - 2025)

Technical Skills
Python, TypeScript, SQL, FastAPI, React, Docker, PostgreSQL, Git

Projects
Real-Time Attendance Tracker
- Built a REST API using FastAPI and PostgreSQL to record attendance logs.
- Created a React dashboard with TypeScript and Tailwind CSS.

Internships
Software Engineering Intern, ExampleTech (May 2024 - July 2024)
- Automated API integration tests in Python and pytest.

Certifications
AWS Cloud Practitioner
"""


def test_txt_extraction_and_heuristic_parse():
    raw, ftype, warnings = extract_raw_text(SAMPLE_RESUME.encode("utf-8"), "aarav.txt")
    assert ftype == "txt"
    assert "Aarav Sharma" in raw
    parsed = parse_resume_heuristic(raw)
    assert parsed["name"] == "Aarav Sharma"
    assert parsed["email"] == "aarav.sharma@example.com"
    assert "Python" in parsed["programming_languages"]
    assert "FastAPI" in parsed["frameworks"]
    assert "React" in parsed["frameworks"]
    assert "Docker" in parsed["tools"]
    assert len(parsed["projects"]) >= 1
    assert parsed["projects"][0]["title"] == "Real-Time Attendance Tracker"
    summary = build_resume_context_summary(parsed)
    assert "Aarav Sharma" in summary
    assert "FastAPI" in summary


def test_pdf_extraction_with_pymupdf():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((50, 72), SAMPLE_RESUME)
    pdf_bytes = doc.tobytes()
    doc.close()

    raw, ftype, _ = extract_raw_text(pdf_bytes, "aarav.pdf")
    assert ftype == "pdf"
    assert "NIT Trichy" in raw


def test_scanned_empty_pdf_rejected():
    doc = fitz.open()
    doc.new_page()  # blank page simulating image-only scan with no selectable text
    pdf_bytes = doc.tobytes()
    doc.close()

    with pytest.raises(ResumeExtractionError, match="scanned"):
        extract_raw_text(pdf_bytes, "scan.pdf")


def test_docx_extraction():
    doc = Document()
    for line in SAMPLE_RESUME.splitlines():
        doc.add_paragraph(line)
    buf = io.BytesIO()
    doc.save(buf)

    raw, ftype, _ = extract_raw_text(buf.getvalue(), "aarav.docx")
    assert ftype == "docx"
    assert "Real-Time Attendance Tracker" in raw


def test_unsupported_extension_and_empty_rejected():
    with pytest.raises(ResumeExtractionError, match="Unsupported file type"):
        extract_raw_text(b"hello", "resume.exe")
    with pytest.raises(ResumeExtractionError, match="empty"):
        extract_raw_text(b"", "resume.txt")
