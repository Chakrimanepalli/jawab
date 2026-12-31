# Jawab: Instagram auto DMs and AI replies

Part of the C2CV suite (jawab.c2cv.com). Customers connect their own Instagram professional account with Meta's official **Business Login for Instagram** (Instagram API with Instagram Login). Then:
- **Comment to DM:** a comment containing a keyword (LINK, PRICE...) gets one private reply DM. Pro adds a public "check your DMs" reply and per-post rules.
- **Keyword DMs:** a DM that is exactly a keyword gets the same message.
- **Live comments:** keyword comments during an Instagram Live get the DM too.
- **Stories:** replies to your stories are answered like DMs; a story mention can get a set thank-you reply.
- **Inbox starters:** up to 4 tap-to-ask questions (Meta calls them ice breakers), each with a set answer or an AI answer.
- **AI replies:** other DMs get a 1 to 3 sentence reply from the owner's facts only (Cloudflare Workers AI, Llama 3.1 8B), in the sender's language. Asked "are you a bot?", it always says it is automated.
- **Safety:** every account starts switched off; Hold button; the bot stays out of a chat for 12 hours after the owner replies by hand; each comment and message is answered once; monthly limits per plan; a daily app-wide AI cap (`AI_DAILY_CAP`, default 300) keeps AI inside Cloudflare's free allowance.
- **Kill switch:** nothing is sent to Instagram unless the Worker variable `BOT_LIVE` is `1`. Without it, the activity page logs "Not sent".

Plans: Free; Pro ₹299/month (confirmed by the owner Dec 31 2026); Business ₹799/month. Shared C2CV login, Razorpay 30-day passes and Resend email come from the shared `src/core.js`.

## Meta app setup (owner)
1. developers.facebook.com → the app → Instagram → API setup with Instagram login. Note the **Instagram app ID** and **Instagram app secret**.
2. Business login settings → OAuth redirect URI: `https://jawab.c2cv.com/ig/callback`. Deauthorize callback: `https://jawab.c2cv.com/api/public/meta/deauth`. Data deletion request URL: `https://jawab.c2cv.com/api/public/meta/delete`.
3. Webhooks → callback `https://jawab.c2cv.com/api/public/meta/webhook`, verify token = your `IG_VERIFY_TOKEN`; subscribe to `comments`, `live_comments`, `messages` and `messaging_postbacks`.
4. App settings → Basic (full pack with permission texts and reviewer steps in `docs/app-review.md`): privacy policy `https://jawab.c2cv.com/privacy.html`, terms `https://jawab.c2cv.com/terms.html`, data deletion `https://jawab.c2cv.com/data-deletion`, app icon, category.
5. Until App Review gives Advanced Access to `instagram_business_basic`, `instagram_business_manage_messages` and `instagram_business_manage_comments`, only Instagram accounts added as testers on the app can connect. Business verification is needed to serve other people's accounts.

## Worker settings (Settings → Variables and secrets)
| Name | Type | What |
|---|---|---|
| `IG_CONFIG_ID` | text | Unified login configuration ID (new Meta apps). Set it and Jawab uses Facebook Login for Business on graph.facebook.com |
| `IG_APP_ID` | text | Meta app ID (Unified login) or Instagram app ID (Instagram login) |
| `IG_APP_SECRET` | secret | Meta app secret (Unified login) or Instagram app secret (also checks webhook signatures and encrypts stored tokens) |
| `IG_VERIFY_TOKEN` | secret | Any long random word, same as in Meta's webhook setup |
| `BOT_LIVE` | text | `1` to let the bot send messages |
| `ADMIN_EMAILS` | secret | Emails that see the Admin page |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | secret | Paid plans |
| `RESEND_API_KEY` | secret | Account emails (optional) |
| `TOKEN_KEY` | secret | Optional: separate key for token encryption |

## Deploy
Workers & Pages → Create → Import a repository → this repo, project name `jawab`, build command `npm install`, deploy `npx wrangler deploy`. D1 database `jawab` exists with the schema applied. Add the custom domain `jawab.c2cv.com`.

## Tests
```
node test/fake-instagram.mjs &
npx wrangler d1 migrations apply jawab --local -c test/wrangler.test.jsonc
npx wrangler dev -c test/wrangler.test.jsonc
node test/smoke.mjs http://localhost:8787
```
74 checks against a fake Instagram: sign-in, connect with signed state, webhook verification and signatures, comment-to-DM, Live comments, story replies and mentions, inbox starters, dedupe, AI and bot-question replies, owner takeover pause, hold, plan limits, customer isolation, Meta's deauthorize and data deletion callbacks.
