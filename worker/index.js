import { products } from "../src/data.js";
import { ORDER_NO_PATTERN, PAYMENTS, STATUSES, normalizePhone, orderTotal } from "../src/orders.js";

const PAGE_SIZE = 50;
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const MAX_BODY = 30_000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const { method } = request;
  const path = url.pathname;

  // Only this site's own pages may send changes.
  const origin = request.headers.get("Origin");
  if (method !== "GET" && origin && origin !== url.origin) throw new HttpError(403, "Not allowed.");

  if (path === "/api/orders" && method === "POST") return createOrder(request, env);
  if (path === "/api/admin/login" && method === "POST") return login(request, env);
  if (path === "/api/admin/logout" && method === "POST") return json({ ok: true }, 200, { "Set-Cookie": cookie("", 0) });

  if (path.startsWith("/api/admin/")) {
    if (!(await isAdmin(request, env))) throw new HttpError(401, "Please log in.");
    if (path === "/api/admin/orders" && method === "GET") return listOrders(url, env);
    if (path === "/api/admin/export.csv" && method === "GET") return exportOrders(env);
    const orderNo = path.match(/^\/api\/admin\/orders\/([^/]+)$/)?.[1];
    if (orderNo && method === "GET") return json(await getOrder(orderNo, env));
    if (orderNo && method === "PATCH") return updateOrder(orderNo, request, env);
  }
  throw new HttpError(404, "Not found.");
}

// ---------- Input checks ----------

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "Request is too large.");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Invalid request.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid request.");
  return body;
}

function cleanText(value, label, max) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max) throw new HttpError(400, `${label} is too long or invalid.`);
  return value.trim();
}

function wholeNumber(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new HttpError(400, `${label} is invalid.`);
  return value;
}

function oneOf(value, options, label) {
  if (!options.includes(value)) throw new HttpError(400, `${label} is invalid.`);
  return value;
}

function itemList(value) {
  if (!Array.isArray(value) || !value.length || value.length > 50) throw new HttpError(400, "Please select at least one product.");
  return value.map((item) => (item && typeof item === "object" ? item : {}));
}

async function checkLimit(limiter, request) {
  const { success } = await limiter.limit({ key: request.headers.get("CF-Connecting-IP") || "local" });
  if (!success) throw new HttpError(429, "Too many attempts. Please wait a minute and try again.");
}

// ---------- Customer: save an order ----------

async function createOrder(request, env) {
  await checkLimit(env.ORDER_LIMIT, request);
  const body = await readJson(request);

  if (typeof body.orderNo !== "string" || !ORDER_NO_PATTERN.test(body.orderNo)) throw new HttpError(400, "Order number is invalid.");
  const name = cleanText(body.name, "Name", 100);
  if (!name) throw new HttpError(400, "Name is required.");
  const phone = normalizePhone(body.phone);
  if (!phone) throw new HttpError(400, "Mobile number is invalid.");
  const address = cleanText(body.address, "Address", 500);
  const note = cleanText(body.note, "Message", 1000);

  // Prices always come from the catalogue, never from the browser.
  const items = itemList(body.items).map((item) => {
    const product = products.find((p) => p.id === item.productId);
    if (!product) throw new HttpError(400, "A selected product is no longer available.");
    return {
      productId: product.id,
      name: product.name,
      unit: product.unit,
      price: product.price,
      quantity: wholeNumber(item.quantity, "Quantity", 1, 10_000),
    };
  });

  const now = new Date().toISOString();
  // A repeated order number is a retry of the same order, so it is ignored.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO orders (order_no, created_at, updated_at, name, phone, address, note, items, total)
       VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (order_no) DO NOTHING`
    ).bind(body.orderNo, now, name, phone, address, note, JSON.stringify(items), orderTotal(items)),
    env.DB.prepare(
      `INSERT INTO order_events (order_no, status, at)
       SELECT ?1, 'New', ?2 WHERE NOT EXISTS (SELECT 1 FROM order_events WHERE order_no = ?1)`
    ).bind(body.orderNo, now),
  ]);
  return json({ ok: true }, 201);
}

// ---------- Admin: login ----------

const encoder = new TextEncoder();

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Compares every character so timing reveals nothing.
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function sessionSecret(env) {
  if ((env.ADMIN_PASSWORD || "").length < 12 || (env.SESSION_SECRET || "").length < 32) {
    throw new HttpError(503, "Admin login is not set up yet. See DEPLOYMENT.md.");
  }
  // Including the password means changing it logs everyone out.
  return `${env.SESSION_SECRET}:${env.ADMIN_PASSWORD}`;
}

const cookie = (value, maxAge) => `admin_session=${value}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

async function login(request, env) {
  await checkLimit(env.LOGIN_LIMIT, request);
  const secret = sessionSecret(env);
  const { password } = await readJson(request);
  if (typeof password !== "string" || !sameText(await hmac(secret, password), await hmac(secret, env.ADMIN_PASSWORD))) {
    throw new HttpError(401, "Wrong password.");
  }
  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return json({ ok: true }, 200, { "Set-Cookie": cookie(`${expires}.${await hmac(secret, `session:${expires}`)}`, SESSION_SECONDS) });
}

async function isAdmin(request, env) {
  const token = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)admin_session=(\d+)\.([0-9a-f]{64})(?:;|$)/);
  if (!token || Number(token[1]) < Date.now() / 1000) return false;
  return sameText(token[2], await hmac(sessionSecret(env), `session:${token[1]}`));
}

// ---------- Admin: orders ----------

const toOrder = (row) => ({
  orderNo: row.order_no,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  name: row.name,
  phone: row.phone,
  address: row.address,
  note: row.note,
  items: JSON.parse(row.items),
  deliveryCharge: row.delivery_charge,
  total: row.total,
  status: row.status,
  payment: row.payment,
  courier: row.courier,
  tracking: row.tracking,
  adminNote: row.admin_note,
});

// Dates chosen on the admin page are Indian calendar days.
function indianDay(value) {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00+05:30`) : new Date(NaN);
  if (Number.isNaN(start.getTime())) throw new HttpError(400, "Date is invalid.");
  return start;
}

async function listOrders(url, env) {
  const get = (key) => (url.searchParams.get(key) || "").trim();
  const where = [];
  const values = [];
  const add = (sql, ...bound) => {
    where.push(sql);
    values.push(...bound);
  };

  if (get("status")) add("status = ?", oneOf(get("status"), STATUSES, "Status"));
  if (get("from")) add("created_at >= ?", indianDay(get("from")).toISOString());
  if (get("to")) add("created_at < ?", new Date(indianDay(get("to")).getTime() + 86_400_000).toISOString());
  const search = get("q").toLowerCase().slice(0, 100);
  if (search) {
    // "98765 43210" and "+91-9876543210" should both find the number.
    const digits = /^[\d\s+()-]+$/.test(search) ? search.replace(/\D/g, "").replace(/^0+/, "") : "";
    add(
      "(instr(lower(order_no), ?) > 0 OR instr(lower(name), ?) > 0 OR (? <> '' AND instr(phone, ?) > 0))",
      search, search, digits, digits
    );
  }

  const page = Math.max(1, Math.min(10_000, Number.parseInt(get("page"), 10) || 1));
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, counts] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM orders ${filter} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(...values, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    env.DB.prepare("SELECT status, COUNT(*) AS n FROM orders GROUP BY status"),
  ]);
  return json({
    orders: rows.results.slice(0, PAGE_SIZE).map(toOrder),
    hasMore: rows.results.length > PAGE_SIZE,
    page,
    counts: Object.fromEntries(counts.results.map((row) => [row.status, row.n])),
  });
}

async function getOrder(orderNo, env) {
  const [order, events] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM orders WHERE order_no = ?").bind(orderNo),
    env.DB.prepare("SELECT status, at FROM order_events WHERE order_no = ? ORDER BY id").bind(orderNo),
  ]);
  if (!order.results.length) throw new HttpError(404, "Order not found.");
  return { ...toOrder(order.results[0]), history: events.results };
}

async function updateOrder(orderNo, request, env) {
  const current = await getOrder(orderNo, env);
  const body = await readJson(request);
  // Stops one admin silently overwriting another's changes.
  if (body.updatedAt !== current.updatedAt) throw new HttpError(409, "This order was changed elsewhere. Reload it and try again.");

  const next = { ...current };
  if ("status" in body) next.status = oneOf(body.status, STATUSES, "Status");
  if ("payment" in body) next.payment = oneOf(body.payment, PAYMENTS, "Payment");
  if ("courier" in body) next.courier = cleanText(body.courier, "Courier", 100);
  if ("tracking" in body) next.tracking = cleanText(body.tracking, "Tracking number", 100);
  if ("adminNote" in body) next.adminNote = cleanText(body.adminNote, "Private note", 2000);
  if ("deliveryCharge" in body) next.deliveryCharge = wholeNumber(body.deliveryCharge, "Delivery charge", 0, 1_000_000);
  if ("items" in body) {
    next.items = itemList(body.items).map((item) => ({
      productId: cleanText(item.productId, "Product", 100),
      name: cleanText(item.name, "Product name", 200),
      unit: cleanText(item.unit, "Unit", 50),
      price: wholeNumber(item.price, "Price", 0, 1_000_000),
      quantity: wholeNumber(item.quantity, "Quantity", 1, 10_000),
    }));
  }

  // Always later than the previous value, so the check above cannot miss a change.
  const now = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString();
  const [result] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE orders SET updated_at = ?, status = ?, payment = ?, courier = ?, tracking = ?, admin_note = ?,
       delivery_charge = ?, items = ?, total = ? WHERE order_no = ? AND updated_at = ?`
    ).bind(
      now, next.status, next.payment, next.courier, next.tracking, next.adminNote, next.deliveryCharge,
      JSON.stringify(next.items), orderTotal(next.items, next.deliveryCharge), orderNo, current.updatedAt
    ),
    // Runs only if the update above succeeded and the status really changed.
    env.DB.prepare(
      `INSERT INTO order_events (order_no, status, at)
       SELECT order_no, status, updated_at FROM orders WHERE order_no = ? AND updated_at = ? AND status <> ?`
    ).bind(orderNo, now, current.status),
  ]);
  if (!result.meta.changes) throw new HttpError(409, "This order was changed elsewhere. Reload it and try again.");
  return json(await getOrder(orderNo, env));
}

// ---------- Admin: backup ----------

function csvCell(value) {
  let text = String(value ?? "");
  // Stops spreadsheets from running customer text as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

async function exportOrders(env) {
  const { results } = await env.DB.prepare("SELECT * FROM orders ORDER BY id").all();
  const header = ["Order", "Date (IST)", "Status", "Payment", "Name", "Mobile", "Address", "Items", "Delivery charge", "Total", "Courier", "Tracking", "Message", "Private note"];
  const rows = results.map(toOrder).map((o) => [
    o.orderNo,
    new Date(Date.parse(o.createdAt) + 5.5 * 3_600_000).toISOString().slice(0, 16).replace("T", " "),
    o.status, o.payment, o.name, o.phone, o.address,
    o.items.map((i) => `${i.name} (${i.unit}) x ${i.quantity} @ ${i.price}`).join("; "),
    o.deliveryCharge, o.total, o.courier, o.tracking, o.note, o.adminNote,
  ]);
  // The leading mark makes Excel read Hindi text correctly.
  return new Response("\uFEFF" + [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
