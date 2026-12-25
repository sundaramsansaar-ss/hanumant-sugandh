CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL, -- JSON: [{productId, name, unit, price, quantity}], prices as on the order day
  delivery_charge INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'New',
  payment TEXT NOT NULL DEFAULT 'Unpaid',
  courier TEXT NOT NULL DEFAULT '',
  tracking TEXT NOT NULL DEFAULT '',
  admin_note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX orders_created ON orders (created_at);
CREATE INDEX orders_status ON orders (status, created_at);

CREATE TABLE order_events (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL REFERENCES orders (order_no),
  status TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE INDEX order_events_order ON order_events (order_no);
