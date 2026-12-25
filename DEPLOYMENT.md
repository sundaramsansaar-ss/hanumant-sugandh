# Deploying to Cloudflare

The website, order server (`worker/`) and database (D1) are deployed together.

## First time

1. Create a free Cloudflare account, then log in:

   ```bash
   npm install
   npx wrangler login
   ```

2. Create the database:

   ```bash
   npx wrangler d1 create hanumant-sugandh
   ```

   Copy the `database_id` it prints into `wrangler.jsonc`, replacing the zeros. If it offers to edit the file for you, decline.

3. Create the tables, then deploy:

   ```bash
   npm run db:remote
   npm run deploy
   ```

4. Set the admin password (12+ characters, not used anywhere else) and a session secret (32+ random characters). Each command asks for the value:

   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put SESSION_SECRET
   ```

   To generate a session secret: `node -e "console.log(crypto.randomUUID() + crypto.randomUUID())"`

The admin page is at `/admin`. Until both secrets are set, nobody can log in.

## Customer login with Google

1. At https://console.cloud.google.com/auth/clients create a **Web application** client.
2. Under **Authorised JavaScript origins** add `https://sundaramsansaar.com`, `https://www.sundaramsansaar.com`, `http://localhost` and `http://localhost:5173`.
3. Under **Audience**, publish the app so that everyone can log in.
4. Put the Client ID in `GOOGLE_CLIENT_ID` in `wrangler.jsonc`, then run `npm run db:remote` and `npm run deploy`. The Client secret is not used.

While `GOOGLE_CLIENT_ID` is empty, the Google button is hidden.

## Customer login with email and password

Codes for signing up and resetting passwords are emailed through Resend (free plan: 100 emails a day).

1. Create an account at https://resend.com and add the domain `sundaramsansaar.com`.
2. Add the DNS records it shows to Cloudflare DNS. Keep the existing GoDaddy email records.
3. Create an API key with **Sending access** only, then run `npx wrangler secret put RESEND_API_KEY`.

Until that secret is set, email login is hidden. The sender address is `EMAIL_FROM` in `wrangler.jsonc`.

Never change `SESSION_SECRET` without a good reason: every customer would have to reset their password.

## Deleting a customer's account

First set `customer_id` to NULL on their rows in `orders`, then delete their row in `customers` and any rows with their email in `email_codes`.

## Updating the site

```bash
npm run deploy
```

If a new file was added to `migrations/`, run `npm run db:remote` first.

## Good to know

- Changing `ADMIN_PASSWORD` logs out everyone.
- Use **Export** on the admin page regularly to keep your own copy of the orders.
- On a host other than Cloudflare the shop and WhatsApp still work, but orders are not saved and `/admin` does not work.
- `sundaramsansaar.com` and `www` reach the shop through the `routes` in `wrangler.jsonc`. In Cloudflare DNS, keep the `sundaramsansaar.com` and `www` records with the orange cloud (Proxied) on: the routes stop working without them. The old address they contain is not used.
- The domain is registered at GoDaddy, with its nameservers set to Cloudflare. Its MX and TXT records are for GoDaddy email.
