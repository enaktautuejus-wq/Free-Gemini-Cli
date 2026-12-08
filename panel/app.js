/* FGC panel — vanilla JS, no dependencies */
'use strict';

let state = null;          // { config, envFile, providers }
let dirty = false;
const $ = (sel) => document.querySelector(sel);

async function api(path, opts) {
  const res = await fetch(path, opts);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
  return json;
}

function markDirty() {
  dirty = true;
  $('#changes').textContent = 'Unsaved changes';
  $('#changes').classList.add('dirty');
  $('#btn-apply').disabled = false;
}

function markClean() {
  dirty = false;
  $('#changes').textContent = 'No changes';
  $('#changes').classList.remove('dirty');
  $('#btn-apply').disabled = true;
}

function toast(message, isError = false) {
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'err' : 'ok'}`;
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('show'), 10);
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, 2600);
}

function logoUrl(slug) {
  return `/assets/providers/${slug}.svg`;
}

function renderDefaultModel() {
  $('#default-model').textContent = state.config.defaultModel || '—';
}

function chipFor(p) {
  if (!p.enabled) return ['off', 'disabled'];
  if (p.error) return ['err', 'error'];
  if (!p.hasKey) return ['off', 'no key'];
  if (p.models.length) return ['ok', `${p.models.length} model`];
  return ['off', '…'];
}

function renderProviders() {
  const wrap = $('#providers');
  wrap.innerHTML = '';
  for (const p of state.providers) {
    const card = document.createElement('div');
    card.className = 'card';
    const keyStatus = p.hasKey && p.keyTail ? `tersimpan ${p.keyTail}` : 'belum ada';
    card.innerHTML = `
      <div class="card-head">
        <img class="card-logo" src="${logoUrl(p.slug)}" alt="${p.label}"
             onerror="this.src='/assets/brand/fgc.svg'">
        <div>
          <div class="card-name">${p.label}${p.builtIn ? '' : ' <span class="abbrev">custom</span>'}</div>
          <div class="card-sub">${p.slug} · key: <span data-role="keystatus">${keyStatus}</span></div>
        </div>
        <span class="chip" data-role="chip"></span>
      </div>
      <div class="card-actions">
        <span class="model-count" data-role="count">…</span>
        <span class="spacer"></span>
        <div class="dd">
          <button class="btn dd-toggle" data-role="dd-toggle">Models <span class="caret">▾</span></button>
        </div>
        <button class="btn secondary" data-role="key" title="Set API key">Key</button>
        <button class="btn secondary" data-role="test" title="Tes key & katalog">Test</button>
        <button class="btn ${p.enabled ? 'secondary' : 'primary'}" data-role="toggle" title="${p.enabled ? 'Nonaktifkan provider ini' : 'Aktifkan provider ini'}">${p.enabled ? 'Disable' : 'Enable'}</button>
        ${p.builtIn ? '' : '<button class="btn danger" data-role="delete" title="Hapus">✕</button>'}
      </div>`;

    const chip = card.querySelector('[data-role="chip"]');
    const [cls, text] = chipFor(p);
    chip.className = `chip ${cls}`;
    chip.textContent = text;
    card.querySelector('[data-role="count"]').textContent =
      p.models.length ? `${p.models.length} model tersedia` : (p.error ?? 'belum ada katalog');

    card.querySelector('[data-role="key"]').addEventListener('click', () => openKeyModal(p));
    card.querySelector('[data-role="test"]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '…';
      try {
        const r = await api(`/panel/api/test/${p.slug}`, { method: 'POST' });
        toast(
          r.ok ? `${p.label}: OK — ${r.models} model` : `${p.label}: gagal — ${r.error ?? 'tidak ada model'}`,
          !r.ok,
        );
        await refresh(true);
      } catch (err) {
        toast(`${p.label}: ${err.message}`, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Test';
      }
    });

    card.querySelector('[data-role="toggle"]').addEventListener('click', () => {
      const cfg = state.config.providers[p.slug] ?? {};
      cfg.enabled = p.enabled ? false : true;
      state.config.providers[p.slug] = cfg;
      markDirty();
      p.enabled = cfg.enabled;
      toast(p.enabled ? `${p.label}: diaktifkan — Apply untuk terapkan` : `${p.label}: dinonaktifkan — Apply untuk terapkan`);
      renderProviders();
      renderDefaultModel();
    });

    const del = card.querySelector('[data-role="delete"]');
    if (del) {
      del.addEventListener('click', async () => {
        if (!confirm(`Hapus provider custom "${p.slug}"?`)) return;
        await api(`/panel/api/provider/${p.slug}`, { method: 'DELETE' });
        await refresh(true);
      });
    }

    const dd = card.querySelector('.dd');
    const toggle = card.querySelector('[data-role="dd-toggle"]');
    toggle.addEventListener('click', () => {
      const existing = dd.querySelector('.dd-menu');
      if (existing) { existing.remove(); return; }
      dd.appendChild(buildDropdown(p));
    });
    wrap.appendChild(card);
  }
}

function openKeyModal(p) {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="modal">
      <h3>API key — ${p.label}</h3>
      <p class="modal-sub">${p.keyEnv ?? 'provider lokal (tanpa key)'}</p>
      <p class="modal-status" data-role="status">${
        p.hasKey ? `Key tersimpan ${p.keyTail ?? ''} — menimpa jika diisi ulang.` : 'Belum ada key tersimpan.'
      }</p>
      <input data-role="keyinput" type="password" autocomplete="off" spellcheck="false"
             placeholder="${p.hasKey ? 'Key baru (menimpa yang lama)' : 'Tempel API key di sini'}">
      <p class="error-text" data-role="err"></p>
      <div class="row">
        <button class="btn primary" data-role="save" disabled>Simpan</button>
        ${p.hasKey ? '<button class="btn danger" data-role="clear">Hapus</button>' : ''}
        <span class="spacer"></span>
        <button class="btn ghost" data-role="cancel">Batal</button>
      </div>
    </div>`;

  const input = overlay.querySelector('[data-role="keyinput"]');
  const saveBtn = overlay.querySelector('[data-role="save"]');
  const errEl = overlay.querySelector('[data-role="err"]');

  input.addEventListener('input', () => {
    saveBtn.disabled = input.value.trim().length === 0;
    errEl.textContent = '';
  });

  const close = () => overlay.remove();

  saveBtn.addEventListener('click', async () => {
    const key = input.value.trim();
    if (!key) { errEl.textContent = 'API key masih kosong'; return; }
    saveBtn.disabled = true;
    try {
      await api('/panel/api/key', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: p.slug, key }),
      });
      close();
      toast(`${p.label}: key tersimpan`);
      await refresh(true);
    } catch (err) {
      errEl.textContent = err.message;
      saveBtn.disabled = false;
    }
  });

  const clearBtn = overlay.querySelector('[data-role="clear"]');
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      try {
        await api('/panel/api/key', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ slug: p.slug, clear: true }),
        });
        close();
        toast(`${p.label}: key dihapus`);
        await refresh(true);
      } catch (err) {
        errEl.textContent = err.message;
      }
    });
  }

  overlay.querySelector('[data-role="cancel"]').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.body.appendChild(overlay);
  input.focus();
}

function buildDropdown(p) {
  const menu = document.createElement('div');
  menu.className = 'dd-menu';
  const search = document.createElement('input');
  search.className = 'dd-search';
  search.placeholder = `Cari model ${p.label}…`;
  menu.appendChild(search);
  const list = document.createElement('div');
  menu.appendChild(list);

  const renderList = (filter) => {
    list.innerHTML = '';
    if (p.error) {
      list.innerHTML = `<div class="dd-err">Gagal ambil katalog: ${p.error}</div>`;
      return;
    }
    const q = (filter ?? '').toLowerCase();
    const models = p.models.filter((m) => m.toLowerCase().includes(q));
    if (!models.length) {
      list.innerHTML = '<div class="dd-empty">Tidak ada model cocok</div>';
      return;
    }
    const current = state.config.defaultModel;
    for (const m of models) {
      const item = document.createElement('div');
      item.className = 'dd-item';
      const name = `${p.slug}/${m}`;
      item.innerHTML = `<span>${m}</span><span class="star">${name === current ? '★' : ''}</span>`;
      item.title = name;
      item.addEventListener('click', () => {
        state.config.defaultModel = name;
        markDirty();
        renderDefaultModel();
        renderProviders();
        menu.remove();
      });
      list.appendChild(item);
    }
  };
  renderList('');
  search.addEventListener('input', () => renderList(search.value));
  return menu;
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.dd')) {
    document.querySelectorAll('.dd-menu').forEach((m) => m.remove());
  }
});

$('#btn-apply').addEventListener('click', async () => {
  const r = await api('/panel/api/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config: state.config }),
  });
  markClean();
  toast(`Tersimpan · ${r.syncedModels ?? 0} model FGC di dialog /model — restart via fgc gemini`);
  await refresh(true);
});

$('#btn-add-custom').addEventListener('click', () => {
  $('#custom-form').classList.toggle('hidden');
});
$('#cp-cancel').addEventListener('click', () => {
  $('#custom-form').classList.add('hidden');
});
$('#cp-save').addEventListener('click', async () => {
  const errEl = $('#cp-error');
  errEl.textContent = '';
  const slug = $('#cp-slug').value.trim().toLowerCase();
  const baseUrl = $('#cp-baseurl').value.trim();
  if (!/^[a-z0-9-]{2,32}$/.test(slug)) { errEl.textContent = 'slug: huruf kecil/angka/dash (2-32)'; return; }
  if (!/^https?:\/\//.test(baseUrl)) { errEl.textContent = 'Base URL harus http(s)://…'; return; }
  try {
    await api('/panel/api/provider', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        slug,
        label: $('#cp-label').value.trim() || slug,
        type: $('#cp-type').value,
        baseUrl,
        color: $('#cp-color').value,
        key: $('#cp-key').value,
      }),
    });
    $('#custom-form').classList.add('hidden');
    await refresh(true);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

async function refresh(force = false) {
  state = await api(`/panel/api/state${force ? '?refresh=1' : ''}`);
  $('#env-path').textContent = state.envFile ?? '~/.fgc/gateway.env';
  renderDefaultModel();
  renderProviders();
}

(async () => {
  try {
    await refresh();
    $('#gw-status .dot').classList.add('ok');
    $('#gw-status-text').textContent = `gateway :${location.port}`;
  } catch (err) {
    $('#gw-status-text').textContent = 'gateway error';
    $('#gw-status .dot').classList.add('err');
  }
})();
