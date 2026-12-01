/* Sign in / sign up: Firebase Auth (email+password, Google) or developer login. */
(() => {
  'use strict';
  const { $, $$, esc, api, auth, toast } = window.RMD;
  const next = new URLSearchParams(location.search).get('next') || '/account';
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/account';
  const card = $('#authCard');

  const roleStep = (user) => {
    card.innerHTML = `<p class="eyebrow">One last thing</p><h1 class="auth__title">Hi ${esc((user.name || '').split(' ')[0] || 'there')}, <em>what brings you here?</em></h1>
      <div class="role-pick">
        <button type="button" data-role="finder"><b>I'm looking</b><span>for a flat, PG or office. Get alerts, a shortlist and booking.</span></button>
        <button type="button" data-role="owner"><b>I'm an owner</b><span>with a flat, PG/hostel or commercial space. Post free and use the AI CRM.</span></button>
      </div>
      <label class="field"><span class="label">Phone (optional, shared only when you enquire)</span><input id="rPhone" type="tel" placeholder="98300 00000" value="${esc(user.phone || '')}" /></label>`;
    $$('[data-role]', card).forEach((b) => b.addEventListener('click', async () => {
      await api('/api/me', { role: b.dataset.role, phone: $('#rPhone').value }, 'PATCH');
      location.href = b.dataset.role === 'owner' && safeNext === '/account' ? '/owner' : safeNext;
    }));
  };

  const after = async () => {
    const me = await api('/api/me');
    if (!me.role) return roleStep(me);
    location.href = safeNext;
  };

  auth.ready.then((user) => {
    if (user) return user.role ? (location.href = safeNext) : roleStep(user);

    if (auth.mode === 'firebase') {
      card.innerHTML = `<div class="tabs" role="tablist"><button class="is-active" data-tab="in">Sign in</button><button data-tab="up">Create account</button></div>
        <h1 class="auth__title" id="aTitle">Welcome <em>back.</em></h1>
        <button type="button" class="btn btn--ghost btn--block" id="gBtn"><span class="g">G</span> Continue with Google</button>
        <p class="auth__or"><span>or with email</span></p>
        <form id="aForm">
          <label class="field" id="nameField" hidden><span class="label">Name</span><input id="aName" autocomplete="name" /></label>
          <label class="field"><span class="label">Email</span><input id="aEmail" type="email" required autocomplete="email" /></label>
          <label class="field"><span class="label">Password</span><input id="aPass" type="password" required minlength="6" autocomplete="current-password" /></label>
          <button class="btn btn--crimson btn--block" type="submit" id="aSubmit">Sign in <span>→</span></button>
          <button type="button" class="link-btn" id="aForgot" style="margin-top:12px">Forgot password?</button>
        </form>`;
      let mode = 'in';
      $$('[data-tab]', card).forEach((t) => t.addEventListener('click', () => {
        mode = t.dataset.tab;
        $$('[data-tab]', card).forEach((x) => x.classList.toggle('is-active', x === t));
        $('#nameField').hidden = mode === 'in';
        $('#aTitle').innerHTML = mode === 'in' ? 'Welcome <em>back.</em>' : 'Make yourself <em>at home.</em>';
        $('#aSubmit').firstChild.textContent = mode === 'in' ? 'Sign in ' : 'Create account ';
        $('#aPass').autocomplete = mode === 'in' ? 'current-password' : 'new-password';
      }));
      const fail = (e) => toast((e.message || 'Sign-in failed').replace('Firebase: ', '').replace(/\(auth\/.*\)\.?/, '').trim());
      $('#gBtn').addEventListener('click', async () => {
        try { await auth.fb.signInWithPopup(new window.firebase.auth.GoogleAuthProvider()); await after(); } catch (e) { fail(e); }
      });
      $('#aForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          if (mode === 'up') {
            const cred = await auth.fb.createUserWithEmailAndPassword($('#aEmail').value, $('#aPass').value);
            if ($('#aName').value) await cred.user.updateProfile({ displayName: $('#aName').value });
            await cred.user.getIdToken(true);
            await api('/api/me', { name: $('#aName').value }, 'PATCH').catch(() => {});
          } else {
            await auth.fb.signInWithEmailAndPassword($('#aEmail').value, $('#aPass').value);
          }
          await after();
        } catch (err) { fail(err); }
      });
      $('#aForgot').addEventListener('click', async () => {
        if (!$('#aEmail').value) return toast('Enter your email first.');
        try { await auth.fb.sendPasswordResetEmail($('#aEmail').value); toast('Password reset email sent.'); } catch (e) { fail(e); }
      });
    } else if (auth.mode === 'dev') {
      card.innerHTML = `<p class="eyebrow">Developer login</p><h1 class="auth__title">Sign <em>in.</em></h1>
        <p class="tip">Firebase isn't configured yet, so this temporary email-only login lets you test alerts, booking and the owner CRM. Add the Firebase web config to <code>.env</code> to switch to real email/Google sign-in. Developer login is disabled in production.</p>
        <form id="dForm">
          <label class="field"><span class="label">Name</span><input id="dName" autocomplete="name" placeholder="Riya Sen" /></label>
          <label class="field"><span class="label">Email</span><input id="dEmail" type="email" required autocomplete="email" placeholder="you@example.com" /></label>
          <button class="btn btn--crimson btn--block" type="submit">Continue <span>→</span></button>
        </form>`;
      $('#dForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await auth.devLogin($('#dEmail').value, $('#dName').value); await after(); } catch (err) { toast(err.message); }
      });
    } else {
      card.innerHTML = '<p class="eyebrow">Sign-in unavailable</p><p class="lede">Authentication isn\'t configured on this deployment.</p>';
    }
  });
})();
