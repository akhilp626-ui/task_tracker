# Task Tracker: Full Plan
*A Windows task tracker with a talking desktop companion named **Todo** 🧑*

---

## 1. Vision
A beautiful, fast Windows app that makes getting things done feel fun. Tasks, reminders and progress are all in one place. **Todo**, an animated person on your desktop, talks to you out loud, reminds you about tasks, celebrates your wins and chats with you.

---

## 2. Tech Stack
| Part | Choice | Why |
|---|---|---|
| App shell | **Electron** | A real Windows app built with web tech, with well-supported transparent windows for Todo |
| UI | HTML, CSS, vanilla JavaScript | Fast, lightweight, no heavy framework |
| Storage | Local JSON file in the user's AppData | Works offline, private, easy to back up |
| Notifications | Native Windows toasts | Appear in the Windows Notification Center, with action buttons |
| Todo avatar | **3D anime avatar (VRM)** rendered with **three.js** and **@pixiv/three-vrm** | The standard format for anime avatars, with built-in facial expressions, lip shapes, blinking and eye tracking |
| Avatar creation | **VRoid Studio** (free) | Design your own Todo and export it as a `.vrm` file |
| Body animations | VRM Animation (`.vrma`) clips, plus Mixamo clips retargeted to VRM | Wave, talk, idle, dance, walk and more |
| Voice | Windows built-in text-to-speech | Offline, free, word events drive lip sync |
| Chat | Built-in command parser, plus optional Claude API | Works offline, smarter when an AI key is added |
| Charts | Lightweight chart library (or plain SVG) | For the insights dashboard |
| Packaging | electron-builder, producing a `.exe` installer | Start Menu entry, desktop shortcut, uninstaller |

**Requirements:** Node.js (LTS) on the development PC. A PC with any modern graphics (integrated GPU is fine) for the 3D avatar.

---

## 3. Features

### 3.1 Core task management
- **Quick add** with shorthand that is understood as you type: `Pay bills tomorrow 6pm !high #home`
- Task fields: title, notes, due date and time, priority (High, Medium or Low), tags or project, **subtasks** with a progress bar
- **Recurring tasks:** daily, weekly, monthly or custom
- **Views:** Today · Upcoming · All · Completed · **Board** (To Do / In Progress / Done) · **Weekly planner strip**
- Drag and drop to reorder tasks, move them between board columns, or reschedule them on the planner
- Live search, plus filters by tag, priority and due date
- **Undo** for every action (`Ctrl+Z`, plus an undo toast)

### 3.2 Game elements
- **XP and levels:** points for finishing tasks, with a bonus for High priority. Ranks go Rookie → Achiever → Task Master → Legend
- **Streaks 🔥:** days in a row with at least one finished task
- **Badges:** Early Bird, Night Owl, Zero Inbox, 10-Day Streak, Speed Runner, Focus Master…
- **Daily goal ring,** with confetti 🎉 when it's reached
- **Unlockable rewards:** outfits and props for Todo, and new app themes

### 3.3 Notifications 🔔
- Native Windows toasts that work **even when the main window is closed** (the app runs in the tray)
- Due-time reminders, plus optional early reminders (10 min / 1 hr / 1 day before)
- **Action buttons on each toast:** ✅ Done · ⏰ Snooze · 📂 Open
- **Smart nudges:** morning summary, overdue alert, evening streak saver
- **Quiet hours** and a **Do Not Disturb** toggle
- A 🔔 notification centre inside the app that lists recent reminders

### 3.3a Timesheet reminders 🕒
**Daily reminder**
- Default **5:30 PM, Monday to Friday** (time and days can be changed)
- Todo walks in and says: *"Time to update today's timesheet! You logged 6h 20m today."*
- Windows toast with **✅ Updated · ⏰ Snooze 15 min · 🔗 Open timesheet** buttons

**Weekly reminder**
- Default **Friday 4:00 PM** (day and time can be changed)
- *"It's Friday! Please submit your weekly timesheet. This week: 38h 45m."*

**Keeps reminding until done**
- If not marked done, Todo reminds again every **30 minutes** (can be changed) until it's marked done or the work day ends
- Missed days are shown: *"You didn't update Tuesday's timesheet"*

**Helps you fill it in**
- **Time log:** time is recorded automatically from the focus timer, plus quick **+15m / +30m / +1h** buttons and manual entries on each task
- **Timesheet view:** today's entries, and a week grid (tasks × days) with daily and weekly totals
- **📋 Copy summary** puts a ready-to-paste text summary on the clipboard
- **🔗 Open timesheet** opens your company timesheet website (the URL is set in Settings)
- **Timesheet streak** and a *Timesheet Hero* badge for updating on time
- Chat with Todo: *"Did I update my timesheet?"*, *"How many hours this week?"*, *"Log 2h on report"*

### 3.4 Todo, your talking desktop companion 🧑
Todo is an **animated person** who lives on your desktop and **talks to you**, out loud and in speech bubbles.

**Character design (3D anime)**
- A **3D anime-style avatar** in the VRM format, shown full body or waist up, standing in the bottom-right corner above the taskbar
- **Make your own Todo** in the free **VRoid Studio** app: face, eyes, hair, outfit, accessories. Export a `.vrm` file and load it in Settings
- A default avatar ships with the app (a sample model whose licence allows use), so Todo works from day one
- Load **any VRM model** you have the rights to (e.g. from VRoid Hub, if its licence allows it)
- XP unlocks props attached to the avatar: headphones, coffee mug ☕, clipboard, party hat
- Soft anime lighting with outlines (toon shading) and a gentle shadow under Todo

**Talking animation**
- **Lip sync:** VRM mouth shapes (`aa`, `ih`, `ou`, `ee`, `oh`) move in time with the spoken words
- **Facial expressions** built into VRM: happy, sad, angry, surprised, relaxed, blended smoothly
- **Natural face:** random blinking, the head turns slightly toward you while speaking
- **Body gestures (3D clips):** wave hello, point, thumbs up, clap, nod, shrug, small dance
- **Idle life:** breathing, shifting weight, looking around, stretching, checking a phone
- **Eye contact:** Todo's eyes and head follow your mouse cursor (VRM look-at)
- **Spring bones:** hair and clothes sway naturally when Todo moves or you drag Todo

**Voice 🔊**
- Todo **speaks out loud** using the built-in Windows voices (offline and free)
- Settings for voice, speed, pitch and volume, with a mute switch (speech bubbles only)
- Speech bubble text appears word by word, in time with the voice
- *Voice input (later):* hold a hotkey and talk to Todo, using offline speech recognition

**Moods and expressions**
| Situation | What Todo does and says |
|---|---|
| You log in | 👋 Waves: *"Good morning! You have 4 tasks today."* |
| Task due soon | ☝️ Points: *"Hey, 'Submit report' is due in 1 hour!"* |
| Task finished | 👍 Thumbs up: *"Nice work! +20 XP."* |
| Daily goal reached | 👏 Claps and dances, with confetti 🎉 |
| Task overdue | 😟 Concerned face: *"This one's overdue. Want me to reschedule it?"* |
| Long focus session | ☕ Stretches: *"You've been at it for 2 hours. Take a short break?"* |
| You're idle | 😴 Yawns, then dozes in a chair |
| Late at night | 🌙 *"It's late. Let's plan tomorrow and rest."* |

**On your desktop**
- A transparent, always-on-top window. Clicks pass through everywhere except Todo
- **Drag Todo** to any corner; Todo remembers that spot
- Walks in from the side of the screen when there is something to tell you, and steps back to the corner afterwards
- **Auto-hide** when a full-screen app is running (games, presentations, videos)
- Size options: small, medium, large

**Interaction**
- **Click Todo** to open the chat bubble
- **Right-click** for a menu: Add task · What's next? · Start focus · Mute · Hide for 1 hour · Open tracker
- **Double-click** to open the main tracker window

**How the animation is built**
- **Renderer:** three.js with a transparent background inside a transparent, always-on-top Electron window
- **Avatar:** @pixiv/three-vrm loads the `.vrm` file, controls expressions, look-at and spring bones
- **Animations:** an animation mixer blends idle, talk and gesture clips smoothly
- **State machine:** idle → notice → walk in → talk (with gesture) → listen → walk out → idle
- **Lip sync:** Windows speech word events, mapped to the vowel sounds in each word, drive the mouth shapes
- **Performance:** 30 fps cap, lower quality on battery, rendering pauses when Todo is hidden or a full-screen app runs
- **Click-through:** only Todo's own body catches clicks, checked with a hit test against the 3D model

### 3.5 Todo's chat 💬
**Built-in commands (offline, instant)**
- "Add call mom tomorrow at 6pm"
- "What's due today?" / "What's overdue?"
- "What should I do next?"
- "Remind me to drink water every 2 hours"
- "Mark 'report' done"
- "How did I do this week?"
- "I'm feeling lazy" → a pep talk and the easiest task
- Todo speaks every reply out loud, with lip sync

**AI mode (optional, Claude)**
- Turned on by adding your own Anthropic API key in Settings
- Free-form conversation, help planning your day, breaking big tasks into subtasks
- Without a key, Todo uses the built-in commands only

### 3.6 Focus mode ⏱️
- Click ▶ on any task to start a Pomodoro timer (25/5 by default, adjustable)
- A full-screen calm countdown ring, or a mini timer floating near Todo
- Todo sits quietly during focus and cheers when it ends
- Focus time is logged on each task

### 3.7 Insights dashboard 📊
- **Activity heatmap,** a calendar grid of productive days
- Charts: tasks finished per week, time split by tag, most productive time of day
- **Weekly recap card:** "23 tasks, 340 XP, 6-day streak 🔥"

### 3.8 Windows integration
- **System tray icon:** quick menu, and the app keeps running when the window is closed
- **Global hotkey** `Ctrl+Shift+Space` opens a quick-add box from anywhere
- **Start with Windows** (optional)
- Local data file, with **Export/Import (JSON)** for backup

### 3.9 Look and feel
- Modern design with soft shadows, rounded cards and color-coded priorities
- Themes: Light · Dark · Ocean · Sunset · Forest (plus auto, following the Windows theme)
- Smooth micro-animations: checkbox pop, strike-through, bounce back on undo
- Optional soft sounds, with a mute toggle
- Greeting header and a motivational quote

### 3.10 Usability and accessibility
- Keyboard shortcuts: `N` new task · `/` search · `Ctrl+K` command palette · `Space` complete · `Del` delete
- Friendly empty states, inline validation, clear focus outlines, screen-reader labels

---

## 4. App Windows
1. **Main tracker window:** sidebar (views, tags), task list or board, details panel
2. **Todo companion window:** transparent, always on top, click-through except on Todo itself
3. **Chat bubble:** a small popup attached to Todo
4. **Quick-add popup:** opened by the global hotkey
5. **Focus overlay:** the Pomodoro timer
6. **Settings:** Todo (look, voice), notifications, quiet hours, themes, AI key, startup

---

## 5. Project Structure (planned)
```
Task_Tracker/
├─ package.json
├─ main/                 # Electron main process
│  ├─ main.js            # app start, windows, tray
│  ├─ store.js           # load/save JSON data
│  ├─ scheduler.js       # reminders and notifications
│  └─ hotkeys.js
├─ renderer/
│  ├─ tracker/           # main window UI (html/css/js)
│  ├─ companion/         # Todo window, three.js scene, VRM loader, animations, voice, lip sync
│  ├─ chat/              # chat bubble, command parser, AI client
│  ├─ quickadd/
│  └─ shared/            # themes, utilities
├─ assets/               # default .vrm avatar, .vrma animation clips, icons, sounds
└─ build/                # installer config
```

---

## 6. Build Phases
| # | Phase | Result |
|---|---|---|
| 1 | Project setup | Electron app runs, tray icon, local data storage |
| 2 | Core tracker | Tasks, views, board, search, undo, themes |
| 3 | Game layer | XP, levels, streaks, badges, daily goal |
| 4 | Notifications and timesheet | Reminder scheduler, Windows toasts with actions, quiet hours, daily/weekly timesheet reminders, time log, timesheet view |
| 5 | Todo the companion | 3D VRM avatar, animations, expressions, lip sync, voice, desktop window |
| 6 | Todo's chat | Built-in commands, plus optional Claude AI |
| 7 | Extras | Focus timer, insights dashboard, global hotkey, start with Windows |
| 8 | Polish and ship | Testing, performance pass, `.exe` installer |

---

## 7. Future Ideas
- Sync across devices (cloud backend)
- Mobile companion app
- Outlook / Google Calendar sync
- More avatars and animation packs to choose from
- Voice commands ("Hey Todo…")
