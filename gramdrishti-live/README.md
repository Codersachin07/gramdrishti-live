# GramDrishti live integration

This bundle contains the original BDO Dashboard and Field Inspector with live API integration, plus a shared Node.js/Express backend.

## Files

- `bdo-dashboard.html` — BDO office dashboard (also the site's `/` landing page)
- `field-inspector.html` — field survey / AI inspector
- `backend/server.js` — shared API and JSON persistence
- `netlify.toml` — Netlify static-site configuration

## Deployment overview

Netlify hosts the two HTML pages. The Express API must run as a separate Node service (Render, Railway, or another Node host). Do not try to run `server.js` as a normal static Netlify page.

### 1. Deploy the backend

Deploy the `backend` directory as a Node web service. Build command: `npm install`. Start command: `npm start`.

Set these environment variables on the host:

- `GRAMDRISHTI_API_KEY`: a long random secret (at least 32 characters recommended).
- `ALLOWED_ORIGINS`: the exact Netlify origin, e.g. `https://your-site.netlify.app`. For a temporary first test you may set `*`, then restrict it.
- `DATA_FILE`: a path on a persistent volume, e.g. `/var/data/gramdrishti.json`.

**Persistence matters:** attach a persistent disk/volume to the Node service and mount it at `/var/data`. Without a persistent volume, a redeploy/restart may erase the JSON database. For Render, attach a persistent disk; for Railway, attach a volume. Keep a backup of the data file.

Check `https://YOUR-API-HOST/health`. It should return JSON with `ok: true`.

### 2. Deploy the website to Netlify

Deploy the contents of this folder (not just the backend folder) as a static site. Netlify will serve `/bdo-dashboard.html` and `/field-inspector.html`; `/` redirects to the BDO dashboard.

### 3. Configure both apps

Use the exact same API base URL and key in both applications.

**BDO Dashboard:** open Settings:
- Panchayat app server address = `https://YOUR-API-HOST`
- Shared API access key = the `GRAMDRISHTI_API_KEY` value
- Save settings

**Field Inspector:** open the `BDO survey orders` section and expand `BDO server`:
- Server address = `https://YOUR-API-HOST`
- Access key = the same key

The Field Inspector polls for orders every 10 seconds. The BDO Dashboard polls for new reports every 12 seconds. You can still use the manual Fetch buttons.

## Live workflow

1. In BDO Dashboard, create an Infrastructure survey order and choose the Panchayat/villages.
2. Click **Send to Panchayat app**.
3. Field Inspector receives the order automatically (or click **Fetch from server**).
4. Start the order, perform the inspection and click **Send to BDO**.
5. BDO Dashboard receives the report automatically in **AI inspections** (or click **Fetch from Panchayat app**).
6. Review and accept / request redo in the BDO dashboard as before.

## API routes

- `GET /health` — public health check
- `POST /gramdrishti/orders` — BDO publishes orders (requires `X-Api-Key`)
- `GET /gramdrishti/orders?target=panchayat` — Field Inspector fetches orders (requires `X-Api-Key`)
- `POST /gramdrishti/inspections` — Field Inspector submits reports (requires `X-Api-Key`)
- `GET /gramdrishti/inspections` — BDO fetches reports/statuses (requires `X-Api-Key`)

## Important security and operational notes

- The shared key is entered into each browser and stored in that browser's local storage by the app. Anyone with access to that browser profile can use it. This is suitable for a controlled student prototype, not a production government deployment. For real deployment use individual user authentication, role-based access, HTTPS, audit logs, and a managed database.
- Do not commit `.env` files or publish the API key.
- Keep the two Netlify pages on the same site if you want one deployment and simple link sharing.
- The server stores survey orders, redo requests, inspection reports and order result statuses in one JSON file. It does not replace the local BDO dashboard's other browser-local records (buildings, housing, village indicators, etc.). Back up those from the dashboard too.
- The API stores reports as sent by the Inspector. The existing BDO app filters report photo links to HTTP(S) URLs when displaying them; browser-local data and any data URL thumbnails are not converted into hosted image files.
