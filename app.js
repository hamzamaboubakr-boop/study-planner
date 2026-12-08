/* Boot: restore session or show sign-in. */
(async function () {
  'use strict';
  try {
    const me = await SP.api('/me');
    if (me.user) await SP.start(me.user);
    else SP.showAuth('login');
  } catch (e) {
    SP.$('#app').innerHTML = `<div class="boot"><div class="card" style="max-width:420px;text-align:center"><h2>Can't reach the server</h2><p class="muted" style="margin:8px 0 16px">${SP.esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Retry</button></div></div>`;
  }
})();
