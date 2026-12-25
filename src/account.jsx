import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { LogOut, MessageCircle } from "lucide-react";
import { WHATSAPP_NUMBER } from "./config";
import { normalizePhone } from "./orders";
import { cleanEmail, passwordKey, passwordProblem } from "./password";
import { money } from "./utils";

const AccountContext = createContext(null);
export const useAccount = () => useContext(AccountContext);

// Shows Indian numbers the way customers type them: 919876543210 -> 9876543210.
export const localPhone = (phone) => (/^91\d{10}$/.test(phone) ? phone.slice(2) : phone);

async function api(path, method = "GET", body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, method === "GET" ? undefined : {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error("Could not connect. Please check your internet connection.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw Object.assign(new Error(data?.error || "This is not available right now. Please try again later."), { status: response.status });
  }
  return data;
}

export function AccountProvider({ children }) {
  const [state, setState] = useState({ loading: true, customer: null, clientId: "", emailLogin: false });

  useEffect(() => {
    api("me")
      .then((data) => setState({ loading: false, customer: data.customer, clientId: data.googleClientId, emailLogin: data.emailLogin }))
      .catch(() => setState((current) => ({ ...current, loading: false })));
  }, []);

  const setCustomer = (customer) => setState((current) => ({ ...current, customer }));
  const value = {
    ...state,
    // False until login is set up, which hides every login button.
    canLogin: Boolean(state.clientId || state.emailLogin),
    emailAction: async (path, body) => { const data = await api(`email/${path}`, "POST", body); if (data.customer) setCustomer(data.customer); },
    login: async (credential) => setCustomer((await api("login", "POST", { credential })).customer),
    save: async (details) => setCustomer((await api("me", "PATCH", details)).customer),
    logout: async () => {
      await api("logout", "POST");
      window.google?.accounts.id.disableAutoSelect();
      setCustomer(null);
    },
    expire: () => setCustomer(null),
  };
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

let googleScript;
const loadGoogle = () =>
  (googleScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = resolve;
    script.onerror = () => {
      googleScript = null;
      script.remove();
      reject(new Error("Google login could not load. Please check your internet connection."));
    };
    document.head.append(script);
  }));

export function GoogleButton() {
  const { clientId, login } = useAccount();
  const box = useRef(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let closed = false;
    loadGoogle().then(() => {
      if (closed) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: ({ credential }) => {
          setError("");
          login(credential).catch((e) => setError(e.message));
        },
      });
      window.google.accounts.id.renderButton(box.current, { theme: "outline", size: "large", text: "continue_with", width: 260 });
    }).catch((e) => !closed && setError(e.message));
    return () => { closed = true; };
  }, [clientId]);

  return <div className="google-login"><div ref={box}></div>{error && <p className="form-error" role="alert">{error}</p>}</div>;
}

export function LoginOptions() {
  const { clientId, emailLogin } = useAccount();
  return <>
    {clientId && <GoogleButton/>}
    {clientId && emailLogin && <p className="login-or">or use your email</p>}
    {emailLogin && <EmailLogin/>}
  </>;
}

function EmailLogin() {
  const { emailAction } = useAccount();
  const [step, setStep] = useState("login"); // login | email | code
  const [resetting, setResetting] = useState(false);
  const [form, setForm] = useState({ email: "", password: "", name: "", code: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = (key) => ({ value: form[key], onChange: (e) => { setError(""); setForm({ ...form, [key]: e.target.value }); } });
  const go = (next, reset = false) => { setError(""); setResetting(reset); setForm({ ...form, password: "", code: "" }); setStep(next); };

  const submit = async (e) => {
    e.preventDefault();
    const email = cleanEmail(form.email);
    if (step === "code") {
      const problem = passwordProblem(form.password, email);
      if (problem) return setError(problem);
    }
    setBusy(true);
    setError("");
    try {
      if (step === "email") {
        await emailAction("code", { email });
        go("code", resetting);
      } else {
        const key = await passwordKey(email, form.password);
        if (step === "login") await emailAction("login", { email, key });
        else await emailAction("password", { email, key, code: form.code, name: form.name });
        return; // Logged in, so this form closes.
      }
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  return <form className="enquiry-form email-login" onSubmit={submit}>
    {step !== "login" && <h3>{resetting ? "Choose a new password" : "Create your account"}</h3>}
    {step === "code"
      ? <>
        <p>We sent a 6-digit code to <strong>{cleanEmail(form.email)}</strong>. It can take a minute, so please check Spam too.</p>
        <input type="hidden" autoComplete="username" value={cleanEmail(form.email)} readOnly/>
        <label>Code from the email<input required inputMode="numeric" autoComplete="one-time-code" pattern="\s*[0-9]{6}\s*" title="6 digits" {...field("code")}/></label>
        {!resetting && <label>Your name<input required maxLength={100} autoComplete="name" {...field("name")}/></label>}
      </>
      : <label>Email<input required type="email" maxLength={200} autoComplete="username" {...field("email")}/></label>}
    {step !== "email" && <label>{step === "code" ? "New password (8 or more characters)" : "Password"}<input required type="password" maxLength={200} autoComplete={step === "code" ? "new-password" : "current-password"} {...field("password")}/></label>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="btn primary full" disabled={busy}>{busy ? "Please wait…" : { login: "Log in", email: "Send code", code: "Save password and log in" }[step]}</button>
    <div className="login-links">{step === "login"
      ? <><button type="button" onClick={() => go("email")}>Create account</button><button type="button" onClick={() => go("email", true)}>Forgot password?</button></>
      : <>{step === "code" && <button type="button" onClick={() => go("email", resetting)}>Change email or resend</button>}<button type="button" onClick={() => go("login")}>Back to login</button></>}</div>
  </form>;
}

export function AccountPage({ cartCount }) {
  const { loading, customer, canLogin } = useAccount();
  return <div className="page container account">
    <div className="page-hero"><span className="kicker">ACCOUNT</span><h1>{customer ? "My account" : "Login or sign up"}</h1>{customer && cartCount > 0 && <Link className="text-link" to="/cart">Go to your cart ({cartCount})</Link>}</div>
    {loading ? <p>Loading…</p>
      : customer ? <><Details/><Orders/></>
      : canLogin ? <div className="checkout-card account-login">
        <p>Save your details for faster ordering, and follow your orders. New here? Your account is created the first time you use Google or choose a password.</p>
        <LoginOptions/>
        <p className="muted">You can also order without an account. See our <Link to="/privacy">privacy policy</Link>.</p>
      </div>
      : <p>Login is not available right now. You can still order as usual from your cart.</p>}
  </div>;
}

function Details() {
  const { customer, save, logout, expire } = useAccount();
  const [form, setForm] = useState({ name: customer.name, phone: localPhone(customer.phone), address: customer.address });
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const change = (patch) => { setMessage(null); setForm({ ...form, ...patch }); };

  const submit = async (e) => {
    e.preventDefault();
    if (form.phone.trim() && !normalizePhone(form.phone)) return setMessage({ error: true, text: "Please enter a valid 10-digit mobile number." });
    setBusy(true);
    try {
      await save({ ...form, phone: form.phone.trim() });
      setMessage({ text: "Your details are saved." });
    } catch (err) {
      if (err.status === 401) return expire();
      setMessage({ error: true, text: err.message });
    }
    setBusy(false);
  };

  const deleteRequest = `Namaste, please delete my Hanumant Sugandh account (${customer.email}).`;
  return <form className="checkout-card enquiry-form" onSubmit={submit}>
    <h2>My details</h2>
    <p className="muted">Logged in as {customer.email}</p>
    <label>Name *<input required maxLength={100} autoComplete="name" value={form.name} onChange={(e) => change({ name: e.target.value })}/></label>
    <label>Mobile number<input type="tel" autoComplete="tel" value={form.phone} onChange={(e) => change({ phone: e.target.value })} placeholder="10-digit mobile number"/></label>
    <label>Delivery address<textarea maxLength={500} autoComplete="street-address" value={form.address} onChange={(e) => change({ address: e.target.value })} placeholder="House, street, city, state and PIN code"></textarea></label>
    {message && <p className={message.error ? "form-error" : "form-ok"} role="status">{message.text}</p>}
    <div className="account-actions">
      <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save details"}</button>
      <button type="button" className="btn light" onClick={() => logout().catch((e) => setMessage({ error: true, text: e.message }))}><LogOut size={17}/> Log out</button>
    </div>
    <a className="account-delete" href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(deleteRequest)}`} target="_blank" rel="noreferrer">Ask us to delete my account</a>
  </form>;
}

function Orders() {
  const { expire } = useAccount();
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api("me/orders").then((data) => setOrders(data.orders)).catch((e) => (e.status === 401 ? expire() : setError(e.message)));
  }, []);

  return <section className="my-orders">
    <h2>My orders</h2>
    <p className="muted">Orders you send while logged in appear here.</p>
    {error ? <p className="form-error" role="alert">{error}</p>
      : !orders ? <p>Loading…</p>
      : !orders.length ? <p>No orders yet. <Link className="text-link" to="/categories">Browse products</Link></p>
      : orders.map((order) => <article className="checkout-card" key={order.orderNo}>
        <header><div><h3>{order.orderNo}</h3><small>{new Date(order.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" })}</small></div><b className={`order-status ${order.status.toLowerCase()}`}>{order.status}</b></header>
        <ul>{order.items.map((item, i) => <li key={i}><span>{item.name} ({item.unit}) × {item.quantity}</span><span>{money(item.price * item.quantity)}</span></li>)}
          {order.deliveryCharge > 0 && <li><span>Delivery</span><span>{money(order.deliveryCharge)}</span></li>}</ul>
        <p className="total-line"><span>Total ({order.payment})</span><strong>{money(order.total)}</strong></p>
        {(order.courier || order.tracking) && <p>Courier: {[order.courier, order.tracking].filter(Boolean).join(", ")}</p>}
        <a className="text-link" href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(`Namaste, I have a question about my order ${order.orderNo}.`)}`} target="_blank" rel="noreferrer"><MessageCircle size={16}/> Ask about this order</a>
      </article>)}
  </section>;
}
