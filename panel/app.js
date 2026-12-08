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

function logoUrl(slug) {
  return `/assets/providers/${slug}.svg`;
}

function renderDefaultModel() {
  const dm = state.config.defaultModel || '—';
  $('#default-model').textContent = dm;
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
    card.innerHTML = `
      <div class="card-head">
        <img class="card-logo" src="${logoUrl(p.slug)}" alt="${p.label}"
             onerror="this.src='/assets/brand/fgc.svg'">
        <div>
          <div class="card-name">${p.label}${p.builtIn ? '' : ' <span class="abbrev">custom</span>'}</div>
          <div class="card-sub">${p.slug}</div>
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
        <button class="btn secondary" data-role="toggle" title="Enable/disable">⏻</button>
        ${p.builtIn ? '' : '<button class="btn danger" data-role="delete" title="Hapus">✕</button>'}
      </div>`;

    const chip = card.querySelector('[data-role="chip"]');
    const [cls, text] = chipFor(p);
    chip.className = `chip ${cls}`;
    chip.textContent = text;
    card.querySelector('[data-role="count"]').textContent =
      p.models.length ? `${p.models.length} model tersedia` : (p.error ?? 'belum ada katalog');

    card.querySelector('[data-role="key"]').addEventListener('click', async () => {
      const key = prompt(`API key untuk ${p.label} (${p.keyEnv ?? 'tanpa key env'}):`);
      if (key === null) return;
      await api('/panel/api/key', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: p.slug, key }),
      });
      await refresh(true);
    });

    card.querySelector('[data-role="toggle"]').addEventListener('click', () => {
      const cfg = state.config.providers[p.slug] ?? {};
      cfg.enabled = p.enabled ? false : true;
      state.config.providers[p.slug] = cfg;
      markDirty();
      p.enabled = cfg.enabled;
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
  await api('/panel/api/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config: state.config }),
  });
  markClean();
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
    const dot = $('#gw-status .dot');
    dot.classList.add('ok');
    $('#gw-status-text').textContent = `gateway :${location.port}`;
  } catch (err) {
    $('#gw-status-text').textContent = 'gateway error';
    $('#gw-status .dot').classList.add('err');
  }
})();
