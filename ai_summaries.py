import asyncio
import random
from typing import Awaitable, Callable


def split_text_into_chunks(text: str, chunk_limit: int = 22000) -> list[str]:
    if chunk_limit <= 0:
        raise ValueError('chunk_limit must be positive')
    chunks = []
    start = 0
    while start < len(text):
        end = min(start + chunk_limit, len(text))
        if end < len(text):
            boundary = text.rfind('\n', start, end)
            if boundary > start:
                end = boundary + 1
        part = text[start:end]
        if part.strip():
            chunks.append(part)
        start = end
    return chunks


class SummaryUnavailable(Exception):
    """No complete daily report can be generated from the provider responses."""


async def collect_chunk_summaries(
    chunks: list[str],
    build_prompt: Callable[[str], str],
    summarize_chunk: Callable[[str], Awaitable[str]],
    sleep_range: tuple[float, float],
) -> list[str]:
    summaries: list[str] = []
    for chunk in chunks:
        prompt = build_prompt(chunk)
        summary = await summarize_chunk(prompt)
        if summary and summary.strip():
            summaries.append(summary)
        await asyncio.sleep(sleep_range[0] if sleep_range[0] == sleep_range[1] else random.uniform(*sleep_range))
    return summaries
