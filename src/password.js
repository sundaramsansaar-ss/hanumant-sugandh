// The browser turns the password into a key with a deliberately slow calculation, and only
// that key is sent. The server hashes it again before saving (worker/email-login.js).
// Doing the slow part here keeps the server within Cloudflare's free CPU limit.
// Changing ROUNDS or the salt would lock out every existing customer.
const ROUNDS = 600_000;

export const cleanEmail = (email) => String(email ?? "").trim().toLowerCase();

export const passwordProblem = (password, email) => {
  if (password.length < 8) return "Please use at least 8 characters.";
  if (/^\d+$/.test(password)) return "Please don't use only numbers.";
  if (/^(.)\1*$/.test(password) || /^(password|qwerty|hanumant)\W*\d*\W*$/i.test(password) || password.toLowerCase() === cleanEmail(email)) return "That password is too easy to guess.";
  return "";
};

export async function passwordKey(email, password) {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", encoder.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const salt = encoder.encode(`hanumant-sugandh:${cleanEmail(email)}`);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, material, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
