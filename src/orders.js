// Order rules shared by the website, the admin page and the server (worker/index.js).

export const STATUSES = ["New", "Confirmed", "Packed", "Shipped", "Delivered", "Cancelled", "Rejected"];
// Once an order has been sent out, it can no longer be rejected with the button.
export const REJECTABLE = ["New", "Confirmed", "Packed"];
export const PAYMENTS = ["Unpaid", "Paid", "Cash on delivery"];

// No 0/O, 1/I/L, so numbers are easy to read out over the phone.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ORDER_NO_PATTERN = /^HS-\d{6}-[A-HJKMNP-Z2-9]{5}$/;

// Created in the browser so WhatsApp can open immediately, without waiting for the server.
export const newOrderNumber = (now = new Date()) => {
  const day = new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(2, 10).replaceAll("-", "");
  const code = [...crypto.getRandomValues(new Uint8Array(5))].map((n) => ALPHABET[n % ALPHABET.length]).join("");
  return `HS-${day}-${code}`;
};

// Returns digits with country code (Indian numbers get 91), or null if invalid.
export const normalizePhone = (value) => {
  const text = String(value ?? "").trim();
  const digits = text.replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10 && !text.startsWith("+")) return /^[6-9]/.test(digits) ? `91${digits}` : null;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
};

export const orderTotal = (items, deliveryCharge = 0) =>
  items.reduce((sum, item) => sum + item.price * item.quantity, 0) + deliveryCharge;

// Saves the order in the background. Failure never blocks the WhatsApp enquiry.
// Retrying is safe: the server ignores an order number it already has.
export const submitOrder = async (order) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(order),
        keepalive: true,
      });
      if (response.ok) return true;
      if (response.status < 500) break;
    } catch {
      // Network problem: try once more.
    }
  }
  console.warn("Order could not be saved online:", order.orderNo);
  return false;
};
