import argparse
import asyncio
import json
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final

from app.ai.client import AiUnavailable, Assistant
from app.config import get_settings
from app.schemas.ai import Draft

CASES: Final = Path(__file__).with_name("draft_cases.jsonl")
SPACING_S: Final = 2.2


@dataclass(frozen=True)
class Case:
    text: str
    category: str
    need: str
    urgency: int


@dataclass
class Score:
    model: str
    category: int = 0
    need: int = 0
    urgency: int = 0
    all_three: int = 0
    failed: dict[str, int] = field(default_factory=dict)
    ms: list[float] = field(default_factory=list)
    misses: list[str] = field(default_factory=list)

    def add(self, case: Case, draft: Draft | None, reason: str | None, ms: float) -> None:
        self.ms.append(ms)
        if draft is None:
            self.failed[reason or "?"] = self.failed.get(reason or "?", 0) + 1
            self.misses.append(f"  {reason}: {case.text[:70]}")
            return
        hits = (
            draft.category == case.category,
            draft.need == case.need,
            draft.urgency == case.urgency,
        )
        self.category += hits[0]
        self.need += hits[1]
        self.urgency += hits[2]
        self.all_three += all(hits)
        if not all(hits):
            self.misses.append(
                f"  expected {case.need}/{case.urgency}, got {draft.need}/{draft.urgency}: "
                f"{case.text[:60]}"
            )


def load_cases() -> list[Case]:
    lines = CASES.read_text(encoding="utf-8").splitlines()
    return [Case(**json.loads(line)) for line in lines if line.strip()]


def quantile(values: list[float], q: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(q * (len(ordered) - 1)))]


async def score_model(assistant: Assistant, model: str, cases: list[Case]) -> Score:
    score = Score(model)
    for index, case in enumerate(cases):
        if index:
            await asyncio.sleep(SPACING_S)
        started = time.perf_counter()
        try:
            draft: Draft | None = await assistant.draft(case.text, model=model)
            reason = None
        except AiUnavailable as error:
            draft, reason = None, error.reason
        score.add(case, draft, reason, (time.perf_counter() - started) * 1000)
    return score


def _ms(value: float) -> str:
    return f"{value:.0f} ms" if value < 1000 else f"{value / 1000:.2f} s"


def table(scores: list[Score], cases: int) -> str:
    def pct(hits: int) -> str:
        return f"{100 * hits / cases:.0f}%"

    head = (
        f"{'Model':<26}{'Cases':>6}{'Category':>10}{'Need':>7}{'Urgency':>9}"
        f"{'All three':>11}{'Failed':>8}{'p50':>10}{'p95':>10}"
    )
    rows = [head]
    for s in scores:
        failed = sum(s.failed.values())
        rows.append(
            f"{s.model:<26}{cases:>6}{pct(s.category):>10}{pct(s.need):>7}{pct(s.urgency):>9}"
            f"{pct(s.all_three):>11}{failed:>8}{_ms(quantile(s.ms, 0.5)):>10}"
            f"{_ms(quantile(s.ms, 0.95)):>10}"
        )
    return "\n".join(rows)


async def main(models: list[str], show_misses: bool) -> int:
    settings = get_settings()
    endpoint = settings.ai_endpoint
    if not endpoint.configured:
        sys.stderr.write(
            f"The AI provider ({endpoint.provider}) has no key: put it in .env, then `make dev`.\n"
        )
        return 1
    cases = load_cases()
    assistant = Assistant(endpoint)
    sys.stdout.write(
        f"Scoring {len(cases)} cases on {', '.join(models)} through {endpoint.provider} "
        "(about 90 s)...\n"
    )
    try:
        scores = await asyncio.gather(*(score_model(assistant, m, cases) for m in models))
    finally:
        await assistant.close()
    sys.stdout.write(table(list(scores), len(cases)) + "\n")
    for s in scores:
        if s.failed:
            reasons = ", ".join(f"{count} {reason}" for reason, count in s.failed.items())
            sys.stdout.write(f"{s.model} failures: {reasons}\n")
        if show_misses and s.misses:
            sys.stdout.write(f"{s.model} misses:\n" + "\n".join(s.misses) + "\n")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Score the draft models on draft_cases.jsonl: accuracy and latency."
    )
    parser.add_argument("--models", help="comma-separated; default: the draft and chat models")
    parser.add_argument("--misses", action="store_true", help="list every case a model got wrong")
    args = parser.parse_args()
    endpoint = get_settings().ai_endpoint
    chosen = (
        args.models.split(",")
        if args.models
        else list(dict.fromkeys([endpoint.draft_model, endpoint.chat_model]))
    )
    sys.exit(asyncio.run(main(chosen, args.misses)))
