const $ = (s) => document.querySelector(s);
const msg = (t, ok) => { $('#msg').textContent = t || ''; $('#msg').className = 'msg' + (ok ? ' ok' : ''); };

async function post(url, body) {
  const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-TT': '1' }, body: JSON.stringify(body) });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function showChange() {
  $('#loginForm').classList.add('hidden');
  $('#changeForm').classList.remove('hidden');
  $('#sub').textContent = 'Set your own password';
  $('#cur').focus();
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  msg('');
  try {
    const { user } = await post('/api/login', { username: $('#username').value.trim(), password: $('#password').value });
    if (user.mustChange) {
      $('#cur').value = $('#password').value;
      return showChange();
    }
    location.href = '/renderer/tracker/index.html';
  } catch (err) {
    msg(err.message);
  }
});

$('#changeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('#new1').value !== $('#new2').value) return msg('The new passwords do not match.');
  try {
    await post('/api/password', { current: $('#cur').value, next: $('#new1').value });
    msg('Password saved.', true);
    location.href = '/renderer/tracker/index.html';
  } catch (err) {
    msg(err.message);
  }
});

if (new URLSearchParams(location.search).has('change')) {
  fetch('/api/me', { credentials: 'same-origin' }).then((r) => (r.ok ? showChange() : null));
} else {
  $('#username').focus();
}
