"""Session summary and preparation recommendation builder."""

from collections import Counter
from typing import Any

from app.models.entities import InterviewSession


def build_session_summary(session: InterviewSession) -> dict[str, Any]:
    """Generate an honest summary based solely on captured questions and transcripts.

    Does NOT claim to evaluate the student's spoken delivery because student
    microphone audio is not captured by default.
    """
    qa_items = list(session.qa_items or [])
    transcripts = list(session.transcripts or [])
    topic_counts = Counter(q.question_type for q in qa_items if q.question_type and q.question_type != "none")

    stt_latencies = [t.stt_latency_ms for t in transcripts if t.stt_latency_ms is not None]
    first_tok_latencies = [q.first_token_latency_ms for q in qa_items if q.first_token_latency_ms is not None]
    total_latencies = [q.total_latency_ms for q in qa_items if q.total_latency_ms is not None]

    recommendations: list[str] = []
    if topic_counts.get("technical", 0) > 0:
        recommendations.append(
            "Review core fundamentals and concise definitions for the technical topics asked in this session."
        )
    if topic_counts.get("project", 0) > 0:
        recommendations.append(
            "Practice explaining your project architecture, your exact contribution, and one challenge you solved."
        )
    if topic_counts.get("behavioral", 0) > 0:
        recommendations.append(
            "Prepare real STAR stories (Situation, Task, Action, Result) from your resume before your next mock."
        )
    if topic_counts.get("hr", 0) > 0:
        recommendations.append(
            "Refine a 60-second introduction connecting your education, key skills, and target role."
        )
    if not qa_items:
        recommendations.append(
            "No questions were recorded in this session. Verify incoming audio in Audio Diagnostics or add manual questions."
        )
    else:
        recommendations.append(
            "Practice speaking answers aloud in your own words rather than reading suggestions verbatim."
        )

    return {
        "total_questions": len(qa_items),
        "total_transcript_segments": len(transcripts),
        "topics_covered": dict(topic_counts),
        "follow_up_questions": sum(1 for q in qa_items if q.is_follow_up),
        "avg_stt_latency_ms": int(round(sum(stt_latencies) / len(stt_latencies))) if stt_latencies else None,
        "avg_first_token_latency_ms": (
            int(round(sum(first_tok_latencies) / len(first_tok_latencies))) if first_tok_latencies else None
        ),
        "avg_answer_total_latency_ms": (
            int(round(sum(total_latencies) / len(total_latencies))) if total_latencies else None
        ),
        "recommendations": recommendations,
        "evaluation_scope_note": (
            "Summary covers interviewer questions detected from incoming audio and generated practice suggestions. "
            "Student spoken delivery is NOT evaluated because microphone audio is excluded by default."
        ),
    }
