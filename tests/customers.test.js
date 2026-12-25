import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { SITE, order, startShop } from "./helpers.js";

const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const realFetch = globalThis.fetch;
let shop, google, stranger;

before(async () => {
  shop = await startShop();
  google = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  stranger = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  const publicKey = { ...(await crypto.subtle.exportKey("jwk", google.publicKey)), kid: "k1" };
  globalThis.fetch = (url, options) =>
    url === "https://www.googleapis.com/oauth2/v3/certs" ? Promise.resolve(Response.json({ keys: [publicKey] })) : realFetch(url, options);
});
beforeEach(() => shop.clear());
after(() => { globalThis.fetch = realFetch; return shop.stop(); });

const encode = (data) => Buffer.from(typeof data === "string" ? data : JSON.stringify(data)).toString("base64url");
async function token(claims = {}, { key = google.privateKey, header = {} } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const text = `${encode({ alg: "RS256", kid: "k1", ...header })}.${encode({
    iss: "https://accounts.google.com", aud: "test-client", sub: "asha", email: "asha@example.com", email_verified: true, name: "आशा", exp: now + 600, ...claims,
  })}`;
  return `${text}.${Buffer.from(await crypto.subtle.sign(algorithm, key, Buffer.from(text))).toString("base64url")}`;
}
const login = async (claims, options, extra) => shop.call("POST", "/api/login", { credential: await token(claims, options) }, extra);
const cookieFor = async (claims) => (await login(claims)).headers.get("Set-Cookie").split(";")[0];
const as = (Cookie, method, path, body) => shop.call(method, path, body, { headers: { Cookie } });
const me = async (cookie) => (await (await as(cookie, "GET", "/api/me")).json()).customer;

test("first login creates the account and later logins reuse it", async () => {
  const response = await login();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Set-Cookie"), /HttpOnly; Secure; SameSite=Strict/);
  const cookie = await cookieFor();
  assert.equal((await as(cookie, "PATCH", "/api/me", { name: "Asha K", phone: "98765 43210", address: "Pune" })).status, 200);
  const again = await cookieFor({ name: "Other", email: "new@example.com" });
  assert.deepEqual(await me(again), { name: "Asha K", email: "new@example.com", phone: "919876543210", address: "Pune" });
  assert.equal((await shop.env.DB.prepare("SELECT COUNT(*) AS n FROM customers").first()).n, 1);
});

test("rejects forged, expired and foreign Google logins", async () => {
  const past = Math.floor(Date.now() / 1000) - 10;
  for (const [claims, options] of [
    [{}, { key: stranger.privateKey }], [{}, { header: { kid: "other" } }], [{}, { header: { alg: "none" } }], [{}, { header: { alg: "HS256" } }],
    [{ aud: "another-site" }], [{ iss: "https://evil.test" }], [{ exp: past }], [{ exp: undefined }], [{ sub: "" }], [{ email_verified: false }], [{ email_verified: undefined }],
  ]) assert.equal((await login(claims, options)).status, 401, JSON.stringify([claims, options?.header]));
  const [head, , signature] = (await token()).split(".");
  const changed = `${head}.${encode({ iss: "https://accounts.google.com", aud: "test-client", sub: "ravi", exp: past + 900 })}.${signature}`;
  for (const credential of [undefined, 5, "", "a.b", "a.b.c", "a.b.c.d", `${encode("null")}.e30.AA`, changed]) {
    assert.equal((await shop.call("POST", "/api/login", { credential })).status, 401, String(credential));
  }
  assert.equal((await shop.env.DB.prepare("SELECT COUNT(*) AS n FROM customers").first()).n, 0);
});

test("login is limited, blocked from other websites and hidden until set up", async () => {
  assert.equal((await login({}, {}, { headers: { Origin: "https://evil.test" } })).status, 403);
  assert.equal((await login({}, {}, { headers: { Origin: SITE } })).status, 200);
  assert.equal((await login({}, {}, { with: { CUSTOMER_LIMIT: { limit: async () => ({ success: false }) } } })).status, 429);
  assert.equal((await login({}, {}, { with: { GOOGLE_CLIENT_ID: "" } })).status, 503);
  assert.equal((await login({}, {}, { with: { SESSION_SECRET: "" } })).status, 503);
  assert.deepEqual(await (await shop.call("GET", "/api/me", undefined, { with: { GOOGLE_CLIENT_ID: "" } })).json(), { customer: null, googleClientId: "", emailLogin: true });
  assert.equal((await (await shop.call("GET", "/api/me")).json()).googleClientId, "test-client");
});

test("customers see only their own orders, without private notes", async () => {
  const [asha, ravi] = [await cookieFor(), await cookieFor({ sub: "ravi", email: "ravi@example.com" })];
  const mine = order();
  assert.equal((await as(asha, "POST", "/api/orders", mine)).status, 201);
  await as(ravi, "POST", "/api/orders", mine); // Same order number: must not take over the order.
  await shop.call("POST", "/api/orders", order()); // Guest using the same mobile number.
  await shop.env.DB.prepare("UPDATE orders SET admin_note = 'secret note', status = 'Shipped', tracking = 'T1' WHERE order_no = ?").bind(mine.orderNo).run();
  const text = await (await as(asha, "GET", "/api/me/orders")).text();
  const { orders } = JSON.parse(text);
  assert.deepEqual(orders.map((o) => [o.orderNo, o.status, o.tracking]), [[mine.orderNo, "Shipped", "T1"]]);
  assert.ok(!text.includes("secret note"));
  assert.deepEqual((await (await as(ravi, "GET", "/api/me/orders")).json()).orders, []);
});

test("first order fills empty details but never replaces saved ones", async () => {
  const cookie = await cookieFor();
  await as(cookie, "POST", "/api/orders", order());
  assert.deepEqual([(await me(cookie)).phone, (await me(cookie)).address], ["919876543210", "Pune"]);
  await as(cookie, "POST", "/api/orders", order({ phone: "9123456789", address: "Delhi" }));
  assert.deepEqual([(await me(cookie)).phone, (await me(cookie)).address], ["919876543210", "Pune"]);
});

test("account pages need a valid login", async () => {
  const cookie = await cookieFor();
  const [id, version, exp, sig] = cookie.split("=")[1].split(".");
  for (const bad of ["", `customer_session=${Number(id) + 1}.${version}.${exp}.${sig}`, `customer_session=${id}.2.${exp}.${sig}`, `customer_session=${id}.${version}.${Number(exp) + 1}.${sig}`, `customer_session=${id}.${version}.1.${sig}`]) {
    assert.equal(await me(bad), null);
    assert.equal((await as(bad, "GET", "/api/me/orders")).status, 401);
    assert.equal((await as(bad, "PATCH", "/api/me", { name: "X" })).status, 401);
  }
  // A customer login never opens the admin page.
  assert.equal((await as(cookie, "GET", "/api/admin/orders")).status, 401);
  assert.equal((await as(`admin_session=${exp}.${sig}`, "GET", "/api/admin/orders")).status, 401);
  for (const body of [{ name: " " }, { name: "A", phone: "123" }, { name: "A", address: "x".repeat(501) }]) assert.equal((await as(cookie, "PATCH", "/api/me", body)).status, 400);
  // A deleted account's old login must not open the next customer's account.
  await shop.env.DB.prepare("DELETE FROM customers").run();
  await cookieFor({ sub: "ravi" });
  assert.equal(await me(cookie), null);
  assert.match((await shop.call("POST", "/api/logout")).headers.get("Set-Cookie"), /customer_session=;.*Max-Age=0/);
});

test("Google joins a password account only when Google vouches for the email", async () => {
  const add = (email) => shop.env.DB.prepare("INSERT INTO customers (login_email, password_hash, email, name, created_at, updated_at) VALUES (?1, 'x', ?1, 'Saved', 'x', 'x')").bind(email).run();
  await add("asha@gmail.com");
  await add("asha@example.com");
  assert.equal((await me(await cookieFor({ sub: "g1", email: "Asha@gmail.com" }))).name, "Saved");
  assert.equal((await me(await cookieFor({ sub: "g2", email: "asha@example.com" }))).name, "आशा");
  assert.equal((await me(await cookieFor({ sub: "g3", email: "asha@gmail.com" }))).name, "आशा");
});
