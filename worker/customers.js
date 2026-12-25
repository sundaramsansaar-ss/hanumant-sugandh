import { normalizePhone } from "../src/orders.js";
import { emailReady, emailRoute } from "./email-login.js";
import { currentCustomer, customerSecret, sessionCookie, startSession, toCustomer } from "./session.js";
import { HttpError, checkLimit, cleanText, json, readJson } from "./shared.js";

const GOOGLE_KEYS = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

// ---------- Google login ----------

const decodeBase64 = (text) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const decodeJson = (text) => JSON.parse(new TextDecoder().decode(decodeBase64(text)));

// Returns the Google profile only if Google signed it, for this shop, and it has not expired.
async function verifyGoogle(credential, clientId) {
  const rejected = new HttpError(401, "Google login did not work. Please try again.");
  if (typeof credential !== "string") throw rejected;
  const [head, body, signature, extra] = credential.split(".");
  if (!head || !body || !signature || extra !== undefined) throw rejected;

  let header, profile, signatureBytes;
  try {
    header = decodeJson(head);
    profile = decodeJson(body);
    signatureBytes = decodeBase64(signature);
  } catch {
    throw rejected;
  }
  if (header?.alg !== "RS256") throw rejected;

  const response = await fetch(GOOGLE_KEYS, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!response.ok) throw new HttpError(503, "Google login is not available right now. Please try again.");
  const jwk = (await response.json()).keys.find((key) => key.kid === header.kid);
  if (!jwk) throw rejected;

  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e }, algorithm, false, ["verify"]);
  const signed = new TextEncoder().encode(`${head}.${body}`);
  if (!(await crypto.subtle.verify(algorithm, key, signatureBytes, signed))) throw rejected;

  const now = Date.now() / 1000;
  if (profile.aud !== clientId || !GOOGLE_ISSUERS.includes(profile.iss) || !(profile.exp > now) || !profile.sub) throw rejected;
  // Accounts can later be joined by email, so an unconfirmed one must never get in.
  if (profile.email_verified !== true || !profile.email) throw new HttpError(401, "Please confirm your email address with Google first.");
  return profile;
}

async function login(request, env) {
  await checkLimit(env.CUSTOMER_LIMIT, request);
  if (!env.GOOGLE_CLIENT_ID || !customerSecret(env)) throw new HttpError(503, "Login is not set up yet.");
  const { credential } = await readJson(request);
  const profile = await verifyGoogle(credential, env.GOOGLE_CLIENT_ID);

  const now = new Date().toISOString();
  const email = String(profile.email || "").trim().toLowerCase().slice(0, 200);
  const name = String(profile.name || email.split("@")[0] || "Customer").slice(0, 100);
  const googleId = String(profile.sub);

  // Google vouches for the owner only for Gmail and company (Workspace) addresses.
  // Then a password account with the same confirmed email is the same person.
  const trusted = email.endsWith("@gmail.com") || Boolean(profile.hd);
  if (trusted) {
    await env.DB.prepare(
      `UPDATE customers SET google_id = ?1 WHERE login_email = ?2 AND google_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM customers WHERE google_id = ?1)`
    ).bind(googleId, email).run();
  }
  const customer = await env.DB.prepare(
    `INSERT INTO customers (google_id, email, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
     ON CONFLICT (google_id) DO UPDATE SET email = coalesce(login_email, excluded.email) RETURNING *`
  ).bind(googleId, email, name, now).first();
  return startSession(customer, env);
}

// ---------- My account ----------

async function updateCustomer(customer, request, env) {
  const body = await readJson(request);
  const name = cleanText(body.name, "Name", 100);
  if (!name) throw new HttpError(400, "Please enter your name.");
  const phone = body.phone ? normalizePhone(body.phone) : "";
  if (phone === null) throw new HttpError(400, "Please enter a valid 10-digit mobile number.");
  const address = cleanText(body.address, "Address", 500);
  const saved = await env.DB.prepare("UPDATE customers SET name = ?, phone = ?, address = ?, updated_at = ? WHERE id = ? RETURNING *")
    .bind(name, phone, address, new Date().toISOString(), customer.id).first();
  return json({ customer: toCustomer(saved) });
}

// Only what the customer should see: private admin notes are left out.
async function customerOrders(customer, env) {
  const { results } = await env.DB.prepare(
    `SELECT order_no, created_at, items, delivery_charge, total, status, payment, courier, tracking
     FROM orders WHERE customer_id = ? ORDER BY created_at DESC, id DESC LIMIT 100`
  ).bind(customer.id).all();
  return json({
    orders: results.map((row) => ({
      orderNo: row.order_no,
      createdAt: row.created_at,
      items: JSON.parse(row.items).map(({ name, unit, price, quantity }) => ({ name, unit, price, quantity })),
      deliveryCharge: row.delivery_charge,
      total: row.total,
      status: row.status,
      payment: row.payment,
      courier: row.courier,
      tracking: row.tracking,
    })),
  });
}

// Handles /api/login, /api/logout, /api/email/... and /api/me. Returns null for any other address.
export async function customerRoute(path, request, env) {
  const { method } = request;
  if (path === "/api/login" && method === "POST") return login(request, env);
  if (path === "/api/logout" && method === "POST") return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  if (path.startsWith("/api/email/")) return emailRoute(path, request, env);
  if (path !== "/api/me" && path !== "/api/me/orders") return null;

  const customer = await currentCustomer(request, env);
  if (path === "/api/me" && method === "GET") {
    return json({ customer: toCustomer(customer), googleClientId: customerSecret(env) ? env.GOOGLE_CLIENT_ID || "" : "", emailLogin: emailReady(env) });
  }
  if (!customer) throw new HttpError(401, "Please log in.");
  if (path === "/api/me" && method === "PATCH") return updateCustomer(customer, request, env);
  if (path === "/api/me/orders" && method === "GET") return customerOrders(customer, env);
  return null;
}
