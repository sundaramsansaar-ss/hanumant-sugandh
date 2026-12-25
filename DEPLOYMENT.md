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

## Updating the site

```bash
npm run deploy
```

If a new file was added to `migrations/`, run `npm run db:remote` first.

## Good to know

- Changing `ADMIN_PASSWORD` logs out everyone.
- Use **Export** on the admin page regularly to keep your own copy of the orders.
- On a host other than Cloudflare the shop and WhatsApp still work, but orders are not saved and `/admin` does not work.
