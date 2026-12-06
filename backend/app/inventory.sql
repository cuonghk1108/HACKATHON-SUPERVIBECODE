CREATE TABLE IF NOT EXISTS products (
    sku TEXT PRIMARY KEY, barcode TEXT UNIQUE, name TEXT NOT NULL,
    unit_cost_vnd INTEGER NOT NULL CHECK(unit_cost_vnd > 0),
    safety_stock INTEGER NOT NULL CHECK(safety_stock >= 0),
    target_stock INTEGER NOT NULL CHECK(target_stock >= 0)
) STRICT;
CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY, sku TEXT NOT NULL REFERENCES products(sku),
    direction TEXT NOT NULL CHECK(direction IN ('IN','OUT')),
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    source_type TEXT NOT NULL, source_id TEXT NOT NULL,
    moved_on TEXT NOT NULL CHECK(date(moved_on) IS moved_on),
    UNIQUE(source_type,source_id,sku)
) STRICT;
CREATE TABLE IF NOT EXISTS sales_history (
    id INTEGER PRIMARY KEY, sku TEXT NOT NULL REFERENCES products(sku),
    sale_on TEXT NOT NULL CHECK(date(sale_on) IS sale_on),
    quantity INTEGER NOT NULL CHECK(quantity >= 0)
) STRICT;
CREATE TABLE IF NOT EXISTS purchase_history (
    id INTEGER PRIMARY KEY, sku TEXT NOT NULL REFERENCES products(sku),
    po_code TEXT NOT NULL, ordered_on TEXT NOT NULL CHECK(date(ordered_on) IS ordered_on),
    received_on TEXT NOT NULL CHECK(date(received_on) IS received_on AND received_on >= ordered_on),
    UNIQUE(sku,po_code)
) STRICT;
