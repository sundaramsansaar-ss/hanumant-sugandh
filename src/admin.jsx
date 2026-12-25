import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Download, LogOut, MessageCircle, Search, Trash2, X } from "lucide-react";
import { products } from "./data";
import { PAYMENTS, REJECTABLE, STATUSES, orderTotal } from "./orders";
import { money } from "./utils";
import "./admin.css";

const formatDate = (value) =>
  new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

async function api(path, options) {
  let response;
  try {
    response = await fetch(`/api/admin/${path}`, options && {
      ...options,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options.body ?? {}),
    });
  } catch {
    throw new Error("Could not reach the server. Check your internet connection.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw Object.assign(new Error(data?.error || "The order server is not available."), { status: response.status });
  }
  return data;
}

export default function AdminPage() {
  const [view, setView] = useState("loading"); // loading | login | orders
  const [openOrder, setOpenOrder] = useState(null);
  const [filters, setFilters] = useState({ q: "", status: "", from: "", to: "", page: 1 });
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const handleError = useCallback((e) => {
    if (e.status === 401) setView("login");
    else setError(e.message);
  }, []);

  useEffect(() => {
    if (openOrder || view === "login") return;
    let stale = false;
    // Short delay so typing in the search box doesn't send a request per letter.
    const timer = setTimeout(async () => {
      try {
        const data = await api(`orders?${new URLSearchParams(filters)}`);
        if (stale) return;
        setResult(data);
        setError("");
        setView("orders");
      } catch (e) {
        if (!stale) handleError(e);
      }
    }, 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [filters, openOrder, view, handleError]);

  const change = (patch) => setFilters((current) => ({ ...current, page: 1, ...patch }));

  const logout = async () => {
    try {
      await api("logout", { method: "POST" });
      setResult(null);
      setOpenOrder(null);
      setView("login");
    } catch (e) {
      setError(e.message);
    }
  };

  if (view === "login") return <Login onDone={() => setView("loading")} />;

  return <div className="admin">
    <header className="admin-head">
      <h1>Orders</h1>
      <div>
        <a className="admin-btn" href="/api/admin/export.csv"><Download size={16}/> Export</a>
        <button className="admin-btn" onClick={logout}><LogOut size={16}/> Log out</button>
      </div>
    </header>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {openOrder
      ? <OrderDetail key={openOrder} orderNo={openOrder} onBack={() => setOpenOrder(null)} onLogin={() => setView("login")} />
      : <>
        <div className="admin-tabs">
          {["", ...STATUSES].map((status) =>
            <button key={status} className={filters.status === status ? "active" : ""} onClick={() => change({ status })}>
              {status || "All"} <b>{status ? result?.counts[status] || 0 : Object.values(result?.counts || {}).reduce((a, b) => a + b, 0)}</b>
            </button>)}
        </div>
        <div className="admin-filters">
          <label className="admin-search"><Search size={17}/><input type="search" aria-label="Search orders" placeholder="Order number, name or mobile" value={filters.q} onChange={(e) => change({ q: e.target.value })} /></label>
          <label>From <input type="date" value={filters.from} onChange={(e) => change({ from: e.target.value })} /></label>
          <label>To <input type="date" value={filters.to} onChange={(e) => change({ to: e.target.value })} /></label>
        </div>
        {!result ? (!error && <p className="admin-empty">Loading orders…</p>)
          : !result.orders.length ? <p className="admin-empty">No orders found.</p>
          : <ul className="admin-list">{result.orders.map((order) =>
            <li key={order.orderNo}><button onClick={() => { setError(""); setOpenOrder(order.orderNo); }}>
              <span><strong>{order.name}</strong><small>{order.orderNo} • {formatDate(order.createdAt)}</small></span>
              <span className="admin-amount"><strong>{money(order.total)}</strong><small>{order.payment}</small></span>
              <i className={`admin-status ${order.status.toLowerCase()}`}>{order.status}</i>
            </button></li>)}</ul>}
        {result && (result.page > 1 || result.hasMore) && <div className="admin-pages">
          <button className="admin-btn" disabled={result.page === 1} onClick={() => change({ page: result.page - 1 })}>Newer</button>
          <span>Page {result.page}</span>
          <button className="admin-btn" disabled={!result.hasMore} onClick={() => change({ page: result.page + 1 })}>Older</button>
        </div>}
      </>}
  </div>;
}

function Login({ onDone }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("login", { method: "POST", body: { password } });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return <form className="admin admin-login" onSubmit={submit}>
    <h1>Admin login</h1>
    <label>Password<input type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></label>
    {error && <p className="admin-error" role="alert">{error}</p>}
    <button className="admin-btn primary" disabled={busy}>{busy ? "Checking…" : "Log in"}</button>
  </form>;
}

function OrderDetail({ orderNo, onBack, onLogin }) {
  const [order, setOrder] = useState(null);
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const show = (data) => { setOrder(data); setDraft(data); };
  const fail = (e) => (e.status === 401 ? onLogin() : setMessage({ error: true, text: e.message }));

  const load = async () => {
    setMessage(null);
    try { show(await api(`orders/${orderNo}`)); } catch (e) { fail(e); }
  };
  useEffect(() => { load(); }, []);

  if (!draft) return <>
    <button className="admin-btn" onClick={onBack}><ArrowLeft size={16}/> All orders</button>
    <p className={message ? "admin-error" : "admin-empty"}>{message?.text || "Loading order…"}</p>
  </>;

  const set = (patch) => { setMessage(null); setDraft((current) => ({ ...current, ...patch })); };
  const setItem = (index, patch) => set({ items: draft.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
  const number = (e) => (e.target.value === "" ? "" : Number(e.target.value));
  const changed = JSON.stringify(draft) !== JSON.stringify(order);
  const text = `Namaste ${order.name}, regarding your Hanumant Sugandh order ${order.orderNo}:`;

  const save = async (changes) => {
    setBusy(true);
    setMessage(null);
    const { updatedAt, status, payment, courier, tracking, adminNote, deliveryCharge, items } = { ...draft, ...changes };
    try {
      show(await api(`orders/${orderNo}`, { method: "PATCH", body: { updatedAt, status, payment, courier, tracking, adminNote, deliveryCharge, items } }));
      setMessage({ text: "Saved." });
    } catch (err) {
      fail(err);
    }
    setBusy(false);
  };

  const reject = () => {
    if (window.confirm(`Reject order ${order.orderNo}? It stays in your list, and you can change the status later.`)) save({ status: "Rejected" });
  };

  return <form onSubmit={(e) => { e.preventDefault(); save(); }}>
    <button type="button" className="admin-btn" onClick={() => (!changed || window.confirm("Leave without saving your changes?")) && onBack()}><ArrowLeft size={16}/> All orders</button>
    <div className="admin-grid">
      <section className="admin-card">
        <h2>{order.orderNo}</h2>
        <p className="admin-muted">{formatDate(order.createdAt)}</p>
        <dl>
          <dt>Name</dt><dd>{order.name}</dd>
          <dt>Mobile</dt><dd><a href={`tel:+${order.phone}`}>+{order.phone}</a></dd>
          <dt>Address</dt><dd>{order.address || "Not given"}</dd>
          <dt>Message</dt><dd>{order.note || "None"}</dd>
        </dl>
        <a className="admin-btn whatsapp" target="_blank" rel="noreferrer" href={`https://wa.me/${order.phone}?text=${encodeURIComponent(text)}`}><MessageCircle size={16}/> Message customer</a>
        <h3>History</h3>
        <ul className="admin-history">{order.history.map((h, i) => <li key={i}><strong>{h.status}</strong> <small>{formatDate(h.at)}</small></li>)}</ul>
      </section>

      <section className="admin-card">
        <div className="admin-pair">
          <label>Status<select value={draft.status} onChange={(e) => set({ status: e.target.value })}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>Payment<select value={draft.payment} onChange={(e) => set({ payment: e.target.value })}>{PAYMENTS.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label>Courier<input maxLength={100} value={draft.courier} onChange={(e) => set({ courier: e.target.value })} /></label>
          <label>Tracking number<input maxLength={100} value={draft.tracking} onChange={(e) => set({ tracking: e.target.value })} /></label>
        </div>
        <label>Private note<textarea maxLength={2000} value={draft.adminNote} onChange={(e) => set({ adminNote: e.target.value })} /></label>
      </section>

      <section className="admin-card admin-wide">
        <h3>Products</h3>
        {draft.items.map((item, i) => <div className="admin-item" key={i}>
          <span><strong>{item.name}</strong><small>{item.unit}</small></span>
          <label>Qty<input type="number" required min="1" max="10000" step="1" value={item.quantity} onChange={(e) => setItem(i, { quantity: number(e) })} /></label>
          <label>Price ₹<input type="number" required min="0" max="1000000" step="1" value={item.price} onChange={(e) => setItem(i, { price: number(e) })} /></label>
          <button type="button" className="admin-btn" aria-label={`Remove ${item.name}`} disabled={draft.items.length === 1} onClick={() => set({ items: draft.items.filter((_, n) => n !== i) })}><Trash2 size={16}/></button>
        </div>)}
        <div className="admin-pair">
          <label>Add a product<select value="" onChange={(e) => {
            const { id, name, unit, price } = products.find((p) => p.id === e.target.value);
            set({ items: [...draft.items, { productId: id, name, unit, price, quantity: 1 }] });
          }}><option value="" disabled>Choose…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.unit}) {money(p.price)}</option>)}</select></label>
          <label>Delivery charge ₹<input type="number" required min="0" max="1000000" step="1" value={draft.deliveryCharge} onChange={(e) => set({ deliveryCharge: number(e) })} /></label>
        </div>
        <p className="admin-total">Total <strong>{money(orderTotal(draft.items, Number(draft.deliveryCharge)))}</strong></p>
      </section>
    </div>
    <div className="admin-save">
      {message && <span className={message.error ? "admin-error" : "admin-ok"} role="status">{message.text} {message.error && <button type="button" onClick={load}>Reload order</button>}</span>}
      {REJECTABLE.includes(order.status) && <button type="button" className="admin-btn reject" disabled={busy} onClick={reject}><X size={16}/> Reject order</button>}
      <button className="admin-btn primary" disabled={busy || !changed}>{busy ? "Saving…" : "Save changes"}</button>
    </div>
  </form>;
}
