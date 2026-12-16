/* Game rules shared by main process and windows: XP, levels, ranks, badges. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TTGame = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const XP_BY_PRIORITY = { high: 30, medium: 20, low: 10 };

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
  ];

  // Props for Todo unlocked by level
  const UNLOCKS = [
    { level: 2, id: 'headphones', name: 'Headphones 🎧' },
    { level: 4, id: 'party_hat', name: 'Party hat 🥳' },
    { level: 6, id: 'theme_sunset', name: 'Sunset theme 🌅' },
    { level: 8, id: 'theme_forest', name: 'Forest theme 🌲' },
    { level: 10, id: 'crown', name: 'Crown 👑' },
  ];

  return { XP_BY_PRIORITY, levelFromXp, levelStart, levelProgress, rank, BADGES, UNLOCKS };
});
