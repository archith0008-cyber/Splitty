// Accounts and sync. Does nothing until config.js is filled in.
(() => {
  const { url, key } = window.SPLITTY_CONFIG || {};
  if (!url || !key || !window.supabase) return;
  const db = window.supabase.createClient(url, key);
  const OWNER = 'splitty_owner', DIRTY = 'splitty_dirty';
  const screen = document.getElementById('authScreen');
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* blocked */ } }
  };
  let user = null, ready = false, timer = null, note = 'Saved on this device', mode = 'in', guest = store.get('splitty_guest') === '1';

  function setStatus(text) {
    note = text;
    const el = document.getElementById('syncStatus');
    if (el) el.textContent = text;
  }

  async function push() {
    if (!user || !ready) return false;
    const sent = JSON.stringify(state);
    const { error } = await db.from('splitty_data').upsert({ user_id: user.id, data: JSON.parse(sent), updated_at: new Date().toISOString() });
    if (error) { setStatus('Not synced'); return false; }
    if (sent === JSON.stringify(state)) store.set(DIRTY, null);
    setStatus('Synced');
    return true;
  }

  function queueSave() {
    if (!user) return;
    store.set(DIRTY, '1');
    if (!ready) return;
    setStatus('Saving…');
    clearTimeout(timer);
    timer = setTimeout(push, 600);
  }

  async function start(u) {
    user = u; ready = false;
    screen.hidden = true;
    setStatus('Loading…');
    const { data, error } = await db.from('splitty_data').select('data').eq('user_id', u.id).maybeSingle();
    // If the read fails, never upload: it could overwrite the account with this device's copy.
    if (error) { setStatus('Not synced'); showToast('Could not load your account. Check your connection and reload.', 'error'); return; }
    const owner = store.get(OWNER);
    const unsent = owner === u.id && store.get(DIRTY) === '1';
    const name = u.user_metadata?.name || u.email.split('@')[0];
    if (!unsent) {
      const remote = data && sanitizeState(data.data);
      if (remote) state = remote;
      else if (owner && owner !== u.id) state = createEmptyState(name);
      else if (state.profile.name === 'You') state.profile = { name, shortName: name.split(/\s+/)[0] };
    }
    store.set(OWNER, u.id);
    ready = true;
    saveState();
    render();
  }

  function showAuth() {
    const up = mode === 'up';
    screen.hidden = false;
    screen.innerHTML = `
      <form class="auth-card" id="authForm">
        <img src="logo.png" alt="" class="brand-logo-img" />
        <h1 class="page-title">${up ? 'Create account' : 'Sign in'}</h1>
        ${up ? '<label class="form-label">Name<input class="input" name="name" autocomplete="name" required /></label>' : ''}
        <label class="form-label">Email<input class="input" type="email" name="email" autocomplete="email" required /></label>
        <label class="form-label">Password<input class="input" type="password" name="password" minlength="8" autocomplete="${up ? 'new-password' : 'current-password'}" required /></label>
        <p class="auth-msg" id="authMsg" role="alert"></p>
        <button class="btn btn-primary">${up ? 'Create account' : 'Sign in'}</button>
        <button type="button" class="link-btn" id="authSwitch">${up ? 'I already have an account' : 'Create an account'}</button>
        ${up ? '' : '<button type="button" class="link-btn" id="authForgot">Forgot password</button>'}
        <button type="button" class="link-btn" id="authGuest">Continue without an account</button>
      </form>`;
    const form = document.getElementById('authForm');
    const msg = document.getElementById('authMsg');
    const redirect = location.protocol.startsWith('http') ? location.origin + location.pathname : undefined;
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      msg.textContent = 'Please wait…';
      const { data, error } = up
        ? await db.auth.signUp({ email: f.email, password: f.password, options: { data: { name: f.name.trim() }, emailRedirectTo: redirect } })
        : await db.auth.signInWithPassword({ email: f.email, password: f.password });
      if (error) msg.textContent = error.message;
      else if (!data.session) msg.textContent = 'Check your email to confirm your account, then sign in.';
    });
    document.getElementById('authSwitch').addEventListener('click', () => { mode = up ? 'in' : 'up'; showAuth(); });
    document.getElementById('authGuest').addEventListener('click', () => { guest = true; store.set('splitty_guest', '1'); screen.hidden = true; });
    document.getElementById('authForgot')?.addEventListener('click', async () => {
      const email = form.elements.email.value.trim();
      if (!email) { msg.textContent = 'Enter your email first.'; return; }
      const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: redirect });
      msg.textContent = error ? error.message : 'If that account exists, a reset link is on its way.';
    });
  }

  async function signOut() {
    clearTimeout(timer);
    if (store.get(DIRTY) === '1' && !(await push())) { showToast('Changes are not synced yet. Connect to the internet, then sign out.', 'error'); return; }
    await db.auth.signOut();
  }

  window.cloud = {
    queueSave,
    status: () => note,
    accountPanel: () => `<div class="panel"><h2 class="panel-title">Account</h2><div class="setting-row"><div class="setting-label">${user ? escapeHtml(user.email) : 'Not signed in'}</div><button class="btn btn-sm" id="accountBtn">${user ? 'Sign out' : 'Sign in'}</button></div></div>`,
    bind: () => document.getElementById('accountBtn')?.addEventListener('click', () => {
      if (user) signOut(); else { guest = false; store.set('splitty_guest', null); showAuth(); }
    })
  };

  // setTimeout: Supabase calls made directly inside this callback can deadlock.
  db.auth.onAuthStateChange((event, session) => setTimeout(() => {
    if (event === 'PASSWORD_RECOVERY') {
      openPromptModal({ title: 'New password', label: 'At least 8 characters', onSubmit: async password => {
        const { error } = await db.auth.updateUser({ password });
        showToast(error ? error.message : 'Password updated', error ? 'error' : 'success');
      } });
      document.getElementById('promptInput').type = 'password';
    }
    if (session) { if (user?.id !== session.user.id) start(session.user); return; }
    if (event === 'SIGNED_OUT') {
      // Clear the signed-out person's data from this browser.
      user = null; ready = false;
      state = createEmptyState('You');
      saveState(); store.set(OWNER, null); store.set(DIRTY, null);
      setStatus('Saved on this device');
      render();
    }
    if (!guest) showAuth();
  }, 0));

  window.addEventListener('online', () => { if (store.get(DIRTY) === '1') push(); });
  render();
})();
