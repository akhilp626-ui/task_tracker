/* Game rules shared by main process and windows: XP, levels, ranks, badges. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TTGame = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const XP_BY_PRIORITY = { high: 30, medium: 20, low: 10 };
  const COINS_BY_PRIORITY = { high: 15, medium: 10, low: 5 };

  // Level n starts at 50 * n * (n - 1) XP: 0, 100, 300, 600, 1000...
  function levelFromXp(xp) {
    let lvl = 1;
    while (xp >= 50 * (lvl + 1) * lvl) lvl++;
    return lvl;
  }
  function levelStart(lvl) { return 50 * lvl * (lvl - 1); }
  function levelProgress(xp) {
    const lvl = levelFromXp(xp);
    const a = levelStart(lvl);
    const b = levelStart(lvl + 1);
    return { level: lvl, current: xp - a, needed: b - a, pct: (xp - a) / (b - a) };
  }
  function rank(lvl) {
    if (lvl >= 15) return 'Legend';
    if (lvl >= 10) return 'Task Master';
    if (lvl >= 6) return 'Pro';
    if (lvl >= 3) return 'Achiever';
    return 'Rookie';
  }

  const BADGES = [
    { id: 'first_task', icon: '🌱', name: 'First Step', desc: 'Finish your first task' },
    { id: 'early_bird', icon: '🐦', name: 'Early Bird', desc: 'Finish a task before 9 AM' },
    { id: 'night_owl', icon: '🦉', name: 'Night Owl', desc: 'Finish a task after 10 PM' },
    { id: 'goal_crusher', icon: '🎯', name: 'Goal Crusher', desc: 'Reach your daily goal' },
    { id: 'speed_runner', icon: '⚡', name: 'Speed Runner', desc: 'Finish 10 tasks in one day' },
    { id: 'streak_3', icon: '🔥', name: 'On Fire', desc: '3-day streak' },
    { id: 'streak_10', icon: '🌋', name: 'Unstoppable', desc: '10-day streak' },
    { id: 'zero_inbox', icon: '📭', name: 'Zero Inbox', desc: 'Clear every open task' },
    { id: 'focus_master', icon: '🧘', name: 'Focus Master', desc: 'Complete 10 focus sessions' },
    { id: 'high_roller', icon: '💎', name: 'High Roller', desc: 'Finish 20 high-priority tasks' },
    { id: 'timesheet_hero', icon: '🕒', name: 'Timesheet Hero', desc: 'Update your timesheet on time 5 days in a row' },
    { id: 'level_5', icon: '⭐', name: 'Rising Star', desc: 'Reach level 5' },
    { id: 'level_10', icon: '🏆', name: 'Champion', desc: 'Reach level 10' },
    { id: 'appreciated', icon: '👏', name: 'Most Appreciated', desc: 'Receive 5 kudos from your team' },
    { id: 'team_player', icon: '🤝', name: 'Team Player', desc: 'Win a team challenge' },
    { id: 'standup_star', icon: '📣', name: 'Stand-up Star', desc: 'Post 5 stand-ups' },
    { id: 'sla_keeper', icon: '⏱️', name: 'SLA Keeper', desc: 'Close 5 tickets before their SLA' },
    { id: 'boss_slayer', icon: '🐉', name: 'Boss Slayer', desc: 'Defeat a team boss fight' },
    { id: 'bounty_hunter', icon: '🏹', name: 'Bounty Hunter', desc: 'Claim 10 daily bounties' },
    { id: 'collector', icon: '🛍️', name: 'Collector', desc: 'Own 5 items from Todo\'s shop' },
  ];

  // Props for Todo unlocked by level
  const UNLOCKS = [
    { level: 2, id: 'headphones', name: 'Headphones 🎧' },
    { level: 4, id: 'party_hat', name: 'Party hat 🥳' },
    { level: 6, id: 'theme_sunset', name: 'Sunset theme 🌅' },
    { level: 8, id: 'theme_forest', name: 'Forest theme 🌲' },
    { level: 10, id: 'crown', name: 'Crown 👑' },
  ];

  // Spendable Coin Shop items (consumables, Todo props, hoodie colors, desk props)
  const SHOP_ITEMS = [
    { id: 'streak_freeze', kind: 'consumable', icon: '🧊', name: 'Streak Freeze', cost: 60, desc: 'Automatically saves your daily streak if you miss a day.' },
    { id: 'prop_glasses', kind: 'prop', propId: 'glasses', icon: '🤓', name: 'Round Glasses', cost: 45, desc: 'Stylish round frames for Todo.' },
    { id: 'prop_halo', kind: 'prop', propId: 'halo', icon: '😇', name: 'Angel Halo', cost: 90, desc: 'A glowing golden halo above Todo.' },
    { id: 'hoodie_cherry', kind: 'hoodie', color: '#e84a8a', dark: '#c02d6b', icon: '🌸', name: 'Sakura Hoodie', cost: 50, desc: 'Cherry-blossom pink hoodie for Todo.' },
    { id: 'hoodie_mint', kind: 'hoodie', color: '#10b981', dark: '#059669', icon: '🌿', name: 'Mint Cyber Hoodie', cost: 50, desc: 'Fresh mint green hoodie for Todo.' },
    { id: 'hoodie_midnight', kind: 'hoodie', color: '#1e2240', dark: '#f59e0b', icon: '🌌', name: 'Midnight Gold Hoodie', cost: 80, desc: 'Deep indigo hoodie with gold accents.' },
    { id: 'desk_coffee', kind: 'desk', icon: '☕', name: 'Desk Coffee', cost: 40, desc: 'A steaming mug on Todo\'s work desk.' },
    { id: 'desk_plant', kind: 'desk', icon: '🪴', name: 'Mini Bonsai', cost: 50, desc: 'A tiny green bonsai on Todo\'s desk.' },
    { id: 'desk_lamp', kind: 'desk', icon: '🏮', name: 'Lo-Fi Lamp', cost: 70, desc: 'Warm glowing lamp for late focus sessions.' },
    { id: 'desk_cat', kind: 'desk', icon: '🐱', name: 'Desk Kitty', cost: 120, desc: 'A sleepy mini cat companion on Todo\'s desk.' },
  ];

  const BOUNTY_POOL = [
    {
      id: 'finish_3', icon: '✅', title: 'Momentum: Finish 3 tasks today', target: 3, xp: 20, coins: 15,
      progress: (s, today) => (s.game.doneByDay && s.game.doneByDay[today]) || 0,
    },
    {
      id: 'focus_25', icon: '⏱️', title: 'Deep Work: Log 25m of time today', target: 25, xp: 20, coins: 15,
      progress: (s, today) => (s.timeLog || []).filter((e) => e.date === today).reduce((a, e) => a + e.minutes, 0),
    },
    {
      id: 'high_1', icon: '🔴', title: 'Eat the Frog: Finish 1 high-priority task', target: 1, xp: 20, coins: 15,
      progress: (s, today) => (s.tasks || []).filter((t) => t.status === 'done' && t.priority === 'high' && t.completedAt && t.completedAt.slice(0, 10) === today).length,
    },
    {
      id: 'subtasks_2', icon: '🧩', title: 'Step by Step: Tick 2 subtasks today', target: 2, xp: 15, coins: 12,
      progress: (s, today) => (s.tasks || []).reduce((n, t) => n + (t.subtasks || []).filter((x) => x.done && x.doneAt && x.doneAt.slice(0, 10) === today).length, 0),
    },
    {
      id: 'early_1', icon: '🐦', title: 'Early Start: Finish a task before noon', target: 1, xp: 20, coins: 15,
      progress: (s, today) => (s.tasks || []).some((t) => t.status === 'done' && t.completedAt && t.completedAt.slice(0, 10) === today && new Date(t.completedAt).getHours() < 12) ? 1 : 0,
    },
    {
      id: 'timesheet_1', icon: '🕒', title: 'Timekeeper: Update today\'s timesheet', target: 1, xp: 15, coins: 12,
      progress: (s, today) => (s.timesheet && s.timesheet.daily && s.timesheet.daily[today]) ? 1 : 0,
    },
  ];

  function daySeed(dayStr) {
    let h = 2166136261;
    for (let i = 0; i < dayStr.length; i++) { h ^= dayStr.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function dailyBounties(state, now = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const seed = daySeed(today);
    const pool = [...BOUNTY_POOL];
    const picked = [];
    let s = seed;
    for (let i = 0; i < 3 && pool.length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      picked.push(pool.splice(s % pool.length, 1)[0]);
    }
    const claimed = (state.game && state.game.bounties && state.game.bounties.day === today) ? (state.game.bounties.claimed || []) : [];
    return picked.map((b) => {
      const val = Math.min(b.target, b.progress(state, today));
      return { id: b.id, icon: b.icon, title: b.title, target: b.target, value: val, done: val >= b.target, claimed: claimed.includes(b.id), xp: b.xp, coins: b.coins };
    });
  }

  return { XP_BY_PRIORITY, COINS_BY_PRIORITY, levelFromXp, levelStart, levelProgress, rank, BADGES, UNLOCKS, SHOP_ITEMS, dailyBounties };
});
