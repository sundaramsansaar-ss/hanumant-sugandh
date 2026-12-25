-- AUTOINCREMENT matters: an ID must never be reused, or an old login could open a new customer's account.
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  google_id TEXT UNIQUE,      -- set once the customer has used Google login
  login_email TEXT UNIQUE,    -- lower case; set once the customer has confirmed it and chosen a password
  password_hash TEXT,
  session_version INTEGER NOT NULL DEFAULT 1, -- raised by a password change, which ends older logins
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX customers_email ON customers (email);

-- Codes sent by email for signing up or choosing a new password. Rows are removed after a day.
CREATE TABLE email_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL, -- seconds
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX email_codes_email ON email_codes (email, sent_at);

-- Empty for guest orders.
ALTER TABLE orders ADD COLUMN customer_id INTEGER REFERENCES customers (id);

CREATE INDEX orders_customer ON orders (customer_id, created_at);
