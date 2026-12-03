# Sixfold: daily web game

A phone-first version of Ninefold. The board is 3 squares wide and 2 tall, everyone gets the same 8 cards and places 6, and cards are placed, swapped and sent back by dragging, and a tap turns a card a quarter (press and hold a placed card to see its sums; keyboard players use Enter and R). Scoring is unchanged: a card is worth the sum of its + numbers, and when two numbers touch, both cards get both (+ adds, × multiplies). A card on its own color scores double. Each player has 3 minutes and one round a day. New players get a short guided tutorial, which includes a turn, and unlimited practice boards. When the round ends, players see their stars, rank, the leaderboard and the solver's best board, and can add a name to the leaderboard.

Sixfold is a separate project from Ninefold. Give it its own Google Sheet, its own Apps Script deployment and its own GitHub Pages repository. A placement is saved as 6 entries like `"c3:1"` (card c3, turned once clockwise), so Ninefold's backend can't score Sixfold boards.

- **`site/`** is the website. Put it on GitHub Pages.
- **`apps-script/Code.gs`** is the backend. Paste it into a Google Sheet's Apps Script.

The site works without the backend in **demo mode**: you can play, but scores stay on your own device. Set up the Sheet first if you want a shared leaderboard.

## 1. Set up the Google Sheet backend (about 5 minutes)

1. Go to [sheets.new](https://sheets.new) and name the sheet "Sixfold scores".
2. Open **Extensions ▸ Apps Script**.
3. Delete the starter code, paste in everything from `apps-script/Code.gs`, and click **Save**.
4. Choose **setup** in the function dropdown, then click **Run**. Google will ask for permission; click through and allow it. The script only touches this one sheet. A **Plays** tab appears in the sheet.
5. Click **Deploy ▸ New deployment**, click the gear icon, and choose **Web app**:
   - **Execute as:** Me
   - **Who has access:** Anyone
6. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.
7. Paste that URL into a browser. You should see something like `{"ok":true,"app":"Sixfold","puzzle":1,...}`.

## 2. Connect the site

Open `site/config.js` and paste the URL between the quotes:

```js
window.SIXFOLD_CONFIG = { apiUrl: 'https://script.google.com/macros/s/XXXX/exec' };
```

## 3. Publish on GitHub Pages

The repository ([DwyerGameDesign/SixFold](https://github.com/DwyerGameDesign/SixFold)) holds the whole project, and `.github/workflows/pages.yml` publishes just the `site/` folder.

1. In the repository, open **Settings ▸ Pages**. Under **Source**, choose **GitHub Actions**. You only do this once.
2. Every push to `main` now redeploys the game. Watch it under the **Actions** tab. To redeploy without a change, open **Actions ▸ Deploy to GitHub Pages ▸ Run workflow**.
3. After a minute the game is live at `https://dwyergamedesign.github.io/SixFold/`.

## How it works

- **Daily puzzle.** `LAUNCH` in `site/engine.js` is puzzle #1 (currently 2026-12-01). Each day's number seeds the deal, so every player gets the same cards. Days roll over at midnight New York time; change `TZ` to use a different time zone.
- **The clock.** When a player presses Start, the server records the time. A board submitted more than 3:00 (plus 5 seconds of grace) later isn't accepted. If a player leaves mid-round, their last saved board is scored once their time runs out.
- **Cheating protection.** The server rescores every board itself and ignores any score the page reports.
- **Once a day.** Each browser gets a random ID, and the server allows one round per ID per day. Someone determined could replay by clearing their browser data or opening a private window. Stopping that would need sign-ins.
- **Stars.** Stars are set by `STAR_AT` in `site/app.js`, as shares of the solver's best board. They're shown to the player only and don't affect ranking.
- **Link previews.** Social link previews need an absolute image URL. Once you know the site's address, add `<meta property="og:image" content="https://...">` to `index.html`.
- **The Sheet.** Each round is one row in **Plays**: name, start time, board, score and time used. You can delete a row to let that player replay. Don't edit the column headers.

## Changing things later

- **Rules or code:** edit `site/engine.js` or `site/api-core.js`, then run `./build.sh` to regenerate `apps-script/Code.gs`. Paste the new Code.gs into Apps Script, then go to **Deploy ▸ Manage deployments ▸ Edit (pencil) ▸ Version: New version ▸ Deploy**. This keeps the same URL. Rule changes go live for everyone at once, so make them between days.
- **Clock length:** change `ROUND_MS` in `engine.js`. Also update the "3:00" and "3 minutes" text in `index.html` and `app.js`.
- **Capacity:** Apps Script handles a few hundred players a day comfortably. Each request takes 1–3 seconds, but that only affects Start and Submit, not play.
