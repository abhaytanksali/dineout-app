/* Dine-out picker: app shell, on-device storage and the two data sources.
   No AI, no analytics. The only network calls are the searches in searchGoogle() and searchOsm(). */
{
  'use strict';
  const E = window.Engine;
  const $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const COORD_DAYS = 30; // Google lets apps keep coordinates for 30 days

  // ---------- On-device storage (IndexedDB, falls back to localStorage) ----------
  const Store = {
    db: null,
    async open() {
      try {
        this.db = await new Promise((res, rej) => {
          const r = indexedDB.open('dineout', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('kv');
          r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
        });
      } catch (e) { this.db = null; }
      try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
    },
    async get(k, def) {
      try {
        if (this.db) {
          const v = await new Promise((res, rej) => { const r = this.db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
          return v === undefined ? def : v;
        }
        const s = localStorage.getItem('dineout:' + k); return s == null ? def : JSON.parse(s);
      } catch (e) { return def; }
    },
    async set(k, v) {
      try {
        if (this.db) return await new Promise((res, rej) => { const t = this.db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); });
        localStorage.setItem('dineout:' + k, JSON.stringify(v));
      } catch (e) { toast('Could not save on this device'); }
    }
  };

  const KEYS = ['profile', 'been', 'want', 'suggested', 'overrides', 'usage'];
  const S = { profile: { home: null, areas: [], googleKey: '', group: 2 }, been: [], want: [], suggested: {}, overrides: {}, usage: {} };
  async function loadAll() { for (const k of KEYS) S[k] = await Store.get(k, S[k]); purgeCoords(); }
  async function save(k) { await Store.set(k, S[k]); }

  // Drop Google coordinates older than 30 days from the tracker (Google Maps Platform terms).
  function purgeCoords() {
    const cutoff = Date.now() - COORD_DAYS * 86400000;
    let changed = false;
    for (const list of [S.been, S.want]) for (const b of list) {
      if (b.key && b.key.startsWith('g:') && b.coordsAt && b.coordsAt < cutoff) { delete b.lat; delete b.lng; delete b.coordsAt; changed = true; }
    }
    if (changed) { save('been'); save('want'); }
  }

  // ---------- Toast ----------
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }

  // ---------- Data source 1: Google Places, through the Maps JavaScript API ----------
  let mapsReady = null;
  function loadMaps(key) {
    if (mapsReady) return mapsReady;
    mapsReady = new Promise((res, rej) => {
      window.__dineoutMapsCb = () => res();
      const s = document.createElement('script');
      s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&v=weekly&loading=async&callback=__dineoutMapsCb';
      s.async = true; s.onerror = () => { mapsReady = null; rej(new Error('Could not load Google Maps')); };
      document.head.appendChild(s);
    });
    return mapsReady;
  }
  const FULL_FIELDS = ['id', 'displayName', 'location', 'rating', 'userRatingCount', 'regularOpeningHours', 'priceLevel', 'types', 'primaryType',
    'servesVegetarianFood', 'reviews', 'editorialSummary', 'reservable', 'goodForGroups', 'goodForChildren', 'servesBeer', 'servesCocktails',
    'servesDessert', 'servesCoffee', 'businessStatus', 'googleMapsURI', 'formattedAddress'];
  const CORE_FIELDS = ['id', 'displayName', 'location', 'rating', 'userRatingCount', 'regularOpeningHours', 'priceLevel', 'types', 'primaryType', 'reviews', 'businessStatus', 'googleMapsURI', 'formattedAddress'];

  function fromGoogle(pl) {
    const loc = pl.location;
    const hrs = pl.regularOpeningHours;
    return {
      key: 'g:' + pl.id, gid: pl.id, name: pl.displayName || '', lat: loc && loc.lat(), lng: loc && loc.lng(),
      rating: pl.rating || null, ratingCount: pl.userRatingCount == null ? 0 : pl.userRatingCount,
      intervals: hrs && hrs.periods ? E.googleIntervals(hrs.periods.map(p => ({ open: p.open && { day: p.open.day, hour: p.open.hour, minute: p.open.minute }, close: p.close && { day: p.close.day, hour: p.close.hour, minute: p.close.minute } }))) : null,
      priceLevel: pl.priceLevel || null, types: pl.types || [], primaryType: pl.primaryType || '',
      servesVegetarianFood: pl.servesVegetarianFood, reviews: (pl.reviews || []).map(r => ({ rating: r.rating, text: typeof r.text === 'string' ? r.text : (r.text && r.text.text) || '' })),
      summary: pl.editorialSummary || '', reservable: pl.reservable, goodForGroups: pl.goodForGroups, goodForChildren: pl.goodForChildren,
      servesBeer: pl.servesBeer, servesCocktails: pl.servesCocktails, servesDessert: pl.servesDessert, servesCoffee: pl.servesCoffee,
      businessStatus: pl.businessStatus || 'OPERATIONAL', url: pl.googleMapsURI || ('https://www.google.com/maps/place/?q=place_id:' + pl.id),
      address: pl.formattedAddress || '', source: 'google'
    };
  }

  async function searchGoogle(queries, origin, radiusKm) {
    await loadMaps(S.profile.googleKey);
    const { Place } = await google.maps.importLibrary('places');
    const out = [];
    for (const q of queries) {
      const req = { textQuery: q, locationBias: { center: origin, radius: Math.min(50000, Math.round(radiusKm * 1000)) }, maxResultCount: 20, language: 'en', region: 'in' };
      let res;
      try { res = await Place.searchByText(Object.assign({ fields: FULL_FIELDS }, req)); }
      catch (e) { res = await Place.searchByText(Object.assign({ fields: CORE_FIELDS }, req)); }
      countCall();
      for (const pl of res.places || []) out.push(fromGoogle(pl));
    }
    return out;
  }
  function countCall() {
    const m = today().slice(0, 7);
    S.usage[m] = (S.usage[m] || 0) + 1; save('usage');
  }

  // ---------- Data source 2: OpenStreetMap through Overpass (free, no key) ----------
  async function searchOsm(origin, radiusKm) {
    const r = Math.min(15000, Math.round(radiusKm * 1000));
    const q = '[out:json][timeout:25];nwr(around:' + r + ',' + origin.lat.toFixed(4) + ',' + origin.lng.toFixed(4) + ')' +
      '["amenity"~"^(restaurant|cafe|fast_food|ice_cream|bar|pub|biergarten)$"]["name"];out center tags 400;';
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
    try {
      const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
      if (!res.ok) throw new Error('OpenStreetMap search failed (' + res.status + ')');
      const j = await res.json();
      return (j.elements || []).map(el => {
        const tg = el.tags || {}, lat = el.lat != null ? el.lat : el.center && el.center.lat, lng = el.lon != null ? el.lon : el.center && el.center.lon;
        return {
          key: 'o:' + el.type + '/' + el.id, name: tg.name, lat, lng, rating: null, ratingCount: null,
          intervals: E.osmIntervals(tg.opening_hours), osmHours: tg.opening_hours || '', types: [], primaryType: '',
          osmAmenity: tg.amenity, osmCuisine: (tg.cuisine || '').replace(/;/g, ' '), osmVeg: tg['diet:vegetarian'] || '',
          servesVegetarianFood: tg['diet:vegetarian'] === 'no' ? false : (tg['diet:vegetarian'] ? true : undefined),
          reviews: [], url: 'https://www.openstreetmap.org/' + el.type + '/' + el.id, source: 'osm'
        };
      }).filter(p => p.lat != null && p.name);
    } finally { clearTimeout(t); }
  }

  // Merge OSM into Google results: same place when names match and they sit within 300 m.
  function merge(gList, oList) {
    const byKey = new Map();
    for (const g of gList) if (!byKey.has(g.key)) byKey.set(g.key, g);
    const gs = [...byKey.values()];
    const extra = [];
    for (const o of oList) {
      const on = E.normName(o.name);
      const m = gs.find(g => { const gn = E.normName(g.name); return (gn.startsWith(on.slice(0, 6)) || on.startsWith(gn.slice(0, 6))) && E.haversineKm(g, o) < 0.3; });
      if (m) { m.osmVeg = o.osmVeg; m.osmCuisine = m.osmCuisine || o.osmCuisine; if (!m.intervals) m.intervals = o.intervals; }
      else if (!gs.length) extra.push(o); // OSM-only places compete only when there is no Google key
    }
    return gs.concat(extra);
  }

  // ---------- Building the search ----------
  const RARE_QUERY = { asian: 'vegetarian thai japanese korean restaurant', mexican: 'vegetarian mexican restaurant', mideast: 'vegetarian lebanese mediterranean restaurant',
    italian: 'vegetarian italian restaurant', south: 'kerala andhra udupi vegetarian restaurant', thali: 'vegetarian thali restaurant', global: 'vegan fusion restaurant',
    street: 'vegetarian chaat street food', north: 'pure veg north indian restaurant', cafe: 'cafe', bar: 'pub with vegetarian food' };
  function buildQueries(mode, craving, shares) {
    const qs = [E.MODES[mode].query];
    if (mode === 'meal') qs.push('vegetarian restaurant');
    if (craving) qs.push('vegetarian ' + craving);
    else if (mode === 'meal') {
      const fams = Object.keys(E.FAMILIES).filter(f => !['cafe', 'bar', 'street'].includes(f));
      const rare = fams.filter(f => !shares.top.includes(f)).sort((a, b) => shares.share(a) - shares.share(b));
      const pick = rare[Math.floor(Math.random() * Math.min(3, rare.length))] || 'asian';
      qs.push(RARE_QUERY[pick]);
    }
    return qs.slice(0, 3);
  }

  // ---------- Form ----------
  let lastScored = [], lastCtx = null, currentOrigin = null;

  function originChoices() {
    const o = [];
    if (S.profile.home) o.push({ id: 'home', label: 'Home' + (S.profile.home.label ? ' (' + S.profile.home.label + ')' : ''), lat: S.profile.home.lat, lng: S.profile.home.lng });
    S.profile.areas.forEach((a, i) => o.push({ id: 'a' + i, label: a.label, lat: a.lat, lng: a.lng }));
    o.push({ id: 'here', label: 'Where I am now' });
    return o;
  }
  function renderForm() {
    $('#where').innerHTML = originChoices().map(o => '<option value="' + o.id + '">' + esc(o.label) + '</option>').join('');
    $('#occasion').innerHTML = Object.entries(E.OCCASIONS).map(([k, v]) => '<option value="' + k + '">' + esc(v.label) + '</option>').join('');
    $('#cuisine').innerHTML = '<option value="">Any, steer me somewhere new</option>' + Object.entries(E.FAMILIES).map(([k, v]) => '<option value="' + k + '">' + esc(v) + '</option>').join('');
    const w = E.defaultWhen(new Date());
    $('#when').value = toLocalInput(w);
    $('#group').value = S.profile.group || 2;
    setModeForSlot(w);
  }
  function toLocalInput(d) { const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function setModeForSlot(d) {
    const slot = E.slotFor(d).id;
    const def = { breakfast: 'quick', brunch: 'cafe', lunch: 'meal', evening: 'cafe', dinner: 'meal', late: 'drinks' }[slot];
    const r = document.querySelector('input[name=mode][value=' + def + ']'); if (r) r.checked = true;
    $('#slotNote').textContent = E.slotFor(d).label + ' slot';
  }

  async function getOrigin(id) {
    if (id !== 'here') return originChoices().find(o => o.id === id);
    if (!navigator.geolocation) throw new Error('This browser cannot share location. Add an area in Settings.');
    const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }));
    return { id: 'here', label: 'where you are', lat: pos.coords.latitude, lng: pos.coords.longitude };
  }

  async function run(ev) {
    ev.preventDefault();
    const btn = $('#go'); btn.disabled = true; btn.textContent = 'Searching';
    $('#results').innerHTML = '<p class="muted">Looking for places and scoring them on your phone.</p>';
    try {
      const origin = await getOrigin($('#where').value);
      currentOrigin = origin;
      const mode = document.querySelector('input[name=mode]:checked').value;
      const occasion = $('#occasion').value, O = E.OCCASIONS[occasion];
      const arrival = new Date($('#when').value);
      if (isNaN(arrival)) throw new Error('Pick a date and time.');
      const shares = E.familyShares(S.been);
      const craving = $('#craving').value.trim();
      const cuisine = $('#cuisine').value;
      const radius = O.drive ? 15 : Math.max(3, O.km);
      const notes = [];
      const [g, o] = await Promise.all([
        S.profile.googleKey ? searchGoogle(buildQueries(mode, craving || (cuisine ? RARE_QUERY[cuisine].replace(/^vegetarian /, '') : ''), shares), origin, radius).catch(e => { notes.push('Google search failed: ' + e.message); return []; }) : Promise.resolve([]),
        searchOsm(origin, Math.min(radius, 8)).catch(e => { notes.push('OpenStreetMap search failed: ' + e.message); return []; })
      ]);
      if (!S.profile.googleKey) notes.push('OpenStreetMap mode: no ratings or reviews, so picks lean on veg tags, distance and novelty. Add a Google key in Settings for ratings.');
      const places = merge(g, o);
      const beenMap = {}, beenByName = {};
      for (const b of S.been) { if (b.key) beenMap[b.key] = b; beenByName[E.normName(b.name)] = b; }
      const ctx = {
        mode, occasion, mood: $('#mood').value, arrival, origin, now: new Date(), been: beenMap, beenByName,
        wantKeys: new Set(S.want.filter(w => w.status !== 'Been' && w.key).map(w => w.key)),
        wantNames: new Set(S.want.filter(w => w.status !== 'Been').map(w => E.normName(w.name))),
        shares, suggested: S.suggested, overrides: S.overrides, cuisineFilter: cuisine, allowRecent: $('#allowRecent').checked,
        group: +$('#group').value || 2
      };
      const scored = places.map(p => E.scorePlace(p, ctx)).sort((a, b) => b.total - a.total);
      lastScored = scored; lastCtx = ctx;
      const picks = E.pickThree(scored, ctx);
      for (const x of picks) S.suggested[x.s.key] = today();
      save('suggested');
      renderResults(picks, scored, ctx, notes, g.length > 0, o.length > 0); renderSettings();
    } catch (e) {
      $('#results').innerHTML = '<p class="warn">' + esc(e.message || 'Something went wrong') + '</p>';
    } finally { btn.disabled = false; btn.textContent = 'Find three places'; }
  }

  function ratingLine(s) {
    const p = s.p, bits = [];
    if (p.rating) bits.push(p.rating.toFixed(1) + ' Google (' + p.ratingCount.toLocaleString('en-IN') + ')');
    bits.push(s.cost ? '₹' + s.cost.toLocaleString('en-IN') + ' for two, approx' : 'price not listed');
    bits.push(s.open.known ? s.open.label : 'hours not listed');
    bits.push(s.veg.label);
    return bits.join(' · ');
  }
  function bookLinks(p) {
    const n = encodeURIComponent(p.name);
    return '<a href="' + esc(p.url) + '" target="_blank" rel="noopener">Open in ' + (p.source === 'google' ? 'Google Maps' : 'OpenStreetMap') + '</a>' +
      '<a href="https://www.swiggy.com/dineout" target="_blank" rel="noopener">Swiggy Dineout</a>' +
      '<a href="https://www.district.in/dining" target="_blank" rel="noopener">District</a>' +
      '<span class="muted small">Search "' + esc(p.name) + '" there for offers.</span>';
  }

  function renderResults(picks, scored, ctx, notes, gotGoogle, gotOsm) {
    const head = E.slotFor(ctx.arrival).label + ' · ' + ctx.arrival.toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' · ' + ctx.group + ' people · ' + E.MODES[ctx.mode].label + ' · ' + E.OCCASIONS[ctx.occasion].label + ' · from ' + currentOrigin.label;
    let h = '<h2 class="rh">' + esc(head) + '</h2>';
    if (notes.length) h += notes.map(n => '<p class="note">' + esc(n) + '</p>').join('');
    if (!picks.length) {
      const reasons = {};
      scored.forEach(s => s.fails.forEach(f => { reasons[f] = (reasons[f] || 0) + 1; }));
      const top = Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, n]) => n + ' ' + r).join(', ');
      h += '<p class="warn">Nothing passed the rules this time' + (scored.length ? ' (' + esc(top) + ')' : ', no places came back') + '. Try another time, a wider occasion or "show recent picks".</p>';
    }
    h += picks.map((x, i) => {
      const s = x.s, p = s.p;
      return '<article class="pick" data-key="' + esc(s.key) + '">' +
        '<div class="ph"><span class="num">' + (i + 1) + '</span><div><div class="slot">' + esc(x.slot) + ' · ' + s.total + '</div>' +
        '<h3>' + esc(p.name) + '</h3><div class="muted small">' + esc(E.FAMILIES[s.fam]) + ' · ' + s.km.toFixed(1) + ' km by road, approx</div></div></div>' +
        '<p class="line">' + esc(ratingLine(s)) + '</p>' +
        (E.whyLine(s) ? '<p class="why">' + esc(E.whyLine(s)) + '.</p>' : '') +
        (s.veg.pure ? '' : '<p class="why">Order strictly veg: no egg, fish sauce or mushroom. For desserts, check egg.</p>') +
        '<div class="links">' + bookLinks(p) + '</div>' +
        '<div class="acts"><button type="button" data-act="been">We went</button><button type="button" data-act="want">Want to go</button>' +
        '<button type="button" data-act="pure">Confirm pure veg</button><button type="button" data-act="notveg">Not veg enough</button></div>' +
        '</article>';
    }).join('');
    h += '<details class="all"><summary>All ' + scored.length + ' places scored</summary><div class="scroll"><table><thead><tr><th>Place</th><th>Score</th><th>Km</th><th>Why out</th></tr></thead><tbody>' +
      scored.slice(0, 80).map(s => '<tr><td>' + esc(s.p.name) + '</td><td class="r">' + s.total + '</td><td class="r">' + s.km.toFixed(1) + '</td><td>' + esc(s.fails.join('; ')) + '</td></tr>').join('') +
      '</tbody></table></div></details>';
    h += '<p class="attr">' + (gotGoogle ? 'Places data powered by Google. ' : '') + (gotOsm ? 'Map data © OpenStreetMap contributors.' : '') + '</p>';
    $('#results').innerHTML = h;
  }

  function findScored(key) { return lastScored.find(s => s.key === key); }
  function onPickAction(e) {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const key = b.closest('.pick').dataset.key, s = findScored(key); if (!s) return;
    const p = s.p, act = b.dataset.act;
    if (act === 'been') { openBeenDialog({ key, name: p.name, family: s.fam, lat: p.lat, lng: p.lng }); }
    if (act === 'want') {
      if (!S.want.some(w => w.key === key)) { S.want.unshift({ key, name: p.name, family: s.fam, added: today(), status: 'Want to go', lat: p.lat, lng: p.lng, coordsAt: Date.now() }); save('want'); }
      toast('Added ' + p.name + ' to Want to go'); renderTracker();
    }
    if (act === 'pure' || act === 'notveg') {
      S.overrides[key] = Object.assign({}, S.overrides[key], { veg: act === 'pure' ? 'pure' : 'mixed' }); save('overrides');
      toast(act === 'pure' ? 'Noted: pure veg' : 'Noted: serves non-veg, it can still appear as the one mixed pick');
    }
  }

  // ---------- Tracker ----------
  let editing = null;
  function openBeenDialog(item) {
    editing = item;
    const ex = S.been.find(b => (item.key && b.key === item.key) || E.normName(b.name) === E.normName(item.name));
    $('#bdName').textContent = item.name;
    $('#bdVerdict').value = ex ? ex.verdict || 'Fine' : 'Fine';
    $('#bdWith').value = ''; $('#bdNotes').value = ex ? ex.notes || '' : '';
    $('#bdDate').value = today();
    $('#beenDlg').hidden = false;
  }
  async function saveBeen(e) {
    e.preventDefault();
    const it = editing; if (!it) return;
    let ex = S.been.find(b => (it.key && b.key === it.key) || E.normName(b.name) === E.normName(it.name));
    if (!ex) { ex = { key: it.key || '', name: it.name, family: it.family || E.familyOf({ name: it.name }), visits: 0 }; S.been.unshift(ex); }
    ex.visits = (ex.visits || 0) + 1;
    ex.lastVisit = $('#bdDate').value || today();
    ex.verdict = $('#bdVerdict').value;
    const w = $('#bdWith').value.trim(); if (w) ex.wentWith = [...new Set((ex.wentWith || '').split(',').map(x => x.trim()).filter(Boolean).concat(w))].join(', ');
    ex.notes = $('#bdNotes').value.trim();
    if (it.lat != null && it.key && it.key.startsWith('g:')) { ex.lat = it.lat; ex.lng = it.lng; ex.coordsAt = Date.now(); }
    const wi = S.want.find(x => (it.key && x.key === it.key) || E.normName(x.name) === E.normName(it.name)); if (wi) wi.status = 'Been';
    await save('been'); await save('want');
    $('#beenDlg').hidden = true; editing = null;
    toast('Saved: ' + ex.name + ', ' + ex.visits + (ex.visits === 1 ? ' visit' : ' visits'));
    renderTracker();
  }

  function renderTracker() {
    const fam = f => esc(E.FAMILIES[f] || '');
    $('#beenList').innerHTML = S.been.length ? S.been.map((b, i) =>
      '<li><div><strong>' + esc(b.name) + '</strong> <span class="badge v-' + esc((b.verdict || '').toLowerCase()) + '">' + esc(b.verdict || '') + '</span>' +
      '<div class="muted small">' + fam(b.family) + ' · ' + (b.visits || 0) + (b.visits === 1 ? ' visit' : ' visits') + (b.lastVisit ? ' · last ' + esc(b.lastVisit) : '') + (b.wentWith ? ' · with ' + esc(b.wentWith) : '') + '</div>' +
      (b.notes ? '<div class="small">' + esc(b.notes) + '</div>' : '') + '</div>' +
      '<div class="row"><button type="button" data-b="visit" data-i="' + i + '">Went again</button><button type="button" data-b="del" data-i="' + i + '" class="ghost">Remove</button></div></li>').join('')
      : '<li class="muted">No places yet. Tap "We went" on a pick, or add one below.</li>';
    const open = S.want.filter(w => w.status !== 'Been');
    $('#wantList').innerHTML = open.length ? open.map(w => {
      const i = S.want.indexOf(w);
      return '<li><div><strong>' + esc(w.name) + '</strong><div class="muted small">' + fam(w.family) + ' · added ' + esc(w.added || '') + (w.why ? ' · ' + esc(w.why) : '') + '</div></div>' +
        '<div class="row"><button type="button" data-w="went" data-i="' + i + '">We went</button><button type="button" data-w="del" data-i="' + i + '" class="ghost">Remove</button></div></li>';
    }).join('') : '<li class="muted">Your list is empty. Picks on it get a 10 point boost.</li>';
    const shares = E.familyShares(S.been);
    $('#famStats').textContent = shares.total ? 'Most visited: ' + shares.top.map(f => E.FAMILIES[f]).join(' and ') + '. Picks steer away from these.' : '';
  }
  function onTrackerClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    const i = +b.dataset.i;
    if (b.dataset.b === 'visit') openBeenDialog(S.been[i]);
    if (b.dataset.b === 'del') { if (b.dataset.armed) { S.been.splice(i, 1); save('been'); renderTracker(); } else { b.dataset.armed = '1'; b.textContent = 'Tap to confirm'; } }
    if (b.dataset.w === 'went') openBeenDialog(S.want[i]);
    if (b.dataset.w === 'del') { if (b.dataset.armed) { S.want.splice(i, 1); save('want'); renderTracker(); } else { b.dataset.armed = '1'; b.textContent = 'Tap to confirm'; } }
  }
  function addManual(e) {
    e.preventDefault();
    const name = $('#mName').value.trim(); if (!name) return;
    const family = $('#mFam').value || E.familyOf({ name });
    if ($('#mList').value === 'want') { S.want.unshift({ key: '', name, family, added: today(), status: 'Want to go', why: $('#mWhy').value.trim() }); save('want'); renderTracker(); toast('Added to Want to go'); }
    else openBeenDialog({ key: '', name, family });
    e.target.reset();
  }

  // ---------- Backup ----------
  function exportData() {
    const data = { app: 'dineout-picker', version: 1, exported: new Date().toISOString() };
    for (const k of KEYS) data[k] = S[k];
    if (!$('#exKey').checked) data.profile = Object.assign({}, S.profile, { googleKey: '' });
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'dineout-backup-' + today() + '.json';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  async function importData(file) {
    try {
      const d = JSON.parse(await file.text());
      if (d.app !== 'dineout-picker') throw new Error('Not a Dine-out picker backup');
      const keepKey = S.profile.googleKey;
      for (const k of KEYS) if (d[k] !== undefined) { S[k] = d[k]; await save(k); }
      if (!S.profile.googleKey && keepKey) { S.profile.googleKey = keepKey; await save('profile'); }
      renderAll(); toast('Backup restored: ' + S.been.length + ' places been, ' + S.want.length + ' on your list');
    } catch (e) { toast(e.message || 'Could not read that file'); }
  }

  // ---------- Settings ----------
  function renderSettings() {
    const h = S.profile.home;
    $('#homeNow').textContent = h ? (h.label || 'Home') + ' is set (' + h.lat.toFixed(3) + ', ' + h.lng.toFixed(3) + ')' : 'Not set yet.';
    $('#areaList').innerHTML = S.profile.areas.map((a, i) => '<li>' + esc(a.label) + ' <span class="muted small">' + a.lat.toFixed(3) + ', ' + a.lng.toFixed(3) + '</span> <button type="button" class="ghost" data-a="' + i + '">Remove</button></li>').join('') || '<li class="muted">None yet.</li>';
    $('#gkey').value = S.profile.googleKey || '';
    const m = today().slice(0, 7);
    $('#usage').textContent = (S.usage[m] || 0) + ' Google searches this month. Each pick uses about 3, and India accounts get 7,000 free a month for searches with reviews.';
  }
  function parseLatLng(s) {
    const m = String(s).match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
    return m ? { lat: +m[1], lng: +m[2] } : null;
  }
  async function locate() {
    const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 15000 }));
    return { lat: +pos.coords.latitude.toFixed(4), lng: +pos.coords.longitude.toFixed(4) };
  }
  function renderAll() { renderForm(); renderTracker(); renderSettings(); $('#firstRun').hidden = !!(S.profile.home || S.profile.areas.length); }

  function showTab(id) {
    document.querySelectorAll('.tab').forEach(t => { t.hidden = t.id !== id; });
    document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === id ? 'page' : 'false'));
    window.scrollTo(0, 0);
  }

  async function init() {
    await Store.open(); await loadAll();
    renderAll();
    document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
    $('#form').addEventListener('submit', run);
    $('#when').addEventListener('change', () => { const d = new Date($('#when').value); if (!isNaN(d)) setModeForSlot(d); });
    $('#results').addEventListener('click', onPickAction);
    $('#beenForm').addEventListener('submit', saveBeen);
    $('#bdCancel').addEventListener('click', () => { $('#beenDlg').hidden = true; });
    $('#tracker').addEventListener('click', onTrackerClick);
    $('#manual').addEventListener('submit', addManual);
    $('#mFam').innerHTML = '<option value="">Cuisine (guess from name)</option>' + Object.entries(E.FAMILIES).map(([k, v]) => '<option value="' + k + '">' + esc(v) + '</option>').join('');
    $('#export').addEventListener('click', exportData);
    $('#import').addEventListener('change', e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; });
    $('#homeHere').addEventListener('click', async () => {
      try { const c = await locate(); S.profile.home = Object.assign(c, { label: $('#homeLabel').value.trim() || 'Home' }); await save('profile'); renderAll(); toast('Home saved on this phone'); }
      catch (e) { toast('Location was not shared. Paste coordinates instead.'); }
    });
    $('#homeSet').addEventListener('click', async () => {
      const c = parseLatLng($('#homeCoords').value); if (!c) return toast('Paste coordinates like 12.97, 77.59');
      S.profile.home = Object.assign(c, { label: $('#homeLabel').value.trim() || 'Home' }); await save('profile'); renderAll(); toast('Home saved on this phone');
    });
    $('#areaAdd').addEventListener('click', async () => {
      const label = $('#areaLabel').value.trim(); if (!label) return toast('Name the area first');
      let c = parseLatLng($('#areaCoords').value);
      if (!c) { try { c = await locate(); } catch (e) { return toast('Paste coordinates, or allow location'); } }
      S.profile.areas.push(Object.assign(c, { label })); await save('profile'); $('#areaLabel').value = ''; $('#areaCoords').value = ''; renderAll();
    });
    $('#areaList').addEventListener('click', async e => { const b = e.target.closest('button[data-a]'); if (!b) return; S.profile.areas.splice(+b.dataset.a, 1); await save('profile'); renderAll(); });
    $('#gkeySave').addEventListener('click', async () => { S.profile.googleKey = $('#gkey').value.trim(); await save('profile'); mapsReady = null; toast(S.profile.googleKey ? 'Key saved on this phone' : 'Key removed, using OpenStreetMap only'); });
    $('#wipe').addEventListener('click', async e => {
      const b = e.currentTarget; if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to delete everything'; return; }
      for (const k of KEYS) { await Store.set(k, undefined); }
      location.reload();
    });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  init();
}
