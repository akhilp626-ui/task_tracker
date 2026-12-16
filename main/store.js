// Loads and saves the app data as a JSON file in the user's AppData folder.
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  theme: 'auto', // auto | light | dark | ocean | sunset | forest
  dailyGoal: 5,
  sound: true,
  dnd: false,
  quietEnabled: true,
  quietStart: '22:00',
  quietEnd: '07:00',
  morningSummary: '09:00',
  streakSaver: '20:00',
  focusMinutes: 25,
  breakMinutes: 5,
  workdayMinutes: 480,
  startWithWindows: false,
  timesheet: {
    dailyEnabled: true,
    dailyTime: '17:30',
    dailyDays: [1, 2, 3, 4, 5],
    weeklyEnabled: true,
    weeklyDay: 5,
    weeklyTime: '16:00',
    repeatMinutes: 30,
    workdayEnd: '21:00',
    url: '',
  },
  profile: { gender: '', shareFocus: true }, // '' | female | male: Todo matches it unless companion.look is set
  companion: {
    enabled: true,
    character: 'bear', // bear (grey when male, white when female) | anime
    look: 'auto', // auto (like the user) | female | male
    name: 'Todo',
    personality: 'cheerful', // cheerful | calm | sassy
    size: 'small',
    voice: '',
    rate: 1,
    pitch: 1.15,
    volume: 1,
    mute: false,
    vrmFile: '', // file name inside userData when a custom avatar is loaded
    outfit: 'auto', // auto (seasonal or best unlocked) | none | an outfit id
    hoodieColor: '',
    deskMode: false,
  },
  // a private calendar link (Outlook "Publish calendar" or Google "Secret address in iCal format")
  calendar: { icsUrl: '' },
  mail: { autoCheck: true, days: 3, msClientId: '', msTenant: 'organizations', googleClientId: '' }, // client IDs: Windows app on its own only
  webhooks: { slackUrl: '', teamsUrl: '', onStandup: true, onSlaWarn: true, onChallengeWin: true },
  moodCheckin: true,
  standupCard: true,
  ai: { apiKeyEnc: '', model: 'claude-opus-5-5' },
  // client ticketing systems: {name, url} where url may contain {id}
  tickets: { systems: [] },
};

function defaultState() {
  return {
    version: 1,
    tasks: [],
    templates: [],
    timeLog: [],
    reminders: [], // custom repeating reminders {id,text,everyMinutes,next}
    notifications: [],
    timesheet: { daily: {}, weekly: {}, lastDailyRemind: null, lastWeeklyRemind: null, snoozeUntil: null },
    game: {
      xp: 0, coins: 0, streak: 0, bestStreak: 0, lastDoneDay: null, badges: [], doneByDay: {},
      focusSessions: 0, timesheetStreak: 0, kudosReceived: 0, standups: 0,
      ownedItems: [], equippedDesk: [], streakFreezes: 0, bounties: { day: null, claimed: [] }, bountiesClaimed: 0,
    },
    meta: { lastMorning: null, lastStreakSaver: null, lastRecap: null, lastTip: null, dismissedTips: [], created: new Date().toISOString() },
    stats: { moves: [] }, // how tasks get rescheduled, for smart suggestions
    standups: {}, // day -> {yesterday, today, blockers, at}
    moods: {}, // day -> 1..5 (private: managers only ever see team totals)
    settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
  };
}

function deepMerge(base, extra) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return extra === undefined ? base : extra;
  const out = { ...base };
  for (const k of Object.keys(extra || {})) {
    out[k] = k in base && typeof base[k] === 'object' && base[k] !== null && !Array.isArray(base[k])
      ? deepMerge(base[k], extra[k])
      : extra[k];
  }
  return out;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'tasks.json');
    this.state = defaultState();
    this.timer = null;
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.state = deepMerge(defaultState(), raw);
      }
    } catch (err) {
      // Keep a copy of a damaged file instead of overwriting it.
      try { fs.copyFileSync(this.file, this.file + '.broken-' + Date.now()); } catch {}
      console.error('Could not read data file:', err.message);
    }
    return this.state;
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }

  flush() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('Could not save data file:', err.message);
    }
  }

  replace(newState) {
    this.state = deepMerge(defaultState(), newState);
    this.save();
  }
}

module.exports = { Store, defaultState, DEFAULT_SETTINGS, deepMerge };
