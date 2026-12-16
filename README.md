# Task Tracker with Todo 🧑

A task tracker with timesheet reminders, client tickets, team task assignment and **Todo**, a talking 3D anime companion. See [PLAN.md](PLAN.md) for the full feature plan.

It comes in three forms:

| | What it is | Data |
|---|---|---|
| **Windows app** | Electron app; Todo lives on your desktop | On the PC, or the team's data after signing in to the team server (Settings → Team server) |
| **Web app** | `server/` serves the tracker to any browser, with Todo in the corner | Shared team database on the server |
| **Phone app** | The web app installed to the home screen (Android: browser menu → *Install app*; iPhone: Share → *Add to Home Screen*) | Same as the web app |

## Team server (web + phone)

```powershell
npm install
npm run server
```

Open http://localhost:8080 and sign in as **admin** with password **Admin**. You must choose a new password straight away.

- **Only the administrator** can add users and assign roles (sidebar → *Users & roles*). Every other user name must be an email address. New users get a temporary password and choose their own at first sign-in.
- **Roles**: *Member* sees their own tasks, tasks given to them and tasks they give to others. *Manager* also sees and edits every task. *Administrator* can do everything plus manage users.
- **Assigning work**: in a task's details choose *Assigned to*, give each subtask its own person, or type `>ravi` in quick add (`Check Payex errors every mon wed fri 10am >ravi`). In the subtask box, `Pull settlement report >meera`.
- People get a notification (and Todo tells them) when they are given a task or subtask, and the creator is told when it is finished. Views: *Assigned to me* and *Team*.
- Todo understands team questions too: "what's assigned to me", "what is ravi working on", "add Check logs >ravi tomorrow".

Settings (environment variables): `PORT` (default 8080), `DATA_DIR` (default `./data`, holds `tracker.db`), `TZ` (time zone used for reminder times, e.g. `Asia/Kolkata`), `COOKIE_SECURE=true` when served over https. Needs Node.js 22.13 or newer (it uses Node's built-in SQLite).

### Windows app with the team server

In the Windows app open **Settings → 👥 Team server**, enter the server address, your email and password, and sign in (first time: choose your own password). The app then shows the team's tasks, Assigned to me, Team and (for the admin) Users & roles, and Todo on the desktop announces assignments and the server's reminders. The tasks saved on the PC are kept and come back when you disconnect (sidebar ⏻ or Settings → Account → Disconnect).

- The session is stored encrypted with Windows' own protection; your password is never saved.
- Plain `http://` addresses are only accepted for this PC or a private network; use `https://` for anything on the internet.
- If the server can't be reached, the app shows the last copy of the team's tasks; changes need a connection.

### Privacy, roles and dashboards

- **Members** see only their own work: their tasks, tasks given to them, and tasks they give to others. On a shared task they only see their own subtasks. Of other people they see just the name (to assign work), never emails, roles, teams, tasks or time. Todo answers the same way.
- **Managers** see, edit and get the **📈 Dashboard** for the people in their **team** (set by an administrator in Users & roles). A manager with no team looks after everyone.
- **Administrators** manage users and roles. There can be several; there is always at least one, and nobody can remove their own administrator rights or delete themselves.
- **Roles**: Administrator, Manager and Member are built in. Administrators can add their own roles (for example *Team lead* or *HR admin*) and choose what each can do: *Manage users and roles*, *See the team's work* (with dashboards), and *Everyone, not just their team*.
- **Deleting a user** removes their sign-in and personal data. Tasks they created move to the administrator who deleted them; work given to them goes back to its creator. To keep their history, switch them off instead.
- **Dashboard**: Overview (open, overdue, finished, time logged, on-time rate, tasks finished per day, open work by person), People, Teams and Tasks, for the last 7, 30 or 90 days. Click a person to see their open tasks; click column titles to sort.

## Put it online (GitHub + hosting)

GitHub stores the code; GitHub Pages alone cannot run the server (it only hosts static files), so the server needs a host:

1. Push this folder to a **private** GitHub repository.
2. On [Render](https://render.com): *New → Blueprint*, pick the repository. It uses `render.yaml` and the `Dockerfile`, asks for your `TZ`, and gives you an https address. Keep the disk: without it the database is wiped on every deploy.
3. Open the address, sign in as `admin` / `Admin`, set a new password **immediately**, then add your users.

Any other Docker host works the same way (`docker build -t task-tracker .` then `docker run -p 8080:8080 -v tt-data:/data -e TZ=Asia/Kolkata task-tracker`). Back up the `/data` folder.

## Windows app

```powershell
npm install
npm start
```

`npm install` downloads the Electron runtime from GitHub. If that download is blocked on your network (error `403` from `release-assets.githubusercontent.com`), run `npm install` on a network that allows it, or point `ELECTRON_MIRROR` at your company's internal mirror.

## Build the Windows installer

```powershell
npm run dist
```

The installer is written to `dist\`.

## Self-test

```powershell
npm run selftest
```

Starts the app with demo data in a temporary folder, fires a timesheet reminder, saves screenshots of every view to `%TEMP%\tt-shots`, prints any console errors, and quits.

## Preview the windows in a browser (no Electron needed)

```powershell
node tools/dev-server.js
```

Then open http://127.0.0.1:5173/renderer/tracker/index.html (tracker) or http://127.0.0.1:5173/renderer/companion/index.html (Todo). The browser preview uses an in-memory stand-in for the desktop features (`renderer/shared/devmock.js`), so nothing is saved.

## Where things are

| Path | What |
|---|---|
| `main/main.js` | Windows, tray, Windows notifications with buttons, hotkey, IPC |
| `main/scheduler.js` | Task, timesheet (daily/weekly), morning summary and streak reminders |
| `main/actions.js` | All data changes, XP/levels/badges, recurring tasks, undo |
| `main/ai.js` | Optional Claude chat (your own API key, stored encrypted) |
| `renderer/tracker/` | Main tracker window |
| `renderer/companion/` | Todo: 3D avatar (built-in or your `.vrm`), voice, lip sync, chat |
| `renderer/quickadd/` | `Ctrl+Shift+Space` quick-add popup |
| `renderer/shared/parse.js` | Quick-add language: `every mon wed fri 10am`, `tomorrow 6pm`, `!high`, `#tag` |

## Client tickets

Link any task to a client's ticket: number, system, status, link and description.

- Quick add: `INC0012345 Fix login @Acme tomorrow 5pm !high`. ServiceNow-style numbers (`INC…`, `REQ…`, `RITM…`), Jira-style keys (`PAY-882`) and `ticket 4521` are recognised; `@Acme` picks the system.
- **Client tickets** view: a form for ticket number + description, open tickets grouped by client.
- **Settings → Client ticketing systems**: add a link template such as `https://acme.service-now.com/...number={id}` so each ticket chip opens the ticket in your browser.
- Ticket numbers show in reminders, the timesheet log and summaries, search, and Todo's chat ("my tickets", "ticket INC0012345", "log 1h on INC0012345").

- **Resolve by (SLA)**: set it in the ticket box of a task. The chip counts down (⏳ fine, ⚠️ under 4 hours, 🔥 under 1 hour, 🚨 breached), Todo warns you in time, and the Tickets view lists the most urgent first.

## Team life and daily extras

- **Kudos 👏**: on the Team page, *Finished this week* lists what teammates finished; tap 👏 to say great job. Todo tells them, and 5 kudos earn the *Appreciated* badge.
- **Weekly recap**: the Timesheet page shows your week (finished, on time, time logged, streak, busiest day, where the time went). *Copy and submit weekly timesheet* copies the recap, opens your timesheet link and marks it done. Todo reminds you an hour before the weekly timesheet time.
- **Stand-up card** (workday mornings): yesterday, today and blockers, filled in from your tasks. Posting copies it for your team chat, and managers see everyone's under *Dashboard → Stand-ups*.
- **Mood check-in**: one private tap each morning. Managers only see *Dashboard → Mood*: a day's team average, shown only when at least 3 people answered. Nobody sees anyone else's answer.
- **Focus room 🎧**: when you start a focus timer, teammates see you are focusing (name and picture only; switch it off in My profile) and can *Join them*.
- **Team challenges 🏁**: managers start one under *Dashboard → Challenges* (finish N tasks, clear all overdue, or update timesheets every workday). Progress shows on everyone's Today page; a win gives everyone +50 XP and the *Team Player* badge.
- **Todo's wardrobe 👗** (Badges page): outfits unlock with levels, streaks and badges, and seasonal ones (festive hat in December, marigold garland for Diwali, New Year hat) appear by themselves. Pick one or leave it on Automatic.
- **💡 Suggestions** page:
  - *Smart tips* from your habits, e.g. "You always move *Check Payex* from Monday to Tuesday. Make it Tuesday?" with one-tap Apply.
  - *From your calendar*: paste your calendar's private ICS link (Outlook: Settings → Calendar → Shared calendars → Publish; Google: Settings → your calendar → Secret address in iCal format). Meetings appear in the Week planner, and Todo suggests tasks such as "Prepare for steering committee" or "Submit GST return". Nothing is added until you press Add. Only `https`/`webcal` links to public addresses are read.
  - *From an email*: paste an email and Todo picks out what you're asked to do, with dates, ticket numbers and urgency. It is read on your device only and never saved or sent anywhere.
- Switch the mood check-in, stand-up card and calendar link on or off in **Settings → Daily extras**.

Your data is saved in `%APPDATA%\Task Tracker\tasks.json`. Use **Settings → Backup** to export it.
