const q = document.getElementById('q');
const chips = document.getElementById('chips');
const hint = chips.innerHTML;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

q.addEventListener('input', () => {
  if (!q.value.trim()) return (chips.innerHTML = hint);
  const p = TTParse.parseQuickAdd(q.value);
  const c = [`<span class="chip">📝 ${esc(p.title || '…')}</span>`];
  if (p.due) c.push(`<span class="chip">📅 ${esc(TTTime.fmtDue(p.due))}</span>`);
  if (p.recur) c.push(`<span class="chip">🔁 ${esc(TTParse.describeRecur(p.recur))}</span>`);
  if (p.priority !== 'medium') c.push(`<span class="chip">${p.priority === 'high' ? '🔴' : '🟢'} ${p.priority}</span>`);
  p.tags.forEach((t) => c.push(`<span class="chip">#${esc(t)}</span>`));
  if (p.ticket) c.push(`<span class="chip">🎫 ${esc(p.ticket.number || '')}${p.ticket.system ? ' · ' + esc(p.ticket.system) : ''}</span>`);
  chips.innerHTML = c.join('');
});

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
