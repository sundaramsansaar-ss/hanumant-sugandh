import React from "react";
import { MessageCircle } from "lucide-react";
import { WHATSAPP_NUMBER } from "./config";

// Keep this page true: update it whenever the shop collects, shares or keeps data differently.
const UPDATED = "25 December 2026";

export default function PrivacyPage() {
  return <div className="page container legal">
    <div className="page-hero"><span className="kicker">YOUR DATA</span><h1>Privacy policy</h1><p>Last updated: {UPDATED}</p></div>

    <p>This page explains what Hanumant Sugandh does with your details when you use this website.</p>

    <h2>What we collect</h2>
    <p>When you send an enquiry, we save:</p>
    <ul>
      <li>your name and mobile number</li>
      <li>your delivery address and message, if you give them</li>
      <li>the products, quantities and prices in your enquiry, with its order number, date and status</li>
      <li>notes about your order, such as its payment status, courier and tracking number</li>
    </ul>
    <p>If you log in with Google, we also save your Google name, email address and account ID, and the mobile number and address you add to your account. We never see your Google password.</p>
    <p>If you create an account with your email, we save your name and email address. Your password is scrambled before it is saved, so we cannot read it. You can also order without an account.</p>
    <p>Your details are saved when you press “Send enquiry on WhatsApp”, even if you then close WhatsApp without sending the message.</p>
    <p>We do not take payments on this website, so please never enter card, bank or OTP details here.</p>

    <h2>Why we use it</h2>
    <ul>
      <li>to confirm, pack, deliver and track your order</li>
      <li>to contact you about your order</li>
      <li>to fill in your details and show your orders, if you have an account</li>
      <li>to keep records of our sales</li>
    </ul>
    <p>We do not sell your details or use them for advertising.</p>

    <h2>Who else handles it</h2>
    <ul>
      <li><strong>Cloudflare</strong> runs this website and stores our orders. Your data may be stored outside India. It also uses your internet (IP) address to deliver the site and block misuse.</li>
      <li><strong>Google</strong> confirms who you are if you choose to log in. When you open our login page, Google can see your internet (IP) address and browser details.</li>
      <li><strong>Resend</strong> delivers the emails with your login codes, so it receives your email address.</li>
      <li><strong>WhatsApp</strong> carries the messages between you and us, under its own privacy policy.</li>
      <li><strong>Courier companies</strong> receive the name, mobile number and address they need to deliver your order.</li>
    </ul>
    <p>We may also share details if the law requires it.</p>

    <h2>What stays on your device</h2>
    <p>Your cart is saved in your own browser so that it is still there when you come back. You can remove it by emptying the cart or clearing your browser data. If you log in, a cookie keeps you logged in for up to 30 days, and Google may set its own cookies. We do not use advertising or tracking cookies.</p>

    <h2>How long we keep it</h2>
    <p>We keep order details for up to 2 years after your last order, or longer if tax or other laws require it. After that, we delete them. We keep your account until you ask us to delete it.</p>

    <h2>Your choices</h2>
    <p>You can ask us to show you the details we hold about you, correct them, or delete them. You can also withdraw your consent or raise a complaint. We may need to keep some records if the law requires it.</p>
    <p>Message us on WhatsApp from the mobile number you used for your order, so that we know the request is from you.</p>
    <a className="btn whatsapp" href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent("Namaste, I have a question about my personal details.")}`} target="_blank" rel="noreferrer"><MessageCircle size={18}/> Contact us about your data</a>

    <h2>Changes to this page</h2>
    <p>If we change how we use your details, we will update this page and the date at the top.</p>
  </div>;
}
