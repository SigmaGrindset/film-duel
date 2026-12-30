# Film Duel: design for version one

A personal film app for one person, used mostly on an Android phone. It learns the owner's taste from quick duels between films they have seen, and turns all their favourites into one list of films to watch next.

Status: approved by the owner on 2026-12-29. The owner asked the writer to do the final review, and the fixes from it are included.

Items marked **(call)** were decided by the writer, not the owner. The owner can overrule any of them.

## Why

Today the owner opens IMDb, goes to a film they liked, scrolls "more like this", and repeats that film by film. This app does it for all favourites at once, puts the films that keep coming up at the top, and leaves out what they have seen.

They want something they will use often. That makes speed and low effort matter more than features.

## Goals

- Useful suggestions on day one, after about 10 minutes of sorting.
- Duels that are quick and enjoyable enough to do while waiting for a bus.
- A ranking and a taste profile that keep improving with use.
- A watchlist, and a one-tap way to turn a watched film into a duel film.
- The IMDb rating on every film, because the owner relies on it.
- Free to run.

## Not in version one

- Saving from TikTok. It comes next, as its own design.
- Tonight, Cinema and Film night audio.
- Friends' accounts.
- TV series.
- Changing anything while offline **(call)**.

## What would make this a failure

- A spoiler, or even a hint that a film has a twist or a great ending.
- Duels that feel like a chore, or lag between taps.
- Balkan films in the suggestions.
- Films already seen showing up as suggestions.
- A bill.

## Constraints

- **TMDB** supplies film data, posters and similar films. It is free for non-commercial use with credit. Its content must not be used with AI, so the app has no AI features that touch it. TMDB's site blocked automated reading of the full terms. When the owner creates their API key, check the storage and AI clauses. The design assumes stored data may need refreshing within six months.
- **IMDb** supplies ratings only, from its free daily file `title.ratings.tsv.gz` (about 9 MB) at `datasets.imdbws.com`. It is for personal, non-commercial use. The app is not public, stores only the ratings of films it knows, and never scrapes IMDb.
- **Vercel's free plan** allows scheduled jobs once a day and up to 300 seconds per function.
- **Neon's free plan** gives 1 GB of storage and sleeps when idle.
- Posters load straight from TMDB's image server. Vercel's image processing has a free limit and is not needed.
- The API key, login secrets and the owner's email address live in environment settings, never in the repository or in browser code.

## Approaches considered

1. **Next.js and Postgres (Neon) on Vercel. Picked by the owner.** One project for the app and server. Data is safe if the phone is lost, it works on a laptop, and TikTok saving and friends fit later. It needs a login, and the first open after a break can be slower.
2. **Everything on the phone, no server.** Simplest and fastest, but clearing browser data wipes the ranking, and IMDb ratings and TikTok saving need a server anyway.
3. **React with Supabase.** Login and database ready-made, but free projects pause after about a week without use.

## Screens

Four tabs: **Duel**, **For you**, **Watchlist**, **My films**. They are at the bottom of a phone and in a column at the side of a computer. The app opens on Duel **(call)**.

On every screen:

- The page is never wider than 720 pixels, and several films fit on one screen.
- An answered film leaves the list, and the next film's buttons are exactly where the pressed ones were, so nobody has to scroll or aim again.
- What just happened, with **Undo**, is said in the top row, never inside the list: for 8 seconds on a phone, where it covers the title, and until the next answer on a computer. Undo can be pressed again for the film before it.
- Where the IMDb rating shows, it is a link to the film's IMDb page. Unsorted films have the link without the rating.
- Dark at first, with a switch to light in the top row. Settings also has "Same as device". The choice is kept on each device.

### Quick sort

It takes the place of Duel until all 210 films are sorted or the owner chooses to start dueling.

- One film at a time, best known first **(call)**: poster, title, year. Buttons: **Meh**, **Liked**, **Loved**, and a small **Skip**. Undo goes back one film. On a keyboard: 1, 2, 3, S and Z.
- The IMDb rating and its link are left out here and in duels, so they do not sway the answer.
- Shows progress ("43/210") and a running count ("Loved: 34"). There is no target number: the owner finds it hard to separate favourites from films they really love, so Loved is for all of those, and duels find the top ones.
- Can be left and resumed at any point. Skipped films wait in My films as "Unsorted" and stay out of duels.
- Dueling unlocks at 10 sorted films, and suggestions at 5 loved films **(call)**.

What the taps mean:

| Tap | Meaning | Effect |
|---|---|---|
| Loved | "I want more films like this" | Drives suggestions, duels most |
| Liked | Good, not a favourite | Counts a little, can climb through duels |
| Meh | Forgettable to bad | No effect on suggestions, rarely duels |
| Skip | Don't remember it well enough | Out of duels until sorted |

### Duel

- Two posters with title and year. Tap the better one, or **Can't decide**. A small Undo reverses the last answer. On a keyboard: the left, right and down arrows, and Z.
- The next pair appears immediately. Load upcoming pairs and posters ahead, and save answers in the background with retries. Each answer has an ID made on the phone, so a retry never counts twice.
- There is no end point or daily quota **(call)**.

### For you

- A list of cards, best first, 20 at a time.
- Each card shows: poster, title, year, length, genres, IMDb rating, premise, and "Matches 6 favourites". Tapping that line shows the names. They stay hidden because a list of twist films is itself a hint. The card shows three lines of the premise, and **More** opens the rest and the button to hide it. Closed cards are all equally tall.
- Buttons: a large **+ Watchlist**, and smaller **Seen it** and **Not interested**.
- **Seen it** asks for Meh, Liked, Loved or Skip in place of the buttons, then the film joins the duels.
- **Not interested** hides the film for good. All three can be undone straight away, and hidden films can be restored from Settings.
- A minimum IMDb rating, 7.0 by default because the owner almost never picks a film below that. Settings can change it or turn it off, for example for a night of bad films with friends. While it is on, films without a rating are hidden too.
- The order refreshes when the tab is opened, when it is pulled down, or with a button for a mouse, not while scrolling.

### Watchlist

- Newest first, with a switch to sort by best match **(call)**. Same film details as For you, except that a film no favourite points to has no match line.
- **Watched** asks for the same tap as Seen it, then moves the film into the duels. **Remove** takes it off the list, and it may be suggested again.
- **Add a film**: search by title, pick from results showing poster and year, then choose Watchlist or Seen it. The same search is available from My films. TikTok saving will reuse it.

### My films

- **Ranking:** every sorted film in order. Tapping a film allows changing its Meh/Liked/Loved answer, or one of two ways to take it out **(call)**:
  - **Don't rank it:** still counts as seen, so it is never suggested. It leaves the ranking and duels, and its past duels are ignored. It can be restored from Settings.
  - **I haven't seen it:** no longer counts as seen, its past duels are ignored, and it may be suggested again.
- **Taste (call):** the genres, decades and directors the owner ranks above their own average, in plain sentences such as "You rank Denis Villeneuve's films well above your average (5 films)". Only groups with at least 3 sorted films count. In version one it is for reading. Suggestions learn from the ranking itself.
- **Unsorted:** films that were skipped or not reached yet, ready to sort, with a button to continue the quick sort.

### Settings

Dark or light, the minimum rating, hidden and unranked films (both can be restored), log out, and the credits TMDB and IMDb require.

## How it works

### Ranking

- Every film starts with a score from its tap: Loved 1600, Liked 1400, Meh 1200.
- Each duel changes both scores using the standard Elo method, with larger changes for a film's first 10 duels. **Can't decide** counts as a draw **(call)**.
- Every duel is kept. Scores are recalculated from the taps and duel history, so undo and changed taps always give a correct result.
- **A favourite** is any Loved film, unless it scores below the middle Liked film, plus any Liked film that scores above the middle Loved film. A fixed score would not work: Loved films mostly duel each other, so good films would drop out just for losing to better ones.

Choosing pairs:

- About 70% between two favourites, 25% involving a Liked film, and 5% anything, including Meh.
- Prefer films with few duels, and pairs with close scores.
- Do not repeat a pair within the last 200 duels, unless there are too few films to avoid it.

### Suggestions

Agreed with the owner on 2026-12-29, after they judged two lists of 50 films.

- For each favourite and Liked film, fetch the first two pages of TMDB's recommendations and everything its directors have directed, and store both. Refresh them monthly.
- A film points to the films TMDB recommends for it, with strength 1, and to its director's other films, with strength 2. With several directors the 2 is split evenly, so a film by one of two directors gets 1. A film can be pointed to both ways.
- A candidate's points are the sum of strength times weight over the films that point to it. The weight is from 1 for the lowest-ranked favourite up to 3 for the highest (equal scores get equal weight, so before any duels they all count 2), and 0.25 for Liked films that are not favourites.
- "Matches N favourites" counts favourites only.
- Multiply the points by a rating factor, `1.5 ** (pulled - 7)`. `pulled` is the IMDb rating pulled towards 6.0 as if 25,000 more people had voted 6.0, so a high rating from few votes counts little. No rating counts as 6.0 and shows as "No IMDb rating yet".
- Multiply by a factor for how well known the film is, `log10(votes / 1000) / 3`, kept between 0.1 and 1. It reaches 1 at a million votes. The owner mostly watches well-known films: 204 of the 210 have over 100,000 votes.
- Build the list from the top. Each film already in the list by the same director multiplies a film's score by 0.7, so one director cannot fill the list.
- Leave out: anything seen (including films not sorted yet), on the watchlist, hidden, unreleased, marked adult, shorter than 60 minutes, or Balkan.
- **Balkan** means the original language is Croatian, Serbian, Bosnian, Montenegrin, Serbo-Croatian, Slovenian, Macedonian, Albanian, Bulgarian, Romanian or Greek. The filming country is ignored, since Hollywood shoots there. It applies to suggestions only: a film the owner searches for by name can still be added **(call)**.
- Scoring runs on stored data, so new duels change the list without new TMDB requests.
- TMDB's lists do not include length or IMDb ID. Those need one request per film, so fetch them only for the top 200 candidates. To pick those, use the same formula with TMDB's own rating and its vote count times 30, because IMDb's are not known yet. TMDB's rating is used for nothing else and is never shown.
- How this was tested: part of the watched films rated 7.0 or higher were hidden, and 60 others used as favourites. Of the top 10 suggestions, 78% were hidden films the owner had watched. The first version of the scoring reached 16%.
- Missing data is fetched when For you is opened, not on every tap. What is already stored shows at once. The very first time, the tab says it is finding films, for some seconds.

### Premise and spoilers

- Show TMDB's English description cut to its first two sentences, or only the first if two run past about 240 characters. Never rewrite it.
- Drop any sentence that contains a hint or praise word: twist, secret, shocking, unexpected, ending, truth, reveal, "not what it seems", masterpiece, and similar. Keep the list in one place so it is easy to extend.
- If the first sentence is dropped, show no premise. Genre, year and length remain.
- **Hide this description** on every premise removes it for that film permanently.
- Never show TMDB's taglines, keywords, reviews or full descriptions anywhere.

### IMDb ratings

- TMDB gives each film's IMDb ID. A daily job reads the ratings file as a stream and updates only the films the app knows.
- The same job runs right after new films are stored, so a new film gets its rating within seconds, not the next day.
- The daily job also refetches TMDB data older than 90 days, a part each day, so nothing gets stale or is kept too long.
- If the download fails, keep the old ratings and try again the next day.

### First films

[The film list](../../../data/watched-films.csv) holds all 210 films with their IMDb IDs, checked against IMDb's data. Look them up in TMDB by IMDb ID, not by title. *Obsession* is the 2025 horror film, confirmed by the owner. Setup must report any film TMDB cannot find. Running it twice must not add duplicates, reset answers, or bring back films the owner took out.

### Login and data

- Google login through Better Auth, open only to the owner's address, as in the owner's tracker project (`D:\Antonio\dnd\tracker`). Stay logged in for 90 days after last use.
- Every page and request needs the login, except the login itself. The daily job has no public address: only Vercel's scheduler can start it.
- Taps, duels, watchlist and hidden films belong to a user. Film data is shared. This leaves room for friends later.

### When something fails

- **TMDB is down:** everything stored keeps working. Search says it is unavailable.
- **No connection:** the app opens and says it is offline. Duel answers already tapped are sent when the connection returns.
- **Database waking up:** show the app's frame at once with a loading state.

## Build order

1. **Test suggestion quality first.** With a TMDB key and the favourites named by the owner (or, without them, the listed films rated 8.0 or higher on IMDb), print the top 50 suggestions and show them to the owner. If they are poor, adjust the scoring before building screens.
2. Login, database and the 210 films.
3. Quick sort, duels and ranking.
4. Suggestions, IMDb ratings and premises.
5. Watchlist, search and My films.
6. Install on the phone (PWA) and put it online.

Show the owner the first working screens before polishing the look.

## Needed from the owner

- A free TMDB account and API key, before step 1.
- A Google login client, and free Neon and Vercel projects, before step 6. Until then the app runs on this computer with a throwaway database and a test login.

## How to tell it works

- Automated tests cover ranking (including undo), pair choice, suggestion scoring and exclusions, the premise filter, and access without login.
- A browser test at phone size covers sort, duel, suggestion, watchlist, watched, and back into duels.
- The owner installs it on their phone and finishes a sort without help.

## Left to the builder

Exact visual design (dark, led by posters, comfortable with one thumb), code structure, table layout, the Elo step sizes, how the daily job is scheduled, and library choices beyond Next.js, Postgres and Better Auth. The tracker project is a good reference for conventions.

## Later

1. Save from TikTok through Android's Share menu. One test showed that TikTok's official lookup returned no caption while the video page contained it. That was from a home connection, and Vercel may be blocked.
2. Import of old TikTok Favorites.
3. Tonight, with short duels for friends.
4. Cinema. CineStar's film pages are readable and include the original title. Showtimes are not confirmed.
5. Film night audio, after trying existing tools.
