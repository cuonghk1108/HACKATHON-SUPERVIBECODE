"""Preview the exact masked text for a synthetic test case, without network calls."""
import argparse
import json
import sys
from pathlib import Path

from app.services.pii_filter import sanitize_pii


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Xem dữ liệu đã che của một ca AI01")
    parser.add_argument("case", nargs="?", default="M05")
    args = parser.parse_args()
    path = Path(__file__).resolve().parents[1] / "fixtures" / "messages_20.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    case = next((row for row in data["cases"] if row["id"] == args.case), None)
    if case is None:
        parser.error("Chọn mã từ M01 đến M20.")
    print(json.dumps(sanitize_pii(case["message"], data["contact_names"]),
                     indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
