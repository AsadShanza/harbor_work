<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/918af321-e741-4cc2-af76-257735ff290f

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Cobalt Downloader setup

The Media Downloader screen is replaced by the Cobalt Downloader. The browser calls the authenticated `/api/cobalt/download` endpoint; the Cobalt API key remains server-side.

Configure these server environment secrets in the Google AI Studio / Cloud Run deployment:

- `COBALT_API_URL`: Base URL of the reachable Cobalt API, for example your active Cloudflare Tunnel URL (no trailing slash required).
- `COBALT_API_KEY`: The API key configured in the Cobalt server's `keys.json`.

Do not prefix either variable with `VITE_` and do not put the API key in client-side code. The Cloud Run service must be able to reach the Cobalt API URL. The Cobalt API itself must have a reachable tunnel configuration for its `/tunnel?id=...` endpoint.


## YouTube downloader backend connection

The Harbor Work server proxies YouTube downloads to the separate Render service.
Add these **server-side** environment variables to the Harbor Work app deployment
(or AI Studio server secrets), not to browser/frontend code:

- `YTDLP_BACKEND_URL=https://harbor-ytdlp-backend.onrender.com`
- `YTDLP_API_KEY=<the same secret configured on the Render yt-dlp service>`

Keep the API key private. Do not add it to `VITE_*` variables or commit it to GitHub.
Instagram and TikTok continue to use the existing Cobalt route and credentials.
