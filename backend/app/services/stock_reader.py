"""Read committed stock and historical inputs in the same transaction as cash."""
from datetime import date, timedelta
from collections import defaultdict

from fastapi import HTTPException


def read_inventory(db, anchor):
    end = anchor.isoformat()
    start = (anchor - timedelta(days=min(13, anchor.toordinal()-1))).isoformat()
    stock = dict(db.execute("""
        SELECT sku, SUM(CASE direction WHEN 'IN' THEN quantity ELSE -quantity END)
        FROM stock_movements WHERE moved_on <= ? GROUP BY sku
    """, (end,)))
    sales = defaultdict(list)
    for sku, qty in db.execute("""
        SELECT sku, SUM(quantity) FROM sales_history
        WHERE sale_on BETWEEN ? AND ? GROUP BY sku, sale_on
    """, (start, end)):
        sales[sku].append(qty)
    leads = defaultdict(list)
    for sku, ordered, received in db.execute("""
        SELECT sku, ordered_on, received_on FROM purchase_history WHERE received_on <= ?
    """, (end,)):
        leads[sku].append((date.fromisoformat(received)-date.fromisoformat(ordered)).days)
    items, warnings = [], []
    for p in db.execute("SELECT * FROM products ORDER BY sku"):
        sku = p["sku"]
        if stock.get(sku, 0) < 0:
            raise HTTPException(409, f"{sku}: tồn kho âm, cần đối chiếu nhập xuất.")
        if sku not in stock:
            warnings.append(f"{sku}: chưa có biến động kho, cần xác minh tồn đầu kỳ.")
            continue
        if not leads[sku] or not sales[sku]:
            warnings.append(f"{sku}: thiếu lịch sử bán hoặc giao hàng, chỉ hiển thị ước tính.")
        items.append(dict(sku=sku, stock=stock[sku], sales_14d=sales[sku],
                          lead_days=leads[sku], safety=p["safety_stock"],
                          target=p["target_stock"], unit_cost=p["unit_cost_vnd"]))
    if not items:
        warnings.append("Chưa có dữ liệu kho đủ để dự báo.")
    return items, warnings
