# Study Dashboard

A study dashboard for **university** and **Alimiyyah** in one place. It's an installable Progressive Web App that works offline, with optional sync through your own private GitHub repo.

- **Home**: term progress ("Week 7 of 12") for uni and for the Alimiyyah year, projected degree, Alimiyyah average, what's due, the next exam, today's classes, and kutub progress.
- **Timetable**: a weekly grid on desktop and a day view on phones. Uni and Alimiyyah classes appear together, and clashes are outlined in red.
- **To-do**: Today / Upcoming / All / Done, split into University, Alimiyyah, Career and Life, with types, descriptions, priorities, subtasks, quick add (`Read ch 4 tomorrow 5pm p1 #EC2015 @reading`) and reminders. The app can't alert you while it's closed, so reminders can be added to your phone's calendar.
- **Deadlines**: overdue / today / this week / later, checklists inside each deadline, links, and **Moodle calendar import**.
- **Grades**: UK percentages with First / 2:1 / 2:2 / Third, credit-weighted year averages, year weightings for the degree projection, and "you need X% on the rest for a First". Alimiyyah marks show as raw score and percentage (42/50 · 84%).
- **Revision**: exam countdowns, topic and memorisation checklists, kutub (book) progress, and flashcards with spaced repetition. Arabic text displays right-to-left.
- **All / Uni / Alimiyyah** switch on every page.
- **Calendar export** (`.ics`): weekly repeating classes, deadlines and exams, with a reminder the day before.
- **Themes**: dark or pure black, plus a choice of accent colour.

No build step, no frameworks, no tracking. It's plain HTML, CSS and JavaScript.

## Files

```
index.html             app shell
manifest.webmanifest   PWA manifest (name, icons, shortcuts)
sw.js                  service worker (offline + fast updates)
css/styles.css         all styling
js/app.js              views, forms, actions
js/store.js            data model, local storage, merge logic for sync
js/sync.js             GitHub sync (data.json + PROGRESS.md)
js/grades.js           grade maths (UK classification, Alimiyyah averages)
js/ics.js              calendar export + Moodle .ics import
js/todo.js             to-do logic (quick add, reminders)
js/todo-view.js        to-do page and forms
js/progress.js         builds PROGRESS.md
js/ui.js, js/util.js   UI helpers
icons/                 app icons (SVG + PNG, including maskable and Apple touch icon)
```

## Your starting data

Your real data now lives in the private `study-data` repo (`data.json`), and every device syncs from there. `.gitignore` keeps the local `private/` folder **out of this public repo**, so never upload it.

`private/restore-settings.json` holds only your settings: term dates, year weightings and Alimiyyah dates. If they ever get lost, import it with **Settings → Backup → Import backup → Merge**. It contains no modules, so it can't create duplicates. For a full backup, use **Settings → Backup → Export backup**.

Settings sync field by field: a setting you change on one device wins over an older value on another, and a new device's untouched defaults never overwrite real values.

## Deploy to GitHub Pages

You need two repos: a **public** one for the app (free GitHub Pages needs a public repo) and a **private** one for your data.

1. **Create the app repo.** On github.com: **New repository**, name it e.g. `study-dashboard`, set it to Public, and create it.
2. **Upload the files.** Either:
   - **Website:** on the new repo, click **uploading an existing file**, drag in *everything in this folder* (including the `css`, `js` and `icons` folders), and commit. Or:
   - **Git:**
     ```powershell
     git init
     git add .
     git commit -m "Study Dashboard"
     git branch -M main
     git remote add origin https://github.com/YOUR-USERNAME/study-dashboard.git
     git push -u origin main
     ```
3. **Turn on Pages.** In the repo: **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, pick `main` and `/ (root)`, and save.
4. After a minute your app is live at `https://YOUR-USERNAME.github.io/study-dashboard/`.
5. **Install it.** Open that link:
   - **Android / Chrome / Edge:** menu → *Install app* (or use **Settings → Install** inside the app).
   - **iPhone / iPad:** open the link in Safari, tap **Share**, then **Add to Home Screen**.
   - **Windows / Mac:** the install icon in the address bar.

Updates: push or upload changed files and the app picks them up next time it's opened online. When you change files, bump `VERSION` in `sw.js` so the offline cache refreshes too.

## Set up sync (phone ↔ laptop)

1. Create a second repo, **`study-data`**, set to **Private**. Tick **Add a README** so it isn't empty.
2. Create a token: <https://github.com/settings/personal-access-tokens/new>
   - *Repository access:* **Only select repositories** → `study-data`
   - *Permissions → Repository permissions → Contents:* **Read and write**
   - Pick an expiry (you'll need to make a new token when it expires).
3. In the app go to **Settings → GitHub sync**, enter your username, `study-data`, and the token, then press **Connect & sync**.
4. Do the same on each device. Each device keeps a full offline copy. Changes sync a few seconds after you make them, when you reopen the app, and when you come back online.

Your repo will contain:
- `data.json`: everything the app stores.
- `PROGRESS.md`: a readable summary (projected degree, module marks, kutub progress, upcoming deadlines and exams) you can view on github.com.

**How conflicts work:** every item (module, deadline, class…) is merged separately and the most recent edit wins. Deletions sync too. If you edit the *same* item on two devices while both are offline, the later edit wins.

**Security notes:** the token is stored only in that device's browser storage and is never written to the repo. Anyone with access to your unlocked device could use it, so give it access to the `study-data` repo only and set an expiry. Keep `study-data` private.

## Moodle

The app can't read Moodle live: Moodle sites don't allow other websites to fetch their data. Instead:

- **Calendar import:** in Moodle open **Calendar → Import or export calendars → Export calendar**, choose *All events* and a time range, and press **Export**. Then in the app use **Deadlines → Moodle import** (or Settings → Moodle) and pick the downloaded `.ics` file. Re-import whenever you like: deadlines update, and your ticks, checklists and notes are kept. "Opens" events are skipped.
- Give each module the same code as its Moodle course short name so imported deadlines link to the right module.

## Run locally

Any static file server works, e.g.:

```powershell
python -m http.server 8765
```

Then open <http://localhost:8765>. The service worker needs `http://localhost` or HTTPS; opening `index.html` directly as a file works, but without offline support.

## Dated lessons, attendance and update files

- A class can carry a list of set dates, so breaks and alternating weeks show correctly in Today, the timetable and the calendar export. Other classes repeat weekly within their term.
- Attendance (Grades → Alimiyyah) is your own record, kept per lesson day.
- **Settings → Import backup** also accepts `study-patch` files. They update existing subjects by name, list every change first, and are safe to import twice. Keep them in `private/`.
