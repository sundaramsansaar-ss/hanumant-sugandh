import { cleanEmail } from "../src/password.js";
import { HttpError, checkLimit, cleanText, hmac, json, readJson, sameText } from "./shared.js";
import { customerSecret, startSession } from "./session.js";

const CODE_SECONDS = 10 * 60;
const CODE_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
const CODES_PER_HOUR = 5; // per email address
const CODES_PER_DAY = 90; // whole shop; Resend's free plan allows 100

export const emailReady = (env) => Boolean(customerSecret(env) && env.RESEND_API_KEY && env.EMAIL_FROM);

function setup(env) {
  if (!emailReady(env)) throw new HttpError(503, "Email login is not set up yet.");
  return customerSecret(env);
}

function emailFrom(body) {
  const email = typeof body.email === "string" ? cleanEmail(body.email) : "";
  if (email.length > 200 || !/^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/.test(email)) throw new HttpError(400, "Please enter a valid email address.");
  return email;
}

function keyFrom(body) {
  if (typeof body.key !== "string" || !/^[0-9a-f]{64}$/.test(body.key)) throw new HttpError(400, "Password is invalid.");
  return body.key;
}

const randomHex = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const hashPassword = async (secret, key, salt = randomHex()) => `${salt}.${await hmac(secret, `password:${salt}:${key}`)}`;

// The answer is the same whether or not the email has an account, so nobody can use it to look people up.
async function sendCode(request, env) {
  await checkLimit(env.CUSTOMER_LIMIT, request);
  const secret = setup(env);
  const email = emailFrom(await readJson(request));
  const now = Math.floor(Date.now() / 1000);

  // Numbers from 0 to 3,999,999,999 divide evenly into six-digit codes.
  let number;
  do number = crypto.getRandomValues(new Uint32Array(1))[0]; while (number >= 4_000_000_000);
  const code = String(number % 1_000_000).padStart(6, "0");

  // Checking the limits and saving in one statement stops quick repeats from slipping through.
  const [, saved] = await env.DB.batch([
    env.DB.prepare("DELETE FROM email_codes WHERE sent_at < ?").bind(now - 86_400),
    env.DB.prepare(
      `INSERT INTO email_codes (email, code_hash, sent_at) SELECT ?1, ?2, ?3
       WHERE NOT EXISTS (SELECT 1 FROM email_codes WHERE email = ?1 AND sent_at > ?3 - ${RESEND_SECONDS})
       AND (SELECT COUNT(*) FROM email_codes WHERE email = ?1 AND sent_at > ?3 - 3600) < ${CODES_PER_HOUR}
       AND (SELECT COUNT(*) FROM email_codes) < ${CODES_PER_DAY}`
    ).bind(email, await hmac(secret, `code:${email}:${code}`), now),
  ]);
  if (!saved.meta.changes) throw new HttpError(429, "A code was requested recently. Please check your email, or try again later.");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email],
      subject: `${code} is your Hanumant Sugandh code`,
      text: `Namaste,\n\nYour Hanumant Sugandh code is ${code}\n\nEnter it on our website to choose your password. It works for 10 minutes.\n\nPlease don't share this code with anyone. We will never ask you for it. If you didn't request it, you can ignore this email.\n\nHanumant Sugandh`,
    }),
  }).catch(() => null);
  if (!response?.ok) {
    console.error("Email could not be sent:", response?.status);
    throw new HttpError(503, "We could not send the email. Please try again in a minute.");
  }
  return json({ ok: true });
}

// Creates the account, or changes the password if the email already has one.
async function setPassword(request, env) {
  await checkLimit(env.CUSTOMER_LIMIT, request);
  const secret = setup(env);
  const body = await readJson(request);
  const email = emailFrom(body);
  const key = keyFrom(body);
  const name = cleanText(body.name, "Name", 100) || email.split("@")[0].slice(0, 100);
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const now = Math.floor(Date.now() / 1000);

  // Only the newest code works. The attempt is counted before the code is compared.
  const row = await env.DB.prepare(
    `UPDATE email_codes SET attempts = attempts + 1
     WHERE id = (SELECT MAX(id) FROM email_codes WHERE email = ?1) AND used = 0 AND attempts < ${CODE_ATTEMPTS} AND sent_at > ?2 RETURNING id, code_hash`
  ).bind(email, now - CODE_SECONDS).first();
  const wrong = new HttpError(400, "That code is wrong or has expired. Please check it or request a new one.");
  if (!row || !sameText(row.code_hash, await hmac(secret, `code:${email}:${code}`))) throw wrong;
  const used = await env.DB.prepare("UPDATE email_codes SET used = 1 WHERE id = ? AND used = 0").bind(row.id).run();
  if (!used.meta.changes) throw wrong;

  const hash = await hashPassword(secret, key);
  const at = new Date().toISOString();
  // The code proves they own this email, so an existing Google account with it gains a password.
  const existing =
    (await env.DB.prepare("SELECT id FROM customers WHERE login_email = ?").bind(email).first()) ||
    (await env.DB.prepare("SELECT id FROM customers WHERE email = ? AND login_email IS NULL ORDER BY id LIMIT 1").bind(email).first());
  const customer = existing
    ? await env.DB.prepare(
        `UPDATE customers SET login_email = ?, password_hash = ?, session_version = session_version + 1, updated_at = ? WHERE id = ? RETURNING *`
      ).bind(email, hash, at, existing.id).first()
    : await env.DB.prepare(
        `INSERT INTO customers (login_email, password_hash, email, name, created_at, updated_at) VALUES (?1, ?2, ?1, ?3, ?4, ?4) RETURNING *`
      ).bind(email, hash, name, at).first();
  return startSession(customer, env);
}

async function login(request, env) {
  await checkLimit(env.CUSTOMER_LIMIT, request);
  const secret = setup(env);
  const body = await readJson(request);
  const email = emailFrom(body);
  const key = keyFrom(body);
  // A second limit per account slows guessing from many computers at once.
  await checkLimit(env.LOGIN_LIMIT, request, `email:${email}`);

  const customer = await env.DB.prepare("SELECT * FROM customers WHERE login_email = ?").bind(email).first();
  // Unknown emails do the same work, so the response time gives nothing away.
  const saved = customer?.password_hash || `${"0".repeat(32)}.${"0".repeat(64)}`;
  if (!sameText(saved, await hashPassword(secret, key, saved.split(".")[0])) || !customer) throw new HttpError(401, "Wrong email or password.");
  return startSession(customer, env);
}

export async function emailRoute(path, request, env) {
  if (request.method !== "POST") return null;
  if (path === "/api/email/code") return sendCode(request, env);
  if (path === "/api/email/password") return setPassword(request, env);
  if (path === "/api/email/login") return login(request, env);
  return null;
}
