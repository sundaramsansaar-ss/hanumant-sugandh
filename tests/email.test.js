import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { passwordKey, passwordProblem } from "../src/password.js";
import { startShop } from "./helpers.js";

const realFetch = globalThis.fetch;
const EMAIL = "asha@gmail.com";
let shop, sent, emailWorks, keyA, keyB;

before(async () => {
  shop = await startShop();
  [keyA, keyB] = await Promise.all([passwordKey(EMAIL, "first-pass"), passwordKey(EMAIL, "second-pass")]);
  globalThis.fetch = (url, options) => {
    if (url !== "https://api.resend.com/emails") return realFetch(url, options);
    sent.push(JSON.parse(options.body));
    return Promise.resolve(Response.json({}, { status: emailWorks ? 200 : 500 }));
  };
});
beforeEach(() => { sent = []; emailWorks = true; return shop.clear(); });
after(() => { globalThis.fetch = realFetch; return shop.stop(); });

const post = (path, body, extra) => shop.call("POST", `/api/email/${path}`, body, extra);
const cookieOf = (response) => response.headers.get("Set-Cookie").split(";")[0];
const me = async (Cookie) => (await (await shop.call("GET", "/api/me", undefined, { headers: { Cookie } })).json()).customer;
const older = (seconds) => shop.env.DB.prepare("UPDATE email_codes SET sent_at = sent_at - ?").bind(seconds).run();
async function getCode(email = EMAIL) {
  assert.equal((await post("code", { email })).status, 200);
  return sent.at(-1).subject.slice(0, 6);
}
const wrongCode = (code) => (code === "000000" ? "111111" : "000000");

test("sign up with an emailed code, then log in", async () => {
  const code = await getCode("  Asha@Gmail.com ");
  assert.match(code, /^\d{6}$/);
  assert.deepEqual(sent[0].to, [EMAIL]);
  const response = await post("password", { email: EMAIL, code, key: keyA, name: "Asha" });
  assert.equal(response.status, 200);
  assert.deepEqual(await me(cookieOf(response)), { name: "Asha", email: EMAIL, phone: "", address: "" });
  assert.equal((await post("login", { email: "ASHA@gmail.com", key: keyA })).status, 200);
  assert.equal((await post("login", { email: EMAIL, key: keyB })).status, 401);
  const { password_hash } = await shop.env.DB.prepare("SELECT password_hash FROM customers").first();
  assert.ok(!password_hash.includes(keyA));
});

test("a code works once, expires, and allows only five guesses", async () => {
  let code = await getCode();
  assert.equal((await post("password", { email: "ravi@gmail.com", code, key: keyA })).status, 400);
  assert.equal((await post("password", { email: EMAIL, code, key: keyA })).status, 200);
  assert.equal((await post("password", { email: EMAIL, code, key: keyB })).status, 400);

  await older(120);
  code = await getCode();
  await older(601);
  assert.equal((await post("password", { email: EMAIL, code, key: keyB })).status, 400);

  code = await getCode();
  for (let i = 0; i < 5; i++) assert.equal((await post("password", { email: EMAIL, code: wrongCode(code), key: keyB })).status, 400);
  assert.equal((await post("password", { email: EMAIL, code, key: keyB })).status, 400);
  assert.equal((await post("login", { email: EMAIL, key: keyA })).status, 200);
});

test("a new password ends older logins and keeps the account", async () => {
  const first = await post("password", { email: EMAIL, code: await getCode(), key: keyA, name: "Asha" });
  await older(120);
  const second = await post("password", { email: EMAIL, code: await getCode(), key: keyB });
  assert.equal(await me(cookieOf(first)), null);
  assert.equal((await me(cookieOf(second))).name, "Asha");
  assert.equal((await post("login", { email: EMAIL, key: keyA })).status, 401);
  assert.equal((await shop.env.DB.prepare("SELECT COUNT(*) AS n FROM customers").first()).n, 1);
});

test("limits how many emails can be sent", async () => {
  await getCode();
  assert.equal((await post("code", { email: EMAIL })).status, 429);
  const both = await Promise.all([post("code", { email: "a@b.in" }), post("code", { email: "a@b.in" })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 429]);
  for (let i = 0; i < 4; i++) { await older(61); await getCode(); }
  await older(61);
  assert.equal((await post("code", { email: EMAIL })).status, 429);
  const { n } = await shop.env.DB.prepare("SELECT COUNT(*) AS n FROM email_codes").first();
  await shop.env.DB.batch(Array.from({ length: 90 - n }, (_, i) => shop.env.DB.prepare("INSERT INTO email_codes (email, code_hash, sent_at) VALUES (?, 'x', unixepoch())").bind(`x${i}@y.in`)));
  assert.equal((await post("code", { email: "new@person.in" })).status, 429);
});

test("rejects bad input, guessing and missing setup", async () => {
  for (const email of [undefined, "", "asha", "a@b", "a b@c.in", "a@b.in,c@d.in", "A <a@b.in>"]) assert.equal((await post("code", { email })).status, 400, String(email));
  assert.equal(sent.length, 0);
  for (const key of [undefined, "", "first-pass"]) assert.equal((await post("login", { email: EMAIL, key })).status, 400);
  assert.equal((await post("login", { email: "nobody@gmail.com", key: keyA })).status, 401);
  const perEmail = { limit: async ({ key }) => ({ success: key !== `email:${EMAIL}` }) };
  assert.equal((await post("login", { email: EMAIL, key: keyA }, { with: { LOGIN_LIMIT: perEmail } })).status, 429);
  assert.equal((await post("code", { email: EMAIL }, { with: { RESEND_API_KEY: "" } })).status, 503);
  emailWorks = false;
  assert.equal((await post("code", { email: EMAIL })).status, 503);
});

test("joins a Google account that has the same email", async () => {
  await shop.env.DB.prepare("INSERT INTO customers (google_id, email, name, created_at, updated_at) VALUES ('g1', ?, 'Asha G', 'x', 'x')").bind(EMAIL).run();
  assert.equal((await post("login", { email: EMAIL, key: keyA })).status, 401);
  const response = await post("password", { email: EMAIL, code: await getCode(), key: keyA, name: "Other" });
  assert.equal((await me(cookieOf(response))).name, "Asha G");
  assert.equal((await shop.env.DB.prepare("SELECT COUNT(*) AS n FROM customers").first()).n, 1);
});

test("weak passwords are refused", () => {
  for (const password of ["short", "12345678", "aaaaaaaa", "Password123!", EMAIL]) assert.ok(passwordProblem(password, EMAIL), password);
  assert.equal(passwordProblem("mogra dhoop 7", EMAIL), "");
});
