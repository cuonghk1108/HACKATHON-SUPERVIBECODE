"""Server-side gateway. A configured provider is called once per extraction."""
import asyncio
import os
from contextvars import ContextVar

from openai import APIError, APITimeoutError, AsyncOpenAI
from pydantic import ValidationError

# Optional usage collector for the evaluation runner. No message content is stored.
usage_log = ContextVar("usage_log", default=None)


class ManualReview(Exception):
    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


async def parse_structured(instructions, content, schema, seconds):
    key = os.getenv("OPENAI_API_KEY", "").strip()
    if not key or os.getenv("AI02_MODE", "auto").lower() == "local":
        return None
    try:
        async with asyncio.timeout(seconds):
            async with AsyncOpenAI(api_key=key, max_retries=0, timeout=seconds) as client:
                response = await client.responses.parse(
                    model=os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
                    input=[{"role": "user", "content": content}],
                    instructions=instructions,
                    text_format=schema,
                    store=False,
                )
                collector = usage_log.get()
                if collector is not None:
                    collector.append(response.usage.model_dump() if response.usage else None)
                if response.status != "completed" or response.output_parsed is None:
                    raise ManualReview("AI_INCOMPLETE", "Kết quả chưa đầy đủ. Vui lòng nhập tay.")
                return response.output_parsed
    except (TimeoutError, APITimeoutError) as exc:
        raise ManualReview("AI_TIMEOUT", "Quá thời gian chờ. Vui lòng nhập tay.") from exc
    except (APIError, ValidationError, ValueError) as exc:
        raise ManualReview("AI_UNAVAILABLE", "Trích xuất bị gián đoạn. Vui lòng nhập tay.") from exc
