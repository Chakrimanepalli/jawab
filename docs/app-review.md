# Jawab: Meta App Review pack

Everything below can be pasted into the Meta app dashboard. Platform: **Website**, URL `https://jawab.c2cv.com`.

## App settings → Basic
- App icon (1024 × 1024): download `https://jawab.c2cv.com/icon-1024.png`
- Privacy policy URL: `https://jawab.c2cv.com/privacy.html`
- Terms of service URL: `https://jawab.c2cv.com/terms.html`
- User data deletion: Data deletion callback URL `https://jawab.c2cv.com/api/public/meta/delete` (instructions page: `https://jawab.c2cv.com/data-deletion`)
- Category: Business and pages
- Contact email: support.c2cv@gmail.com

## Use cases → Instagram API → API setup with Unified login
New Meta apps (like Pingback) only get Unified login. Jawab supports it when the Worker has `IG_CONFIG_ID` set.
- Configuration: "Instagram API (Unified Login)", its Configuration ID goes in the Worker variable `IG_CONFIG_ID`
- Redirect URL: `https://jawab.c2cv.com/ig/callback` (saved Dec 31)
- `IG_APP_ID` = the Meta app ID, `IG_APP_SECRET` = the Meta app secret (App settings → Basic)
- Facebook Login for Business → Settings: Deauthorize callback URL `https://jawab.c2cv.com/api/public/meta/deauth`, Data deletion request URL `https://jawab.c2cv.com/api/public/meta/delete`
- Webhooks: callback `https://jawab.c2cv.com/api/public/meta/webhook`, verify token = the `IG_VERIFY_TOKEN` you set on the Worker. Subscribe to: `comments`, `live_comments`, `messages`, `messaging_postbacks`.

## Permissions to request (Advanced Access)
With Unified login the names are `instagram_basic`, `instagram_manage_comments` and `instagram_manage_messages` (the texts below apply as written). With the older Instagram login they are the `instagram_business_*` names.

**instagram_business_basic**
Jawab reads the connected professional account's ID, username and profile picture so the owner can see which account is connected and so incoming webhook events can be matched to the right customer. Nothing else is read.

**instagram_business_manage_comments**
Jawab receives comment and Live comment webhooks on the owner's media. When a comment contains a keyword the owner set up (for example "LINK"), Jawab sends that commenter one private reply with the owner's message. On paid plans it can also post one public reply under the comment, worded by the owner (for example "Sent you a DM!"). Each comment is answered at most once, and the owner's own comments are ignored.

**instagram_business_manage_messages**
Jawab replies to DMs, story replies and story mentions sent to the owner's account: a DM that exactly matches a keyword gets the owner's message; other DMs get a short AI reply written only from facts the owner entered; a story mention can get a set thank-you. It also sets up to 4 inbox starters (ice breakers) and answers when one is tapped. Asked whether it is a bot, it always says it is automated. When the owner replies in a chat by hand, Jawab stays out of that chat for 12 hours. Replies are only sent inside the 24-hour window after the person messaged.

## Step-by-step instructions for the reviewer
1. Open `https://jawab.c2cv.com/app#/signup` and create an account (any email and an 8+ character password), or log in with the test account given below.
2. Go to **Instagram** in the left menu and press **Connect Instagram**. Log in with your Instagram test professional account and allow the requested permissions. You return to Jawab and see the account connected.
3. Go to **Keyword rules** → **+ New rule**. Keyword `link`, DM `Here is the link: https://c2cv.com`. Save.
4. Back on **Instagram**, type a fact in "Facts for AI replies" (for example `Open 10am to 7pm. Delivery in 3 days.`), press **Save**, then press **Switch bot on**.
5. From a second Instagram account, comment `link please` on any post of the connected account. Within seconds that account receives the DM. The **Activity** page shows the comment and the DM sent.
6. From the second account, send the connected account a DM: `what time do you open?`. An AI reply arrives using the fact from step 4. Send `are you a bot?` and the reply says it is automated.
7. In **Inbox starters**, add `What are your prices?` with an answer and press **Save inbox starters**. Open a new chat with the connected account from the second account, tap the question, and the answer arrives.
8. To remove data: **Disconnect** on the Instagram page, or **Settings → Delete account**, or remove the app in Instagram → Settings → Apps and websites.

## Screen recording script (one video can cover both permissions)
1. Log in to Jawab (show the URL bar).
2. Press Connect Instagram, show the Instagram login and permission screen, allow, return to Jawab.
3. Create the `link` rule and switch the bot on.
4. On a phone or second browser, comment `link` from another account, then show the DM arriving and the Activity page row.
5. Send a DM, show the AI reply; ask "are you a bot?", show the automated answer.
6. Set an inbox starter, tap it from the other account, show the answer.
7. Show Disconnect.

## Test account for reviewers
Create a Jawab account for reviewers before submitting (for example a separate email you own) and give its email and password in the review form. Do not give your personal Instagram login.

## Before submitting
- Set `BOT_LIVE` to `1` on the Worker so DMs are really sent during review.
- The Meta app must have business verification done to get Advanced Access for other people's accounts.
