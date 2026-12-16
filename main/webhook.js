// Outbound Slack & Microsoft Teams webhook notifications (best-effort, non-blocking).
function isAllowedWebhook(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

async function postJson(url, body) {
  if (!isAllowedWebhook(url)) return false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function sendWebhooks(cfg, kind, { title, text }) {
  if (!cfg) return { sent: 0 };
  if (kind === 'standup' && cfg.onStandup === false) return { sent: 0 };
  if (kind === 'sla' && cfg.onSlaWarn === false) return { sent: 0 };
  if (kind === 'challenge' && cfg.onChallengeWin === false) return { sent: 0 };
  const payload = { text: title ? `*${title}*\n${text || ''}`.trim() : String(text || '') };
  const targets = [cfg.slackUrl, cfg.teamsUrl].map((x) => String(x || '').trim()).filter(isAllowedWebhook);
  if (!targets.length) return { sent: 0 };
  const results = await Promise.all(targets.map((url) => postJson(url, payload)));
  return { sent: results.filter(Boolean).length };
}

module.exports = { isAllowedWebhook, sendWebhooks };
