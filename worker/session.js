import { hmac, json, sameText } from "./shared.js";

const SESSION_SECONDS = 30 * 24 * 60 * 60;

// Also protects saved passwords and email codes: changing SESSION_SECRET means
// every customer must log in again, and choose a new password.
export const customerSecret = (env) => ((env.SESSION_SECRET || "").length >= 32 ? `${env.SESSION_SECRET}:customer` : null);
export const sessionCookie = (value, maxAge) => `customer_session=${value}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
export const toCustomer = (row) => row && { name: row.name, email: row.email, phone: row.phone, address: row.address };

export async function startSession(customer, env) {
  const session = `${customer.id}.${customer.session_version}.${Math.floor(Date.now() / 1000) + SESSION_SECONDS}`;
  return json({ customer: toCustomer(customer) }, 200, {
    "Set-Cookie": sessionCookie(`${session}.${await hmac(customerSecret(env), `session:${session}`)}`, SESSION_SECONDS),
  });
}

// The logged-in customer's database row, or null for guests.
export async function currentCustomer(request, env) {
  const secret = customerSecret(env);
  const token = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)customer_session=((\d+)\.(\d+)\.(\d+))\.([0-9a-f]{64})(?:;|$)/);
  if (!secret || !token || Number(token[4]) < Date.now() / 1000) return null;
  if (!sameText(token[5], await hmac(secret, `session:${token[1]}`))) return null;
  return env.DB.prepare("SELECT * FROM customers WHERE id = ? AND session_version = ?").bind(Number(token[2]), Number(token[3])).first();
}
