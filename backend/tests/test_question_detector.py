import pytest

from app.services.question_detector import detect_question_rules


def test_direct_and_indirect_questions_detected():
    cases = [
        ("Tell me about yourself.", "hr"),
        ("Explain your final year project.", "project"),
        ("What is Python?", "technical"),
        ("What is the difference between SQL and NoSQL?", "technical"),
        ("Why should we hire you?", "hr"),
        ("Tell me about a time you handled a conflict in a team.", "behavioral"),
    ]
    for text, expected_type in cases:
        res = detect_question_rules(text)
        assert res.is_question is True, f"Missed question: {text}"
        assert res.is_complete is True
        assert res.question_type == expected_type, f"Wrong type for '{text}': {res.question_type}"


def test_follow_up_detection():
    res = detect_question_rules(
        "Can you explain that in more detail?",
        previous_questions=["Explain your final year project."],
    )
    assert res.is_question is True
    assert res.is_follow_up is True


def test_greetings_and_audio_checks_ignored():
    for text in ["Hello, good morning", "Can you hear me?", "Am I audible?", "Okay great, thanks"]:
        res = detect_question_rules(text)
        assert res.is_question is False, f"False positive on: {text}"


def test_duplicate_question_suppressed():
    res = detect_question_rules(
        "What is the difference between SQL and NoSQL?",
        previous_questions=["What is the difference between SQL and NoSQL"],
    )
    assert res.is_question is True
    assert res.is_duplicate is True


def test_incomplete_fragment_flagged():
    res = detect_question_rules("What is the difference between SQL and")
    assert res.is_complete is False


@pytest.mark.asyncio
async def test_hybrid_skips_ai_call_for_interrogative_without_qmark(monkeypatch):
    import app.services.question_detector as qd
    from app.config import Settings, reload_settings

    monkeypatch.setenv("AI_PROVIDER", "gemini")
    monkeypatch.setenv("AI_API_KEY", "synthetic-test-key-123456")
    reload_settings()

    async def _fail_if_called(**_kwargs):
        raise AssertionError("AI classifier should not run for clear interrogative questions")

    monkeypatch.setattr(qd, "generate_text_complete", _fail_if_called)
    try:
        res = await qd.detect_question_hybrid("What is polymorphism in OOP", use_ai=True)
        assert res.is_question is True
        assert res.is_complete is True
        assert res.method == "rules"
    finally:
        monkeypatch.delenv("AI_PROVIDER", raising=False)
        monkeypatch.delenv("AI_API_KEY", raising=False)
        reload_settings()
