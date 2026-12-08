"""Read committed stock and historical inputs in the same transaction as cash."""
from collections import defaultdict
from datetime import timedelta

from fastapi import HTTPException


def read_inventory(db, anchor):
    start = anchor - timedelta(days=min(13, anchor.toordinal() - 1))
    stock = {
        row["sku"]: row["balance"]
        for row in db.execute(
            """
            SELECT sku, SUM(CASE direction WHEN 'IN' THEN quantity ELSE -quantity END) AS balance
            FROM stock_movements
            WHERE moved_on <= %s
            GROUP BY sku
            """,
            (anchor,),
        ).fetchall()
    }

    sales = defaultdict(list)
    for row in db.execute(
        """
        SELECT sku, SUM(quantity) AS quantity
        FROM sales_history
        WHERE sale_on BETWEEN %s AND %s
        GROUP BY sku, sale_on
        """,
        (start, anchor),
    ).fetchall():
        sales[row["sku"]].append(row["quantity"])

    leads = defaultdict(list)
    for row in db.execute(
        """
        SELECT sku, ordered_on, received_on
        FROM purchase_history
        WHERE received_on <= %s
        """,
        (anchor,),
    ).fetchall():
        leads[row["sku"]].append((row["received_on"] - row["ordered_on"]).days)

    items, warnings = [], []
    for product in db.execute("SELECT * FROM products ORDER BY sku").fetchall():
        sku = product["sku"]
        if stock.get(sku, 0) < 0:
            raise HTTPException(409, f"{sku}: tồn kho âm, cần đối chiếu nhập xuất.")
        if sku not in stock:
            warnings.append(f"{sku}: chưa có biến động kho, cần xác minh tồn đầu kỳ.")
            continue
        if not leads[sku] or not sales[sku]:
            warnings.append(f"{sku}: thiếu lịch sử bán hoặc giao hàng, chỉ hiển thị ước tính.")
        items.append(
            dict(
                sku=sku,
                stock=stock[sku],
                sales_14d=sales[sku],
                lead_days=leads[sku],
                safety=product["safety_stock"],
                target=product["target_stock"],
                unit_cost=product["unit_cost_vnd"],
            )
        )
    if not items:
        warnings.append("Chưa có dữ liệu kho đủ để dự báo.")
    return items, warnings
