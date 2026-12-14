
"""Run S01–S07 on a dedicated local demo ledger, then verify separate invoices."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from time import perf_counter
from zipfile import ZipFile
from xml.etree import ElementTree as ET
import httpx
from pypdf import PdfReader

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=3000)
args = parser.parse_args()
if not 1 <= args.port <= 65535:
    parser.error("Cổng phải nằm trong khoảng 1–65535.")
BASE = f"http://127.0.0.1:{args.port}/api"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
def request(method,path,code=200,**kwargs):
    with httpx.Client(base_url=BASE,timeout=20,trust_env=False) as client:
        r = client.request(method,BASE+path,**kwargs)
    assert r.status_code == code, (method,path,r.status_code,r.text[:220])
    return r
def get(path):
    return request("GET",path).json()
def post(path,body,code=200):
    return request("POST",path,code,json=body).json()
def upload(path,name,data,mime,code=200):
    return request("POST",path,code,files={"file":(name,data,mime)}).json()
def cash(day="2026-12-10"):
    return get("/cashflow?as_of="+day)
def issue(code,qty,status=200,order="ORD-001"):
    return post("/inventory/fulfill",dict(barcode_or_sku=code,quantity=qty,order_id=order,moved_on="2026-12-10"),status)

assert get("/healthz")["status"] == "ok"
post("/demo/reset",dict(preset="s01_start"))
empty=cash()
assert empty["balance_vnd"]==30000000 and not any(empty[key] for key in ("invoices","payables","promises","pending_promises","payment_requests"))
bad=request("GET","/orders/sample-excel/error").content
valid=request("GET","/orders/sample-excel/valid").content
with ZipFile(BytesIO(valid)) as book:
    root = ET.fromstring(book.read("xl/workbook.xml"))
    assert [sheet.attrib["name"] for sheet in root.findall(".//{*}sheet")] == ["Customers", "Products", "Orders"]
err=upload("/orders/import/preview","orders_sample.xlsx",bad,XLSX)
assert err["error_count"]==1 and err["total_vnd"]==45000000 and any(r["row"]==5 and r["sku"]=="SKU_999" and not r["valid"] for r in err["rows"])
upload("/orders/import/commit","orders_sample.xlsx",bad,XLSX,422)
assert upload("/orders/import/commit","orders_sample_corrected.xlsx",valid,XLSX,201)["total_vnd"]==45000000
assert upload("/orders/import/commit","orders_sample_corrected.xlsx",valid,XLSX,409)["status"]=="duplicate"
assert not cash()["invoices"] and len(get("/orders")["orders"])==1
print("S01 PASS",flush=True)
a,b=issue("BC-COF001-893",15),issue("MIL001",25)
assert (a["stock_before"],a["stock_after"],a["invoice_id"],a["status"])==(28,13,None,"partial")
assert (b["stock_before"],b["stock_after"],b["invoice_id"],b["status"])==(40,15,"INV-001","fulfilled")
assert issue("BC-COF001-893",15,409)["stock_after"]==13
pdf=request("GET","/invoices/INV-001/pdf").content
page=PdfReader(BytesIO(pdf)).pages[0]
pdftext=page.extract_text()
for phrase in ("HÓA ĐƠN BÁN HÀNG","Quán Cà Phê Mộc","TỔNG CỘNG: 45.000.000 đ","Demo — Chứng từ minh họa","Sữa đặc"):
    assert phrase in pdftext, (phrase,pdftext)
assert b" rg" in page.get_contents().get_data()
print("S02 PASS",flush=True)
sample=request("GET","/inbound-docs/sample/IN-2026-01.pdf").content
t=perf_counter()
d=upload("/inbound-docs/extract","IN-2026-01.pdf",sample,"application/pdf")
duration=perf_counter()-t
ex=d["extracted"]
assert duration<3 and ex["invoice_no"]=="IN-2026-01" and ex["total_vnd"]==60000000 and ex["due_on"]=="2026-12-12"
approval=dict(doc_id=d["doc_id"],**ex)
assert post("/inbound-docs/approve",approval)["status"]=="approved"
assert post("/inbound-docs/approve",approval,409)["status"]=="already_approved"
assert len(cash()["payables"])==1
print(f"S03 PASS {duration*1000:.0f} ms",flush=True)
msg="Thứ Sáu này chị Lan (0912345678) trả trước 20 triệu, phần còn lại tuần sau."
ext=post("/promises/extract",dict(message=msg,invoice_id="INV-001",sent_at="2026-12-10T09:00:00+07:00",remaining_vnd=45000000,auto_save=False))
assert "[NAME_1] ([PHONE_1])" in ext["sanitized_message"]
a,b=ext["promises"]
assert (a["amount_vnd"],a["expected_on"],a["status"])==(20000000,"2026-12-11","draft")
assert (b["amount_vnd"],b["expected_on"],b["status"])==(25000000,None,"pending_review")
saved=post("/bills/INV-001/promises",dict(amount_vnd=20000000,due_date="2026-12-11",source_message=a["evidence"]),201)
pending=post("/bills/INV-001/promises",dict(amount_vnd=25000000,due_date=None,source_message=b["evidence"]),201)
cf=cash()
assert len(cf["promises"])==1 and cf["pending_promises"][0]["promise_id"]==pending["promise_id"]
print("S04 PASS",flush=True)
sim=post("/cashflow/scenarios",dict(promise_id=saved["promise_id"],delay_days=3,as_of="2026-12-10"))
assert [(c["minimum_on"],c["minimum_vnd"]) for c in (cf,sim)]==[("2026-12-12",-10000000),("2026-12-12",-30000000)]
assert len(cf["forecast"])==7 and [x["balance_vnd"] for x in cf["forecast"]]==[30000000,50000000,-10000000,-10000000,-10000000,-10000000,-10000000]
item=next(x for x in cf["items"] if x["sku"]=="COF001")
assert (item["reorder_point"],item["order_qty"],item["stockout_date"])==(19,12,"2026-12-13")
assert cf["decision_advisory"]["orders"][0]["first_qty"]==6 and cf["decision_advisory"]["after_full_vnd"]==-24400000
print("S05 PASS",flush=True)
assert post("/demo/clock", {"as_of": "2026-12-11"})["as_of"] == "2026-12-11"
assert get("/cashflow")["as_of"] == "2026-12-11"
qr=post("/payment-requests",dict(invoice_id="INV-001",amount_vnd=20000000),201)
event=dict(transaction_id="QA-TX-20261211",reference=qr["reference"],amount_vnd=20000000,recorded_on="2026-12-11")
assert qr["reference"]=="DEMO-QR-001"
with ThreadPoolExecutor(3) as pool:
    results=list(pool.map(lambda _:post("/payments/webhook",event)["result"],range(3)))
assert sorted(results)==["duplicate","duplicate","recorded"]
replay = post("/demo/payments/simulate", event)
assert replay["result"] == "matched" and replay["idempotent_replay"] and replay["ledger_rows_for_tx"] == 1
other=post("/payment-requests",dict(invoice_id="INV-001",amount_vnd=20000000),201)
bad_payment=post("/payments/webhook",dict(event,transaction_id="QA-MISMATCH",amount_vnd=18000000,reference=other["reference"]))
after=cash("2026-12-11")
assert after["balance_vnd"]==50000000 and len(after["ledger"])==1 and after["invoices"][0]["received_vnd"]==20000000 and after["promises"][0]["status"]=="received" and after["minimum_vnd"]==-10000000
assert bad_payment["result"]=="amount_mismatch" and next(p for p in after["payment_requests"] if p["reference"]==other["reference"])["status"]=="needs_reconciliation"
print("S06 PASS",flush=True)
xlsx=request("GET","/reports/operations.xlsx?as_of=2026-12-11").content
with ZipFile(BytesIO(xlsx)) as z:
    ns={"s":"http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    assert [x.attrib["name"] for x in ET.fromstring(z.read("xl/workbook.xml")).findall("s:sheets/s:sheet",ns)]==["TongHop","CongNoBanHang","TonKhoCanhBao"]
    def rows(index):
        return [[''.join(c.itertext()) for c in row] for row in ET.fromstring(z.read(f"xl/worksheets/sheet{index}.xml")).findall("s:sheetData/s:row",ns)]
    assert dict(rows(1)[1:])=={"Ngày mốc":"2026-12-11","Doanh thu":"45000000","Đã thu":"20000000","Phải thu":"25000000","Phải trả":"60000000","Tiền mặt":"50000000","Đáy dòng tiền 7 ngày":"-10000000"}
    assert rows(2)[1][0:2]==["ORD-001","INV-001"] and rows(2)[1][4:]==["45000000","20000000","25000000"]
    assert rows(3)[1][0]=="COF001" and rows(3)[1][2:5]==["13","19","12"]
print("S07 PASS",flush=True)

for suffix,name in [("002","Đại lý B"),("003","Đại lý C")]:
    target=BytesIO()
    with ZipFile(BytesIO(valid)) as src, ZipFile(target,"w") as dst:
        for meta in src.infolist():
            data=src.read(meta)
            if meta.filename.startswith("xl/worksheets/"):
                data=data.replace(b"ORD-001",("ORD-"+suffix).encode()).replace("Quán Cà Phê Mộc (Chị Lan)".encode(),name.encode()).replace(b">15<",b">1<").replace(b">25<",b">1<")
            dst.writestr(meta,data)
    assert upload("/orders/import/commit","orders_"+suffix+".xlsx",target.getvalue(),XLSX,201)["total_vnd"]==2280000
    path = "/orders/ORD-" + suffix + "/fulfill"
    scanned = [{"sku": "COF001", "qty": 1}, {"sku": "MIL001", "qty": 1}]
    before = get("/inventory/products?order_id=ORD-" + suffix)["products"]
    post(path, {"scanned_items": [scanned[0], {"sku": "MIL001", "qty": 2}], "moved_on": "2026-12-10"}, 422)
    current = get("/inventory/products?order_id=ORD-" + suffix)["products"]
    assert [item["stock"] for item in before] == [item["stock"] for item in current]
    finished = post(path, {"scanned_items": scanned, "moved_on": "2026-12-10"})
    assert finished["invoice"]["invoice_id"] == "INV-" + suffix and finished["invoice"]["total_vnd"] == 2280000
    other_pdf=request("GET","/invoices/INV-"+suffix+"/pdf").content
    assert name in PdfReader(BytesIO(other_pdf)).pages[0].extract_text()
billing={x["invoice_id"]:x["total_vnd"] for x in cash("2026-12-11")["invoices"]}
assert billing=={"INV-001":45000000,"INV-002":2280000,"INV-003":2280000}
print("MULTI ORDER PASS",flush=True)
