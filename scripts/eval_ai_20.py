"""Evaluate synthetic M01–M20 through the FastAPI application."""
import argparse
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from statistics import mean
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import httpx
from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.services.ai_gateway import usage_log


def evaluate(case, result, ok):
    gold = case["expected_promises"]
    got = result.get("promises", [])
    aligned = [got[i] if i < len(got) else {} for i in range(len(gold))]
    def count(predicate, check):
        pairs = [(p, a) for p, a in zip(gold, aligned) if predicate(p)]
        return [sum(bool(ok and check(p, a)) for p, a in pairs), len(pairs)]
    masked = result.get("sanitized_message", "")
    tokens = [t["token"] for t in result.get("pii_redacted", [])]
    target = case["expected_tokens"]
    correct = sum((Counter(target) & Counter(tokens)).values()) if ok and masked == case["expected_sanitized_message"] else 0
    money = re.findall(r"(?<!\d)\d{8}(?!\d)", case["expected_sanitized_message"])
    return {
        "amount": [int(ok and sorted(p["amount_vnd"] for p in gold) ==
                      sorted(p["amount_vnd"] for p in got)), 1],
        "date": count(lambda p: p["expected_on"], lambda p,a: p["expected_on"] == a.get("expected_on")),
        "review": count(lambda p: p["needs_review"], lambda p,a: a.get("needs_review") and
                        a.get("status") == "pending_review" and a.get("expected_on") == p["expected_on"]),
        "pii": [correct, len(target)],
        "money8": [sum((Counter(money) & Counter(re.findall(r"(?<!\d)\d{8}(?!\d)", masked))).values()) if ok else 0,len(money)],
        "full": [int(ok and masked == case["expected_sanitized_message"] and len(gold) == len(got)
                     and all(all(a.get(k) == p[k] for k in ("amount_vnd","expected_on","status","needs_review"))
                             for p,a in zip(gold,got))
                     and (not case["review_message"] or bool(result.get("warnings")))), 1],
    }


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--mode", choices=["local","auto"], default="local")
    cli.add_argument("--out", type=Path, default=ROOT/"docs")
    cli.add_argument("--node-port", type=int, help="Đo API Node đang chạy cục bộ ở cổng này.")
    for flag in ("input","cached","output"):
        cli.add_argument(f"--{flag}-vnd-per-million", type=float)
    args = cli.parse_args()
    if args.node_port and (args.mode != "local" or not 1 <= args.node_port <= 65535):
        cli.error("--node-port yêu cầu API loopback ở chế độ local.")
    if args.mode == "auto":
        provider = os.getenv("AI_PROVIDER", "openai").lower()
        key = {"openai": "OPENAI_API_KEY", "gemini": "GEMINI_API_KEY"}.get(provider)
        if not key or not os.getenv(key, "").strip():
            cli.error("Cần cấu hình nhà cung cấp và khóa tương ứng để đo dịch vụ thật.")
    os.environ["AI02_MODE"] = args.mode
    fixture = json.loads((ROOT/"fixtures/messages_20.json").read_text("utf8"))
    rows = []
    assert [c["id"] for c in fixture["cases"]] == [f"M{i:02}" for i in range(1,21)]
    usage = []
    token = usage_log.set(usage)
    try:
        client_context = (httpx.Client(base_url=f"http://127.0.0.1:{args.node_port}", timeout=15, trust_env=False)
                          if args.node_port else TestClient(app, raise_server_exceptions=False))
        with client_context as client:
            for case in fixture["cases"]:
                start = perf_counter()
                response = client.post("/api/promises/extract", json=dict(message=case["message"], **fixture["context"]))
                ms = (perf_counter()-start)*1000
                result = response.json() if response.status_code == 200 else {}
                ok = response.status_code == 200 and not result.get("error")
                rows.append(dict(id=case["id"], group=case["group"], ms=round(ms,3), http=response.status_code,
                                 mode=result.get("ai_mode"), error=result.get("error"), scores=evaluate(case,result,ok),
                                 expected=case["expected_promises"], actual=result.get("promises",[])))
    finally:
        usage_log.reset(token)
    totals = {k:[sum(r["scores"][k][i] for r in rows) for i in (0,1)] for k in rows[0]["scores"]}
    latency = mean(r["ms"] for r in rows)
    rates = [args.input_vnd_per_million,args.cached_vnd_per_million,args.output_vnd_per_million]
    cost = 0 if args.mode == "local" else None
    if args.mode == "auto" and len(usage) == sum(r["mode"] == "ai" for r in rows) and usage and all(usage) and all(x is not None and x>=0 for x in rates) and all(not r["error"] and r["http"]==200 for r in rows):
        cost = 0
        for u in usage:
            cached = (u.get("input_tokens_details") or {}).get("cached_tokens",0)
            cost += ((u["input_tokens"]-cached)*rates[0]+cached*rates[1]+u["output_tokens"]*rates[2])/1_000_000*5
    engine = "Node.js HTTP" if args.node_port else "FastAPI TestClient"
    report = dict(mode=args.mode, engine=engine, measured_at=datetime.now(timezone(timedelta(hours=7))).isoformat(),
                  scores=totals, average_ms=latency, provider_usage=usage, rates_vnd_per_million=rates,
                  provider_cost_vnd_per_100=cost, rows=rows)
    out=args.out
    out.mkdir(parents=True,exist_ok=True)
    (out/"ai_eval_report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),"utf8")
    labels=dict(amount="Tin khớp toàn bộ số tiền",date="Đợt đúng ngày cụ thể",review="Đợt cần duyệt giữ đúng ngày và trạng thái",
                pii="Thẻ PII khớp văn bản chuẩn",money8="Số 8 chữ số được giữ nguyên",full="Tin khớp toàn bộ trường nghiệp vụ")
    lines=["# AI04 · Đánh giá M01–M20","",f"Võ Xuân Cường · CashFlow Guard AI · {report['measured_at']}","",
           f"Chế độ {args.mode}. Đo qua {engine} trên 20 tin giả lập, mỗi tin một lần. Thời gian gồm xử lý HTTP.",
           "", "| Chỉ số | Đạt / tổng |","|---|---:|"]
    lines += [f"| {labels[k]} | {a}/{b} |" for k,(a,b) in totals.items()]
    lines += ["",f"Thời gian trung bình {latency:.2f} ms/tin. Phí API quy đổi cho 100 tin: {cost if cost is not None else 'chưa đủ dữ liệu'} VNĐ. Chỉ tính phí nhà cung cấp.",
              "", "| Tin | Nhóm | Khớp | ms |","|---|---|---|---:|"]
    lines += [f"| {r['id']} | {r['group']} | {'Đạt' if r['scores']['full'][0] else 'Lệch'} | {r['ms']:.2f} |" for r in rows]
    (out/"ai_eval_report.md").write_text("\n".join(lines)+"\n","utf8")
    print(totals, f"{latency:.2f} ms")
    return not (all(b and a/b >= {"amount":.95,"date":.90}.get(k,1)
                    for k,(a,b) in totals.items() if k!="full") and latency<2500 and all(r["http"]==200 and not r["error"] for r in rows))


if __name__ == "__main__":
    sys.exit(main())
