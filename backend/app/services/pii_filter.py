"""Local Vietnamese PII masking for CashFlow Guard AI."""
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable

EMAIL = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+", re.I)
BANK = re.compile(
    r"\b(?P<label>(?:số\s+(?:nhận\s+tiền|tài\s+khoản|tk)|tài\s+khoản|stk|vcb|tcb|mb(?:bank)?|"
    r"bidv|acb|vpbank|vietcombank|techcombank)\b[ \t]*(?:[:#-][ \t]*)?)"
    r"(?P<number>\d{8,16}|\d{4}(?:[ -]\d{4}){1,3})(?!\d)", re.I
)
PHONE = re.compile(
    r"(?<![\w+])(?:0|\+?84[ .-]?)[35789](?:[ .-]?\d){8}(?!\w)"
)
# Explicit Vietnamese uppercase letters keep ordinary lowercase verbs out of names.
UPPER = "A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ"
WORD = rf"[{UPPER}][^\W\d_]*"
TITLE = r"(?i:anh|chị|cô|chú|bác|em|ông|bà|mr\.?|ms\.?)"
TITLED_NAME = rf"(?<!\w){TITLE}[ \t]+{WORD}(?:[ \t]+{WORD})?"
CALENDAR_WORDS = {"mai", "thứ", "sáu", "hai", "ba", "tư", "năm", "bảy", "chủ nhật"}


def sanitize_pii(message: str, contact_names: Iterable[str] = (),
                 contextual_names: Iterable[str] = ()) -> dict:
    """Return only masked text and token metadata. Token numbering is local per message."""
    message = unicodedata.normalize("NFC", message)
    used = set(re.findall(r"\[(?:PHONE|BANK_ACC|EMAIL|NAME)_\d+\]", message))
    counts = Counter()
    by_value = {}

    def token(kind, value):
        key_value = value.casefold()
        if kind in {"PHONE", "BANK_ACC"}:
            key_value = re.sub(r"\D", "", value)
            if kind == "PHONE" and key_value.startswith("84"):
                key_value = "0" + key_value[2:]
        key = (kind, key_value)
        if key not in by_value:
            while True:
                counts[kind] += 1
                candidate = f"[{kind}_{counts[kind]}]"
                if candidate not in used:
                    break
            used.add(candidate)
            by_value[key] = candidate
        return by_value[key]

    text = EMAIL.sub(lambda m: token("EMAIL", m[0]), message)
    text = BANK.sub(lambda m: m["label"] + token("BANK_ACC", m["number"]), text)
    text = PHONE.sub(lambda m: token("PHONE", m[0]), text)
    names = sorted({unicodedata.normalize("NFC", n.strip()) for n in contact_names if n.strip()},
                   key=len, reverse=True)
    # Match all name forms in a single pass so numbering follows the preview.
    patterns = []
    if names:
        choices = "|".join(re.escape(n) for n in names)
        patterns.append(rf"(?<!\w){TITLE}[ \t]+(?i:{choices})(?!\w)")
    patterns.append(TITLED_NAME)
    # Ambiguous contact aliases (e.g. Thanh in "thanh toán") require a name slot.
    aliases = [re.escape(unicodedata.normalize("NFC", n.strip())) for n in contextual_names if n.strip()]
    if aliases:
        patterns.append(r"(?i:(?P<prefix>\bnhờ[ \t]+)(?P<alias>" + "|".join(aliases)
                        + r")(?=[ \t]+liên[ \t]+hệ\b))")
    bare_names = [n for n in names if n.casefold() not in CALENDAR_WORDS]
    if bare_names:
        pattern = r"(?<!\w)(?:" + "|".join(map(re.escape, bare_names)) + r")(?!\w)"
        patterns.append(f"(?i:{pattern})")

    def mask_name(match):
        if aliases and match["alias"]:
            return match["prefix"] + token("NAME", match["alias"])
        return token("NAME", match[0])

    text = re.sub("|".join(patterns), mask_name, text)

    kinds = {value: kind for (kind, _), value in by_value.items()}
    tokens = re.findall(r"\[(?:PHONE|BANK_ACC|EMAIL|NAME)_\d+\]", text)
    metadata = [{"type": kinds[t], "token": t} for t in dict.fromkeys(tokens) if t in kinds]
    return {"sanitized_message": text, "pii_redacted": metadata}
