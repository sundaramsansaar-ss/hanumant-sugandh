# Hanumant Sugandh

A React/Vite storefront with order tracking on Cloudflare Workers and D1 for Hanumant Sugandh, based on the supplied brand logos and product/banner artwork.

## MVP features

- Responsive homepage
- Brand-led hero section
- Product categories
- Product listing and sorting
- Product details
- Search
- Multi-product cart
- Cart persistence with `localStorage`
- Quantity controls
- Purchase enquiry form
- Automatic WhatsApp message containing products + quantities + customer details
- Offers and About pages
- Orders saved with an order number, also shown in the WhatsApp message
- Password-protected `/admin` page to search, update and export orders
- Optional customer login with Google or email and password, with saved details and order history
- No payment gateway

## Run locally

Requirements: Node.js 22+.

```bash
npm install
npm run dev
```

Then open the local URL printed by Vite. This is enough to work on the shop.

To also save orders and use `/admin` locally, copy `.dev.vars.example` to `.dev.vars`, set your own values, then run:

```bash
npm run build
npm run db:local
npm run dev:api
```

Keep that running and start `npm run dev` in a second terminal.

## Test

```bash
npm test
```

## Build

```bash
npm run build
npm run preview
```

See `DEPLOYMENT.md` to publish the site.

## Configure WhatsApp

Open:

`src/config.js`

Change:

```js
export const WHATSAPP_NUMBER = "919876543210";
```

to the seller's real WhatsApp number in international format, without `+`, spaces, or dashes.

Example for an Indian number:

```js
export const WHATSAPP_NUMBER = "919812345678";
```

The cart stays in the customer's browser using `localStorage`. When the customer submits the enquiry, the site creates a WhatsApp click-to-chat URL containing the product names, units, quantities, estimated total, name, mobile number and message.

## Supplied assets

The project uses the uploaded Hanumant Sugandh logo and promotional artwork under:

`public/assets/`

Replace those files later with higher-resolution original brand assets if available.
