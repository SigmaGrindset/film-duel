# Film Duel

A personal film app for one person, made for a phone. You sort the films you have seen as Meh, Liked or Loved, then duel them two at a time to find your favourites. From your favourites it suggests what to watch next, and it keeps a watchlist and a ranking of your films. The IMDb rating shows on suggestions, on the watchlist and in the ranking, but never while you sort or duel, so it doesn't sway you.

It starts with the films in `data/watched-films.csv` (title, year, IMDb ID). Replace the list with your own before you go online.

## Try it on a computer

Needs Node 22.

```sh
npm install
npm run try
```

Open the address it prints. It builds the app, starts a database inside Node, loads the films and logs you in as a made-up owner, so there is nothing else to install and no Google login to set up.

- With no settings it uses fake films.
- For real film data, create a TMDB API read token and put `TMDB_TOKEN=your-token` in `.env.local`.

## Checks

```sh
npm test            # unit tests
npm run e2e         # builds the app and runs the browser tests on a phone-sized screen
npm run lint
npm run typecheck
```

The tests need no database or services of their own: the database runs inside Node, and TMDB, IMDb and Google are faked. Browser tests need Playwright's Chromium (`npx playwright install chromium`).

## Put it online

1. Create a Postgres database, for example a free one on [Neon](https://neon.tech), and copy its connection string. Create it in Frankfurt (eu-central-1): the app runs there (`fra1` in `vercel.json`) and every request asks the database several things, so a database far away makes every tap slow.
2. Create a Google login client (Google Cloud console, OAuth client for a web application). Its redirect address is `{BETTER_AUTH_URL}/api/auth/callback/google`, with your app's own address in place of `{BETTER_AUTH_URL}`.
3. Create a project on [Vercel](https://vercel.com) from your fork of this repository and set these in its settings:

   | Setting | What it is |
   | --- | --- |
   | `DATABASE_URL` | The Postgres connection string. |
   | `OWNER_EMAIL` | The Google account that may use the app. Anyone else sees "Not invited yet". |
   | `BETTER_AUTH_SECRET` | A long random text that signs the login cookies. |
   | `BETTER_AUTH_URL` | The app's own address, such as `https://your-app.vercel.app`, without a slash at the end. |
   | `GOOGLE_CLIENT_ID` | The Google login client's ID. |
   | `GOOGLE_CLIENT_SECRET` | The Google login client's secret. |
   | `TMDB_TOKEN` | Your TMDB API read token. |

   Set them for Production only, so that previews never hold the live database's address.

4. Deploy to production.

Every production deploy first runs `scripts/setup-online.ts`. It stops the deploy, and so keeps the old version online, when a setting is missing or has spaces or line breaks around its value. Otherwise it creates the tables if they are not there (it is safe to run again), adds the films of the list to your library, and prints the films TMDB cannot find. Other deploys, such as previews, leave the database alone.

A daily job (`vercel.json`, 05:00 UTC) updates the IMDb ratings, fetches what the suggestions need, deletes films nothing points to and refreshes film details older than 90 days.

## Install it on an Android phone

Open the app in Chrome, log in, open the menu and choose **Install app** (or **Add to Home screen**). It then opens like any other app. Without a connection it shows a short offline page, and duel answers you gave are kept on the phone and sent when you are back online.

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB.

Information courtesy of IMDb (https://www.imdb.com). Used with permission.
