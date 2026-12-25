import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { products } from "../src/data.js";
import { ORDER_NO_PATTERN, newOrderNumber, normalizePhone } from "../src/orders.js";
import { buildWhatsAppMessage } from "../src/utils.js";
import worker from "../worker/index.js";

const SITE = "https://shop.test";
let platform, env, cookie;

before(async () => {
  platform = await getPlatformProxy({ persist: false });
  const allow = { limit: async () => ({ success: true }) };
  env = { DB: platform.env.DB, ORDER_LIMIT: allow, LOGIN_LIMIT: allow, ADMIN_PASSWORD: "test-password-123", SESSION_SECRET: "s".repeat(32) };
  const sql = readFileSync(new URL("../migrations/0001_orders.sql", import.meta.url), "utf8").replace(/--.*$/gm, "");
  await env.DB.batch(sql.split(";").filter((s) => s.trim()).map((s) => env.DB.prepare(s)));
  const response = await call("POST", "/api/admin/login", { password: env.ADMIN_PASSWORD });
  assert.equal(response.status, 200);
  cookie = response.headers.get("Set-Cookie").split(";")[0];
});
beforeEach(() => env.DB.batch([env.DB.prepare("DELETE FROM order_events"), env.DB.prepare("DELETE FROM orders")]));
after(() => platform.dispose());

const call = (method, path, body, { headers = {}, with: extra } = {}) =>
  worker.fetch(new Request(SITE + path, { method, headers, body: body && JSON.stringify(body) }), { ...env, ...extra });
const admin = (method, path, body) => call(method, `/api/admin/${path}`, body, { headers: { Cookie: cookie } });
const order = (patch) => ({
  orderNo: newOrderNumber(), name: "Asha", phone: "98765 43210", address: "Pune", note: "",
  items: [{ productId: products[0].id, quantity: 2 }], ...patch,
});
const list = async (query = "") => (await admin("GET", `orders?${query}`)).json();

test("saves an order using catalogue prices, once per order number", async () => {
  const input = order({ items: [{ productId: products[0].id, quantity: 2, price: 1 }] });
  assert.equal((await call("POST", "/api/orders", input)).status, 201);
  assert.equal((await call("POST", "/api/orders", { ...input, name: "Changed" })).status, 201);
  const { orders, counts } = await list();
  assert.equal(orders.length, 1);
  assert.equal(orders[0].total, products[0].price * 2);
  assert.equal(orders[0].name, "Asha");
  assert.equal(orders[0].phone, "919876543210");
  assert.deepEqual(counts, { New: 1 });
  assert.equal((await (await admin("GET", `orders/${input.orderNo}`)).json()).history.length, 1);
});

test("rejects bad orders", async () => {
  const item = order().items[0];
  for (const patch of [
    { orderNo: "HS-1" }, { name: " " }, { phone: "12345" }, { items: [] }, { items: [null] }, { note: "x".repeat(1001) },
    { items: [{ productId: "gone", quantity: 1 }] }, { items: [{ ...item, quantity: 0 }] }, { items: [{ ...item, quantity: 1.5 }] },
  ]) assert.equal((await call("POST", "/api/orders", order(patch))).status, 400, JSON.stringify(patch).slice(0, 80));
  assert.equal((await call("POST", "/api/orders", order({ note: "x".repeat(40_000) }))).status, 413);
  assert.equal((await list()).orders.length, 0);
});

test("blocks other websites and too many requests", async () => {
  assert.equal((await call("POST", "/api/orders", order(), { headers: { Origin: "https://evil.test" } })).status, 403);
  const blocked = { limit: async () => ({ success: false }) };
  assert.equal((await call("POST", "/api/orders", order(), { with: { ORDER_LIMIT: blocked } })).status, 429);
  assert.equal((await call("POST", "/api/admin/login", { password: env.ADMIN_PASSWORD }, { with: { LOGIN_LIMIT: blocked } })).status, 429);
});

test("admin pages need a valid login", async () => {
  const [exp, sig] = cookie.split("=")[1].split(".");
  const forged = [undefined, "admin_session=", `admin_session=${Number(exp) + 1}.${sig}`, `admin_session=1.${sig}`];
  for (const Cookie of forged) for (const path of ["orders", "orders/HS-1", "export.csv"]) {
    assert.equal((await call("GET", `/api/admin/${path}`, undefined, { headers: Cookie ? { Cookie } : {} })).status, 401);
  }
  assert.equal((await call("PATCH", "/api/admin/orders/HS-1", {})).status, 401);
  assert.equal((await call("POST", "/api/admin/login", { password: "wrong" })).status, 401);
  // Changing the password ends existing sessions; missing setup never lets anyone in.
  assert.equal((await call("GET", "/api/admin/orders", undefined, { headers: { Cookie: cookie }, with: { ADMIN_PASSWORD: "another-password" } })).status, 401);
  assert.equal((await call("POST", "/api/admin/login", { password: "" }, { with: { ADMIN_PASSWORD: "" } })).status, 503);
});

test("admin updates an order, with history and conflict protection", async () => {
  const input = order();
  await call("POST", "/api/orders", input);
  const path = `orders/${input.orderNo}`;
  const first = await (await admin("GET", path)).json();
  const items = [{ ...first.items[0], price: 50, quantity: 3 }];
  const saved = await (await admin("PATCH", path, { updatedAt: first.updatedAt, status: "Confirmed", payment: "Paid", deliveryCharge: 40, items })).json();
  assert.equal(saved.total, 190);
  assert.deepEqual(saved.history.map((h) => h.status), ["New", "Confirmed"]);
  assert.equal((await admin("PATCH", path, { updatedAt: first.updatedAt, status: "Cancelled" })).status, 409);
  const noted = await (await admin("PATCH", path, { updatedAt: saved.updatedAt, adminNote: "Call first" })).json();
  assert.equal(noted.history.length, 2);
  assert.equal((await admin("PATCH", path, { updatedAt: noted.updatedAt, status: "Lost" })).status, 400);
  assert.equal((await admin("PATCH", path, { updatedAt: noted.updatedAt, deliveryCharge: -1 })).status, 400);
  const rejected = await (await admin("PATCH", path, { updatedAt: noted.updatedAt, status: "Rejected" })).json();
  assert.deepEqual(rejected.history.map((h) => h.status), ["New", "Confirmed", "Rejected"]);
  assert.equal((await list("status=Rejected")).orders.length, 1);
  assert.equal((await admin("DELETE", path)).status, 404);
  assert.equal((await admin("GET", "orders/HS-000000-AAAAA")).status, 404);
});

test("searches, filters by Indian day and pages", async () => {
  const input = order({ name: "Ravi 100%" });
  await call("POST", "/api/orders", input);
  // 20:00 UTC on 1 March is already 2 March in India.
  await env.DB.prepare("UPDATE orders SET created_at = '2026-03-01T20:00:00.000Z'").run();
  const found = async (query) => (await list(new URLSearchParams(query))).orders.length;
  assert.equal(await found({ q: "ravi" }), 1);
  assert.equal(await found({ q: "100%" }), 1);
  assert.equal(await found({ q: "%" }), 1);
  assert.equal(await found({ q: "_" }), 0);
  assert.equal(await found({ q: "+91 98765-43210" }), 1);
  assert.equal(await found({ q: input.orderNo.toLowerCase() }), 1);
  assert.equal(await found({ from: "2026-03-02", to: "2026-03-02" }), 1);
  assert.equal(await found({ to: "2026-03-01" }), 0);
  assert.equal(await found({ status: "Shipped" }), 0);
  assert.equal((await admin("GET", "orders?from=2026-99-99")).status, 400);
  for (let i = 0; i < 50; i++) await call("POST", "/api/orders", order());
  assert.deepEqual([(await list()).orders.length, (await list()).hasMore], [50, true]);
  assert.deepEqual([(await list("page=2")).orders.length, (await list("page=2")).hasMore], [1, false]);
});

test("export is safe to open in a spreadsheet", async () => {
  await call("POST", "/api/orders", order({ name: '=HYPERLINK("x")', address: "पुणे" }));
  const csv = await (await admin("GET", "export.csv")).text();
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes("पुणे"));
});

test("order numbers, phone numbers and the WhatsApp message", () => {
  const orderNo = newOrderNumber(new Date("2026-12-25T20:00:00Z"));
  assert.match(orderNo, ORDER_NO_PATTERN);
  assert.ok(orderNo.startsWith("HS-261226-"));
  for (const phone of ["9876543210", "09876543210", "+91 98765 43210", "919876543210"]) assert.equal(normalizePhone(phone), "919876543210");
  assert.equal(normalizePhone("+1 415 555 0100"), "14155550100");
  for (const phone of ["", null, "12345", "1234567890"]) assert.equal(normalizePhone(phone), null);
  const message = buildWhatsAppMessage({ cart: [{ productId: products[0].id, quantity: 2 }], products, orderNo, name: "Asha", phone: "9876543210", address: "Pune", note: "" });
  assert.ok(message.includes(`Order number: ${orderNo}`) && message.includes("Address: Pune"));
});
