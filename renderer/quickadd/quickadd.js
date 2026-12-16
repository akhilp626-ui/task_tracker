const q = document.getElementById('q');
const chips = document.getElementById('chips');
const hint = chips.innerHTML;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let clipSuggest = '';

function drawChips() {
  if (!q.value.trim()) {
    chips.innerHTML = (clipSuggest ? `<span class="chip" id="clipChip" style="cursor:pointer;background:rgba(124,92,255,.35)">📋 Paste "${esc(clipSuggest.slice(0, 48))}"</span>` : '') + hint;
    const cc = document.getElementById('clipChip');
    if (cc) cc.onclick = () => { q.value = clipSuggest; drawChips(); q.focus(); };
    return;
  }
  const p = TTParse.parseQuickAdd(q.value);
  const c = [`<span class="chip">📝 ${esc(p.title || '…')}</span>`];
  if (p.due) c.push(`<span class="chip">📅 ${esc(TTTime.fmtDue(p.due))}</span>`);
  if (p.estimateMinutes) c.push(`<span class="chip">⏱ ~${esc(TTTime.minutesToText(p.estimateMinutes))}</span>`);
  if (p.recur) c.push(`<span class="chip">🔁 ${esc(TTParse.describeRecur(p.recur))}</span>`);
  if (p.priority !== 'medium') c.push(`<span class="chip">${p.priority === 'high' ? '🔴' : '🟢'} ${p.priority}</span>`);
  p.tags.forEach((t) => c.push(`<span class="chip">#${esc(t)}</span>`));
  if (p.ticket) c.push(`<span class="chip">🎫 ${esc(p.ticket.number || '')}${p.ticket.system ? ' · ' + esc(p.ticket.system) : ''}</span>`);
  chips.innerHTML = c.join('');
}

q.addEventListener('input', drawChips);

if (tt.readClipboard) {
  tt.readClipboard().then((r) => {
    const txt = String((r && r.text) || '').trim().replace(/\s+/g, ' ');
    if (txt && txt.length >= 4 && txt.length <= 140 && (TTParse.parseQuickAdd(txt).ticket || /\b(please|check|fix|review|update|send)\b/i.test(txt))) {
      clipSuggest = txt;
      drawChips();
    }
  }).catch(() => {});
}

q.addEventListener('keydown', async (e) => {
  if (e.key === 'Escape') return tt.quickAddClose();
  if (e.key === 'Enter' && q.value.trim()) {
    const p = TTParse.parseQuickAdd(q.value);
    if (!p.title) return;
    await tt.action('addTask', p);
    tt.emit({ type: 'say', text: `Got it! I added "${p.title}"${p.due ? ' for ' + TTTime.fmtDue(p.due) : ''}.`, gesture: 'thumbs', mood: 'happy' });
    tt.quickAddClose();
  }
});
q.focus();
