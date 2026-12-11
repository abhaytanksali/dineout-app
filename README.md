# Dine-out picker

A home screen web app that picks three veg-first places for one outing. All scoring runs on the phone in plain JavaScript. No AI, no tokens, no analytics, no server of your own.

## Put it online for free (about 10 minutes, once)

Option A, GitHub Pages:
1. Sign in to github.com and create a new public repository, for example `dineout`.
2. Upload every file in this folder (Add file, then Upload files), and commit.
3. Settings, then Pages: Source "Deploy from a branch", branch `main`, folder `/ (root)`, Save.
4. After a minute the app is at `https://<your-username>.github.io/dineout/`.

Option B, Netlify Drop: open app.netlify.com/drop and drag this folder onto the page. It gives you a link at once (sign in to keep it).

## Add it to the iPhone

Open the link in Safari, tap Share, then Add to Home Screen. Use it only from the icon: the Home Screen copy keeps its own storage, and iOS does not clear it after 7 days the way it does for Safari tabs.

## Google key (optional, for ratings, reviews and hours)

Without a key the app uses free OpenStreetMap data, which has veg tags and some opening hours but no ratings.

1. console.cloud.google.com: create a project and a billing account (India billing gets the India free allowance: 35,000 Pro and 7,000 Enterprise searches a month).
2. Enable "Maps JavaScript API" and "Places API (New)".
3. Credentials, then Create credentials, API key. Restrict it:
   - Application restriction: Websites, add `https://<your-username>.github.io/*`
   - API restriction: Maps JavaScript API and Places API (New) only
4. Quotas: set a daily cap on Places API (New) Text Search, for example 300 a day, so a copied key cannot run up a bill.
5. Paste the key in the app's Settings. It is stored only on that phone.

Anyone you share the link with adds their own key, or uses the free OpenStreetMap mode.

## What leaves the phone

- To Google: the search words (like "pure vegetarian restaurant"), a map point and radius, your key, your IP address.
- To OpenStreetMap: a map point and radius, your IP address.
- Nothing else. Your lists, verdicts, budget, occasion and group never leave the phone. The page's content security policy blocks every other host.

## Backup

My places, then Export backup. Save the file to Files or iCloud Drive. Import restores it on a new phone.

## Files

- `index.html`: screens and styles
- `engine.js`: the rules and the 100 point score, ported from the dine-out skill
- `app.js`: storage on the device, the two searches, the tracker, backup
- `sw.js`, `manifest.webmanifest`, icons: home screen install and offline shell
