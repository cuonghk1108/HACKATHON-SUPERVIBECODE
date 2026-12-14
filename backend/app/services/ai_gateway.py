"""Server-side gateway. A configured provider is called once per extraction."""
import asyncio
import os
from contextvars import ContextVar

import httpx
from openai import APIError, APITimeoutError, AsyncOpenAI
from pydantic import ValidationError

usage_log = ContextVar("ai_provider_usage", default=None)


def record_usage(input_tokens, output_tokens, cached_tokens=0):
    log = usage_log.get()
    if log is None:
        return
    if input_tokens is None or output_tokens is None:
        log.append(None)
        return
    log.append({
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "input_tokens_details": {"cached_tokens": cached_tokens},
    })


class ManualReview(Exception):
    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


async def parse_structured(instructions, content, schema, seconds):
    if os.getenv("AI02_MODE", "auto").lower() == "local":
        return None
    if os.getenv("AI_PROVIDER", "openai").lower() == "gemini":
        return await parse_gemini(instructions, content, schema, seconds)
    key = os.getenv("OPENAI_API_KEY", "").strip()
    if not key:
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
                if response.status != "completed" or response.output_parsed is None:
                    raise ManualReview("AI_INCOMPLETE", "Kết quả chưa đầy đủ. Vui lòng nhập tay.")
                usage = response.usage
                if usage:
                    details = usage.input_tokens_details
                    record_usage(usage.input_tokens, usage.output_tokens, details.cached_tokens if details else 0)
                else:
                    record_usage(None, None)
                return response.output_parsed
    except (TimeoutError, APITimeoutError) as exc:
        raise ManualReview("AI_TIMEOUT", "Quá thời gian chờ. Vui lòng nhập tay.") from exc
    except (APIError, ValidationError, ValueError) as exc:
        raise ManualReview("AI_UNAVAILABLE", "Trích xuất bị gián đoạn. Vui lòng nhập tay.") from exc


async def parse_gemini(instructions, content, schema, seconds):
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if not key:
        return None
    parts = [{"text": content}] if isinstance(content, str) else []
    if not isinstance(content, str):
        for image in content:
            mime, _, data = image["image_url"].removeprefix("data:").partition(";base64,")
            if mime not in {"image/png", "image/jpeg"} or not data:
                raise ManualReview("AI_UNAVAILABLE", "Ảnh không có định dạng được hỗ trợ.")
            parts.append({"inlineData": {"mimeType": mime, "data": data}})
    model = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
    docs = {
        "systemInstruction": {"parts": [{"text": instructions}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseJsonSchema": schema.model_json_schema(),
        },
    }
    try:
        async with asyncio.timeout(seconds):
            async with httpx.AsyncClient(timeout=seconds, follow_redirects=False) as client:
                response = await client.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                    headers={"x-goog-api-key": key}, json=docs,
                )
                response.raise_for_status()
        data = response.json()
        candidates = data.get("candidates", [])
        if not candidates or candidates[0].get("finishReason") != "STOP":
            raise ManualReview("AI_INCOMPLETE", "Kết quả chưa đầy đủ. Vui lòng nhập tay.")
        result = "".join(part.get("text", "") for part in candidates[0].get("content", {}).get("parts", [])
                         if not part.get("thought"))
        parsed = schema.model_validate_json(result)
        usage = data.get("usageMetadata") or {}
        output = usage.get("candidatesTokenCount")
        record_usage(
            usage.get("promptTokenCount"),
            output + usage.get("thoughtsTokenCount", 0) if output is not None else None,
            usage.get("cachedContentTokenCount", 0),
        )
        return parsed
    except (TimeoutError, httpx.TimeoutException):
        raise ManualReview("AI_TIMEOUT", "Quá thời gian chờ. Vui lòng nhập tay.") from None
    except (httpx.HTTPError, ImportError, ValueError, TypeError, KeyError):
        raise ManualReview("AI_UNAVAILABLE", "Gemini không trả được kết quả. Vui lòng nhập tay.") from None
