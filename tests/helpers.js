import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { products } from "../src/data.js";
import { newOrderNumber } from "../src/orders.js";
import worker from "../worker/index.js";

export const SITE = "https://shop.test";

// A temporary in-memory database with every migration applied. Real data is never touched.
export async function startShop() {
  const platform = await getPlatformProxy({ persist: false });
  const allow = { limit: async () => ({ success: true }) };
  const env = {
    DB: platform.env.DB, ORDER_LIMIT: allow, LOGIN_LIMIT: allow, CUSTOMER_LIMIT: allow,
    ADMIN_PASSWORD: "test-password-123", SESSION_SECRET: "s".repeat(32), GOOGLE_CLIENT_ID: "test-client", RESEND_API_KEY: "test-key", EMAIL_FROM: "Shop <login@shop.test>",
  };
  const folder = new URL("../migrations/", import.meta.url);
  const sql = readdirSync(folder).sort().map((file) => readFileSync(new URL(file, folder), "utf8")).join("\n").replace(/--.*$/gm, "");
  await env.DB.batch(sql.split(";").filter((s) => s.trim()).map((s) => env.DB.prepare(s)));
  const call = (method, path, body, { headers = {}, with: extra } = {}) =>
    worker.fetch(new Request(SITE + path, { method, headers, body: body && JSON.stringify(body) }), { ...env, ...extra });
  const clear = () => env.DB.batch(["order_events", "orders", "customers", "email_codes"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  return { env, call, clear, stop: () => platform.dispose() };
}

export const order = (patch) => ({
  orderNo: newOrderNumber(), name: "Asha", phone: "98765 43210", address: "Pune", note: "",
  items: [{ productId: products[0].id, quantity: 2 }], ...patch,
});
