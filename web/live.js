'use strict';

/*
 * Live mode: the same screens as the prototype, on the real Faz3a API.
 *
 * The Render image serves this site at / and the API at /api (one origin, HttpOnly session
 * cookie, X-Faz3a header on writes, WebSocket at /api/ws). Its config.js sets `live: true`.
 * Elsewhere (Vercel, local) config.js says `live: false` and nothing here runs: the prototype
 * keeps its sample data in the browser.
 *
 * The prototype's screens read `state.requests`; here that list is rebuilt from the API
 * (pins nearby, my requests, requests I accepted), and the actions that changed local data
 * call the API instead.
 */
(function liveMode() {
  const CONFIG = window.FAZ3A_CONFIG || {};
  if (!CONFIG.live) return;
  document.body.classList.add('live-mode');

  // ---------------------------------------------------------------- API
  class LiveError extends Error {
    constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
  }
  async function call(method, path, body) {
    const headers = { Accept: 'application/json' };
    if (method !== 'GET') headers['X-Faz3a'] = '1';
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', cache: path.startsWith('/pins?') ? 'no-store' : 'default', body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new LiveError(0, 'offline');
    }
    if (response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new LiveError(response.status, data?.error?.code || 'http_error', data?.error?.message);
    return data;
  }
  const ERRORS = {
    offline: 'ما نجّمناش نوصلو للسيرفور. ثبّت في الاتصال وعاود جرّب.',
    not_authenticated: 'لازمك تدخل لحسابك قبل.',
    forbidden: 'ما عندكش الحق تعمل هالحاجة.',
    cannot_accept_own: 'ما تنجمش تقبل طلبك إنت.',
    not_found: 'الطلب هذا ما عادش موجود.',
    request_taken: 'الطلب هذا لقى شكون يعاون. شوف طلب آخر.',
    already_accepted: 'إنت ديجا قبلت الطلب هذا.',
    not_allowed: 'الحاجة هاذي ما عادش ممكنة للطلب هذا.',
    too_many_open_requests: 'عندك برشة طلبات محلولة. سكّر واحد قبل ما تنشر طلب جديد.',
    renew_limit: 'جدّدت الطلب هذا 3 مرّات. انشر طلب جديد.',
    nickname_taken: 'الاسم هذا مستعمل. اختار اسم آخر.',
    rate_limited: 'برشة محاولات. استنّى شوية وعاود.',
    turnstile_failed: 'التثبّت اللي إنت موش روبو ما نجحش. عاود جرّب.',
    code_invalid: 'الكود غالط. ثبّت فيه وعاود.',
    code_expired: 'الكود وفى وقتو. اطلب كود جديد.',
    email_taken: 'الإيميل هذا عندو حساب. ادخل بكلمة السر، ولا بكود في الإيميل كان نسيتها.',
    bad_credentials: 'الإيميل ولا كلمة السر غالطين.',
    validation_error: 'فمّا معلومة موش صحيحة. ثبّت وعاود.',
    ai_unavailable: 'المساعد الذكي موش متاح توا. عاود جرّب بعد شوية.'
  };
  const errorText = error => ERRORS[error?.code] || 'صار مشكل. جرّب مرّة أخرى.';

  // ---------------------------------------------------------------- catalog
  const URGENCY_OF = { 1: 'flexible', 2: 'today', 3: 'urgent' };
  const URGENCY_TO = { flexible: 1, today: 2, urgent: 3 };
  const NEEDS = {
    flat_tire: { icon: 'car', label: 'تبديل عجلة' },
    breakdown: { icon: 'wrench', label: 'كرهبة طاحت في الثنيّة' },
    blood: { icon: 'droplet', label: 'تبرّع بالدم' },
    wheelchair: { icon: 'heart', label: 'كرسي متحرّك' },
    medicine: { icon: 'pill', label: 'دواء' },
    oxygen: { icon: 'heart', label: 'أكسجين' },
    water: { icon: 'shopping-bag', label: 'ماء' },
    food: { icon: 'shopping-bag', label: 'ماكلة' },
    other_essential: { icon: 'shopping-bag', label: 'حاجة ضرورية' },
    power_outage: { icon: 'zap', label: 'شحن ولا ضوء مقصوص' },
    generator: { icon: 'zap', label: 'مولّد كهرباء' }
  };
  // The form asks for a category only; the API also wants a need inside it.
  function guessNeed(category, text) {
    const t = String(text || '').toLowerCase();
    const has = (...words) => words.some(w => t.includes(w));
    if (category === 'transport') return has('عجل', 'pneu', 'tire', 'roue', 'كاوتش') ? 'flat_tire' : 'breakdown';
    if (category === 'medical') {
      if (has('دم', 'sang', 'blood')) return 'blood';
      if (has('كرسي', 'fauteuil', 'wheelchair')) return 'wheelchair';
      if (has('أكسجين', 'اكسجين', 'oxyg')) return 'oxygen';
      return 'medicine';
    }
    if (category === 'essentials') {
      if (has('ماء', 'eau', 'water')) return 'water';
      if (has('ماكل', 'أكل', 'خبز', 'food', 'nourriture', 'قضية', 'courses')) return 'food';
      return 'other_essential';
    }
    if (category === 'energy') return has('مولّد', 'مولد', 'générateur', 'generator') ? 'generator' : 'power_outage';
    return 'other_essential';
  }

  // The prototype only knew central Tunis. Here the map covers Tunisia.
  Object.assign(AREAS, {
    'La Marsa': [36.8782, 10.3247], 'Ariana': [36.8665, 10.1647], 'Ben Arous': [36.7531, 10.2189],
    'Bizerte': [37.2744, 9.8739], 'Nabeul': [36.4561, 10.7376], 'Sousse': [35.8256, 10.6084],
    'Monastir': [35.7643, 10.8113], 'Kairouan': [35.6781, 10.0963], 'Sfax': [34.7406, 10.7603],
    'Gabès': [33.8815, 10.0982], 'Gafsa': [34.425, 8.7842], 'Djerba': [33.8076, 10.8451]
  });
  Object.assign(AREA_LABELS, {
    'Map point': 'بلاصة اخترتها',
    'My location': 'بلاصتي', 'La Marsa': 'المرسى', 'Ariana': 'أريانة', 'Ben Arous': 'بن عروس',
    'Bizerte': 'بنزرت', 'Nabeul': 'نابل', 'Sousse': 'سوسة', 'Monastir': 'المنستير', 'Kairouan': 'القيروان',
    'Sfax': 'صفاقس', 'Gabès': 'قابس', 'Gafsa': 'قفصة', 'Djerba': 'جربة'
  });
  const TUNISIA = [[30.2, 7.5], [37.6, 11.7]];
  BOUNDS[0] = TUNISIA[0]; BOUNDS[1] = TUNISIA[1];
  const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  if (window.L) {
    // The prototype draws a picture of central Tunis; live mode draws real map tiles instead.
    const imageOverlay = L.imageOverlay;
    L.imageOverlay = function (url, bounds, options) {
      if (String(url).includes('tunis-map')) return L.tileLayer(TILES, { maxZoom: 19, attribution: MAP_ATTRIBUTION });
      return imageOverlay.apply(this, arguments);
    };
  }

  // ---------------------------------------------------------------- helpers
  function ago(iso) {
    const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (minutes < 1) return 'توا';
    if (minutes < 60) return `من ${minutes} دقيقة`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return hours === 1 ? 'من ساعة' : `من ${hours} ساعات`;
    const days = Math.round(hours / 24);
    return days === 1 ? 'البارح' : `من ${days} أيام`;
  }
  const clock = iso => new Date(iso).toLocaleTimeString('ar-TN', { hour: '2-digit', minute: '2-digit' });
  function here() { return AREAS[ui.area] || CENTER; }
  function kmFrom(lat, lon) {
    const [lat0, lon0] = here(), rad = Math.PI / 180;
    const a = Math.sin((lat - lat0) * rad / 2) ** 2 + Math.cos(lat0 * rad) * Math.cos(lat * rad) * Math.sin((lon - lon0) * rad / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }
  function readJson(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; } }
  function writeJson(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Memory only. */ } }

  // ---------------------------------------------------------------- data
  const live = {
    me: null,
    pins: new Map(),      // id -> PinPublic, around the chosen place
    full: new Map(),      // id -> RequestPublic (with description), or null when gone
    mine: new Map(),      // id -> RequestPrivate: my requests and the ones I accepted
    messages: new Map(),  // id -> Message[]
    drafts: new Map(),    // id -> chat text being typed
    box: null,            // [west, south, east, north] the pins were loaded for
    watching: null,
    socket: null
  };
  // Older drafts published before meeting_note was supported may still need sending.
  const MEETINGS = 'faz3a-live-meetings-v1';
  const meetings = readJson(MEETINGS, {});

  function toRecord(source) {
    const need = NEEDS[source.need] || {};
    const role = source.my_role || null;
    const status = source.status === 'confirmed' ? 'completed' : source.status;
    const helpers = source.helpers || [];
    const nickname = source.org_name || source.author?.nickname || 'جار';
    const full = live.full.get(source.id);
    const description = source.description ?? full?.description;
    const r = {
      id: source.id, category: CATEGORIES[source.category] ? source.category : 'essentials', icon: need.icon,
      title: source.title, description: description ?? '',
      area: source.area_label || full?.area_label || 'تونس', distance: kmFrom(source.lat, source.lon),
      age: ago(source.created_at), createdAt: Date.parse(source.created_at), urgency: URGENCY_OF[source.urgency] || 'today',
      nickname, initials: nickname.slice(0, 2).toUpperCase(), helps: 0, official: Boolean(source.is_official),
      volunteers: source.accepted_count || 0, capacity: source.capacity || 1,
      coordinates: [source.lat, source.lon],
      exact: source.exact ? [source.exact.lat, source.exact.lon] : [source.lat, source.lon],
      navigation: source.navigation || null, needed: need.label, status, owner: role === 'author' ? 'me' : 'neighbor'
    };
    const messages = (live.messages.get(source.id) || []).map(m => ({
      id: `m${m.id}`, from: m.mine ? 'me' : 'them', text: m.body, time: clock(m.created_at),
      delivery: m.pending ? 'sending' : m.failed ? 'failed' : 'sent', read: m.read !== false
    }));
    if (role === 'author') {
      r.meeting = meetings[source.id]?.text || 'البلاصة اللي حطّيتها كي نشرت الطلب.';
      r.messages = messages; r.draftMessage = live.drafts.get(source.id) || '';
      if (helpers.length) {
        r.helper = helpers[0].nickname;
        r.helperProfile = { nickname: helpers.map(h => h.nickname).join('، '), helps: 0 };
        const confirmed = helpers.filter(h => h.confirmed_at);
        r.rating = confirmed.length === 1 ? confirmed[0].stars || 0 : 0;
        r.ratingsComplete = confirmed.length > 0 && confirmed.every(h => h.stars);
      }
    } else if (role === 'helper') {
      r.meeting = 'البلاصة بالضبط اللي حطّها صاحب الطلب.';
      const rec = { status, helper: 'me', messages, draftMessage: live.drafts.get(source.id) || '' };
      if (r.official) r.participation = { ...rec, status: status === 'open' ? 'accepted' : status };
      else Object.assign(r, rec, { status });
    }
    return r;
  }

  let rebuildQueued = false;
  function rebuild() {
    rebuildQueued = false;
    const seen = new Set(), records = [];
    const mine = [...live.mine.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    for (const item of mine) { seen.add(item.id); records.push(toRecord(item)); }
    const others = [...live.pins.values()]
      .filter(pin => !seen.has(pin.id) && live.full.get(pin.id) !== null)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    for (const pin of others) { seen.add(pin.id); records.push(toRecord({ ...live.full.get(pin.id), ...pin })); }
    for (const [id, item] of live.full) if (item && !seen.has(id)) records.push(toRecord(item));
    state.requests = records;
    state.history = [];
    updateNavigation();
  }

  function accountDrafts(store, resume, guestSlots) {
    const slots = readJson(draftStorageKey(store), {});
    if (resume && guestSlots.new) {
      slots.new = guestSlots.new;
      try {
        localStorage.setItem(draftStorageKey(store), JSON.stringify(slots));
        delete guestSlots.new;
        writeJson(`${store}:guest`, guestSlots);
      } catch { /* Keep the guest copy if local storage is full. */ }
    }
    return slots;
  }
  async function loadMe(afterSignIn = false) {
    try { live.me = await call('GET', '/me'); } catch (error) { if (error.status !== 401) throw error; live.me = null; }
    authSignedIn = Boolean(live.me);
    try { sessionStorage.setItem(AUTH_SESSION_STORE, String(authSignedIn)); } catch { /* Memory only. */ }
    if (live.me) {
      if (draftOwner !== live.me.id) {
        draftOwner = live.me.id;
        requestDraftSlots = accountDrafts(REQUEST_DRAFT_STORE, afterSignIn && authContext.reason === 'publish-request', requestDraftSlots);
        offerDraftSlots = accountDrafts(OFFER_DRAFT_STORE, afterSignIn && authContext.reason === 'publish-offer', offerDraftSlots);
        requestFormContext = { key: null, editId: null };
        offerFormContext = { key: null, editId: null };
        Object.assign(state.profile, readJson(draftStorageKey(PROFILE), {}));
      }
      state.profile.nickname = live.me.nickname;
      state.profile.confirmed = live.me.confirmed_helps;
      state.profile.rating = live.me.rating;
      state.profile.ratingCount = live.me.rating_count;
      state.profile.trustLevel = live.me.trust_level;
      state.profile.available = live.me.helper?.available ?? state.profile.available;
    }
  }
  async function loadMine() {
    if (!live.me) { live.mine.clear(); return; }
    const [authored, alerts] = await Promise.all([call('GET', '/me/requests'), call('GET', '/me/alerts?include_history=true')]);
    live.mine.clear();
    for (const item of authored) live.mine.set(item.id, item);
    for (const item of alerts.active) live.mine.set(item.id, item);
    for (const item of alerts.history || []) live.mine.set(item.id, { ...item, my_role: 'helper' });
    for (const alert of alerts.alerts) if (!live.mine.has(alert.request.id)) live.full.set(alert.request.id, alert.request);
    sendMeetingNotes();
  }
  // The nearby list follows the chosen place. The map follows the visible bounds.
  function clipToTunisia(bounds) {
    return L.latLngBounds(
      [Math.max(TUNISIA[0][0], bounds.getSouth()), Math.max(TUNISIA[0][1], bounds.getWest())],
      [Math.min(TUNISIA[1][0], bounds.getNorth()), Math.min(TUNISIA[1][1], bounds.getEast())]
    );
  }
  function pinRegions() {
    // Leaflet can briefly report a zero-sized map in list view.
    const nearby = clipToTunisia(L.latLng(here()).toBounds(Math.max(10, ui.radius) * 2000));
    if (!map || !map.getSize().x || !map.getSize().y) return [nearby];
    const bounds = map.getBounds().pad(0.12);
    if (!bounds.overlaps(L.latLngBounds(TUNISIA))) return [nearby];
    const viewport = clipToTunisia(bounds);
    if (nearby.contains(viewport)) return [nearby];
    if (viewport.contains(nearby)) return [viewport];
    return [nearby, viewport];
  }
  function pinQueries(region) {
    // GET /pins accepts at most three degrees per axis, including at country zoom.
    const west = region.getWest(), south = region.getSouth();
    const width = region.getEast() - west, height = region.getNorth() - south;
    const cols = Math.max(1, Math.ceil(width / 2.99)), rows = Math.max(1, Math.ceil(height / 2.99));
    const queries = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const box = [west + width * x / cols, south + height * y / rows,
          west + width * (x + 1) / cols, south + height * (y + 1) / rows];
        queries.push(box.map(n => n.toFixed(6)).join(','));
      }
    }
    return queries;
  }
  let pinFetch = null, loadedRegions = [];
  function covers(regions, wanted) { return wanted.every(area => regions.some(region => region.contains(area))); }
  async function refreshNearby(force = false) {
    if (!window.L) return;
    const regions = pinRegions();
    if (pinFetch && covers(pinFetch.regions, regions)) return pinFetch.promise;
    if (!pinFetch && !force && covers(loadedRegions, regions)) return;
    const job = { regions, changes: new Map() };
    pinFetch = job;
    const bounds = regions.reduce((box, region) => box.extend(region), L.latLngBounds([]));
    live.box = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
    sendSocket({ type: 'view', bbox: live.box });
    job.promise = Promise.all([...new Set(regions.flatMap(pinQueries))].map(box => call('GET', `/pins?bbox=${box}`))).then(pages => {
      if (pinFetch !== job) return;
      const pins = new Map();
      for (const page of pages) {
        for (const { id, properties } of page.features) {
          if (properties.status === 'open') pins.set(id, properties);
        }
      }
      // Events received after the snapshot started are newer, including removals.
      for (const [id, pin] of job.changes) { if (pin) pins.set(id, pin); else pins.delete(id); }
      if (live.me && placeChosen && loadedRegions.length) {
        for (const pin of pins.values()) {
          if (!live.pins.has(pin.id) && loadedRegions.some(region => region.contains([pin.lat, pin.lon]))) notifyNearbyPin(pin);
        }
      }
      job.changed = demo.nearby !== 'normal' || pins.size !== live.pins.size ||
        [...pins].some(([id, pin]) => JSON.stringify(pin) !== JSON.stringify(live.pins.get(id)));
      live.pins = pins;
      loadedRegions = regions;
      demo.nearby = 'normal';
    }).catch(() => {
      if (pinFetch === job && !loadedRegions.length) { demo.nearby = 'error'; job.changed = true; }
    }).finally(() => {
      if (pinFetch !== job) return;
      pinFetch = null;
      if (!job.changed) return;
      rebuild();
      if (route() === 'nearby') renderNearbyResults();
    });
    return job.promise;
  }
  async function ensureFull(id) {
    if (live.full.has(id) || live.mine.has(id)) return;
    try { live.full.set(id, await call('GET', `/requests/${id}`)); } catch (error) {
      if (error.status === 404 || error.status === 422) live.full.set(id, null);
      else {
        if (!findRequest(id) && route() === `request/${id}`) {
          app.innerHTML = `<section class="page-view detail-view">${pageHeading('', '', 'nearby')}<div class="panel empty-state" role="status"><p>${errorText(error)}</p><button class="btn primary" data-action="retry-request">نعاود نجرّب</button></div></section>`;
        }
        return;
      }
    }
    rebuild();
    if (route() === `request/${id}`) render();
  }
  const messageCursors = new Map(), messageLoads = new Set();
  async function ensureMessages(id, force = false) {
    if (!live.mine.has(id) || messageLoads.has(id) || (!force && messageCursors.has(id))) return;
    messageLoads.add(id);
    let changed = false;
    try {
      let after = messageCursors.get(id) || 0;
      while (true) {
        const rows = await call('GET', `/requests/${id}/messages?after=${after}`);
        if (!live.mine.has(id)) return;
        const messages = live.messages.get(id) || [];
        const known = new Set(messages.map(m => m.id));
        for (const row of rows) {
          if (!known.has(row.id)) { messages.push({ ...row, read: true }); changed = true; }
        }
        messages.sort((a, b) => (Number(a.id) || Infinity) - (Number(b.id) || Infinity));
        live.messages.set(id, messages);
        after = rows.at(-1)?.id ?? after;
        messageCursors.set(id, after);
        if (rows.length < 500) break;
      }
    } catch { /* The next foreground sync retries from the last fetched page. */ }
    finally { messageLoads.delete(id); }
    if (!changed) return;
    rebuild();
    if (route() === `active/${id}` && !document.getElementById('message-list')) renderActive(id);
    else refreshFlowMessages(id);
  }
  let syncingRequest = false;
  async function syncActiveRequest(refreshStatus) {
    const [screen, id] = route().split('/');
    if (screen !== 'active' || !live.me || !liveReady || syncingRequest) return;
    syncingRequest = true;
    try {
      const before = live.mine.get(id);
      if (refreshStatus) await refreshMine();
      if (route() !== `active/${id}`) return;
      const current = live.mine.get(id);
      if (before?.status !== current?.status || before?.accepted_count !== current?.accepted_count) renderActive(id);
      if (current && (current.status !== 'open' || current.accepted_count > 0)) await ensureMessages(id, true);
    } finally { syncingRequest = false; }
  }
  function setMine(view) { if (view?.my_role) { live.mine.set(view.id, view); live.full.delete(view.id); } }

  // ---------------------------------------------------------------- realtime
  let socketDelay = 1000;
  function sendSocket(message) { if (live.socket?.readyState === 1) live.socket.send(JSON.stringify(message)); }
  function connectSocket() {
    if (live.socket && live.socket.readyState < 2) return;
    let socket;
    try { socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`); } catch { return; }
    live.socket = socket;
    socket.onopen = () => {
      socketDelay = 1000;
      if (live.box) sendSocket({ type: 'view', bbox: live.box });
      if (live.watching) sendSocket({ type: 'watch', request_id: live.watching });
      refreshNearby(true);
      syncActiveRequest(true);
    };
    socket.onmessage = event => { try { onEvent(JSON.parse(event.data)); } catch { /* Ignore a bad frame. */ } };
    socket.onclose = () => {
      if (live.socket !== socket) return;
      live.socket = null;
      setTimeout(connectSocket, socketDelay);
      socketDelay = Math.min(socketDelay * 2, 30000);
    };
  }
  function watch(id) {
    if (live.watching === id) return;
    live.watching = id;
    sendSocket({ type: 'watch', request_id: id });
  }
  function scheduleRebuild(id) {
    if (rebuildQueued) return;
    rebuildQueued = true;
    requestAnimationFrame(() => {
      rebuild();
      const current = route();
      if (current === 'nearby') renderNearbyResults();
      else if (current === 'activity' || (id && (current === `request/${id}` || current === `active/${id}`))) render();
    });
  }
  const NOTICES = {
    accepted_by: 'فمّا شكون قبل يعاونك! تنجم تحكي معاه توا.',
    withdrawn: 'المعاون انسحب. طلبك رجع ظاهر للجيران.',
    confirmed: 'المعاونة تأكّدت. يعطيك الصحة!',
    taken: 'الطلب هذا لقى شكون يعاون.',
    no_helper_yet: 'مازال ما لقينا حتى معاون. نوسّعو البحث شوية.'
  };
  let pinNoticeTimer;
  const noticedPins = new Set();
  function notifyNearbyPin(pin) {
    if (!live.me || !placeChosen || kmFrom(pin.lat, pin.lon) > 10 || noticedPins.has(pin.id)) return;
    call('GET', `/requests/${pin.id}`).then(request => {
      if (live.me && request.status === 'open' && request.author?.nickname !== live.me.nickname) showPinNotice(request);
    }).catch(() => {});
  }
  function showPinNotice(request) {
    if (!request?.id || noticedPins.has(request.id) || live.mine.get(request.id)?.my_role === 'author') return;
    noticedPins.add(request.id);
    let notice = document.getElementById('live-pin-notice');
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'live-pin-notice';
      notice.className = 'live-pin-notice';
      notice.addEventListener('click', event => {
        if (event.target.closest('[data-dismiss-pin-notice], a')) notice.remove();
      });
      document.body.append(notice);
    }
    notice.innerHTML = `<a href="#request/${esc(request.id)}" aria-label="شوف طلب المعاونة: ${esc(request.title)}"><span class="live-pin-notice-icon">${icon('map-pin')}</span><span><strong>طلب معاونة جديد قريب منك</strong><span class="live-pin-notice-title" dir="auto">${esc(request.title)}</span></span>${icon('chevron-left')}</a><button type="button" data-dismiss-pin-notice aria-label="سكّر التنبيه">${icon('x')}</button>`;
    clearTimeout(pinNoticeTimer);
    pinNoticeTimer = setTimeout(() => notice.remove(), 9000);
  }
  async function onEvent(event) {
    if (event.type === 'pin.created' || event.type === 'pin.updated') {
      const pin = event.pin.status === 'open' ? event.pin : null;
      pinFetch?.changes.set(event.pin.id, pin);
      if (pin) live.pins.set(pin.id, pin); else live.pins.delete(event.pin.id);
      if (event.type === 'pin.created') notifyNearbyPin(event.pin);
      if (live.full.get(event.pin.id)) live.full.set(event.pin.id, { ...live.full.get(event.pin.id), ...event.pin });
      if (live.mine.has(event.pin.id)) live.mine.set(event.pin.id, { ...live.mine.get(event.pin.id), ...event.pin });
      scheduleRebuild(event.pin.id);
    } else if (event.type === 'pin.removed') {
      pinFetch?.changes.set(event.id, null);
      live.pins.delete(event.id);
      scheduleRebuild(event.id);
    } else if (event.type === 'request.updated') {
      const request = event.request;
      if (request.my_role) setMine(request);
      else if (live.mine.has(request.id)) live.mine.set(request.id, { ...live.mine.get(request.id), ...request });
      else if (live.full.has(request.id)) live.full.set(request.id, request);
      scheduleRebuild(request.id);
    } else if (event.type === 'message.created') {
      const message = { ...event.message, mine: event.message.sender === live.me?.nickname };
      const onScreen = route() === `active/${event.request_id}`;
      if (!live.messages.has(event.request_id)) {
        live.messages.set(event.request_id, []);
        ensureMessages(event.request_id, true);
      }
      const list = live.messages.get(event.request_id);
      if (list.some(m => m.id === message.id)) return;
      const sending = list.find(m => m.pending && m.mine && message.mine && m.body === message.body);
      if (sending) Object.assign(sending, message, { pending: false });
      else list.push({ ...message, read: onScreen || message.mine });
      rebuild();
      if (onScreen) refreshFlowMessages(event.request_id);
      else if (!message.mine) toast('وصلك مساج جديد.');
    } else if (event.type === 'notice') {
      toast(NOTICES[event.kind] || event.message);
      await refreshMine();
      scheduleRebuild(event.request_id);
    } else if (event.type === 'alert.created') {
      const request = event.alert.request;
      live.full.set(request.id, request);
      showPinNotice(request);
      scheduleRebuild(request.id);
    }
  }
  async function refreshMine() { try { await loadMine(); } catch { /* Keep what we have. */ } rebuild(); }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (route() === 'nearby') refreshNearby(true);
    if (route().startsWith('active/')) syncActiveRequest(true);
    else refreshMine().then(() => scheduleRebuild(route().split('/')[1]));
    if (!live.socket) connectSocket();
  });

  // Once a helper accepted, the author's private meeting note goes into the chat.
  async function sendMeetingNotes() {
    for (const [id, note] of Object.entries(meetings)) {
      const request = live.mine.get(id);
      if (!request) continue;
      if (note.sent || request.my_role !== 'author' || ['cancelled', 'expired', 'confirmed'].includes(request.status)) {
        if (!['open', 'accepted'].includes(request.status)) { delete meetings[id]; writeJson(MEETINGS, meetings); }
        continue;
      }
      if (request.status !== 'accepted' || !note.text || note.sending) continue;
      note.sending = true;
      try {
        await call('POST', `/requests/${id}/messages`, { body: `بلاصة التلاقي: ${note.text}` });
        note.sent = true; writeJson(MEETINGS, meetings);
        ensureMessages(id, true);
      } catch { /* Try again on the next refresh. */ }
      note.sending = false;
    }
  }

  // ---------------------------------------------------------------- bot check
  let turnstileScript = null;
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    turnstileScript ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      const failed = () => {
        clearTimeout(timer);
        script.onerror = script.onload = null;
        script.remove();
        turnstileScript = null;
        reject(new LiveError(0, 'turnstile_failed'));
      };
      const timer = setTimeout(failed, 15000);
      script.async = true;
      script.onload = () => { clearTimeout(timer); if (window.turnstile) resolve(); else failed(); };
      script.onerror = failed;
      document.head.append(script);
    });
    return turnstileScript;
  }
  async function humanToken(action, host) {
    if (!CONFIG.turnstileSitekey) return 'no-sitekey';
    await loadTurnstile();
    const slot = document.createElement('div');
    slot.className = 'live-turnstile';
    (host || document.body).append(slot);
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new LiveError(0, 'turnstile_failed')), 90000);
        window.turnstile.render(slot, {
          sitekey: CONFIG.turnstileSitekey, action, theme: 'dark', appearance: 'interaction-only',
          callback: token => { clearTimeout(timer); resolve(token); },
          'error-callback': () => { clearTimeout(timer); reject(new LiveError(0, 'turnstile_failed')); }
        });
      });
    } finally {
      setTimeout(() => slot.remove(), 0);
    }
  }

  // ---------------------------------------------------------------- shell
  // Profile details the API doesn't hold yet (bio, skills, blood type, things I can lend) stay in
  // this browser; the nickname and counts come from the API.
  const PROFILE = 'faz3a-live-profile-v1';
  const AUTH_CHANGE = 'faz3a-live-auth-change';
  window.addEventListener('storage', event => {
    if (event.key === AUTH_CHANGE) location.reload();
  });
  save = function liveSave() {
    const { nickname, confirmed, verification, verifyInfo, ...kept } = state.profile;
    if (live.me) writeJson(draftStorageKey(PROFILE), kept);
    updateNavigation();
    clearTimeout(save.timer);
    save.timer = setTimeout(() => syncHelper(), 800);
  };
  flowDemoControls = () => '';
  const baseRender = render;
  render = function liveRender() {
    const current = route();
    if (current.startsWith('request/edit/')) { location.replace(`#active/${current.slice(13)}`); return; }
    if (live.watching && current !== `active/${live.watching}`) watch(null);
    baseRender();
  };

  // ---------------------------------------------------------------- sign in
  // Email + password by default; the emailed code stays as a fallback ("forgot password").
  const auth = { step: 'password', email: '', busy: false, error: '' };
  const onAuthRoute = () => route() === 'auth/login' || route() === 'auth/signup';
  renderAuth = function liveRenderAuth() {
    if (isSignedIn()) { navigate(authSafeRoute(authContext.returnRoute), { replace: true }); return; }
    const context = authContextMessage();
    const signup = route() === 'auth/signup';
    const step = auth.step, code = step === 'code', password = step === 'password';
    const busyLabel = `${icon('loader-circle', 'form-spinner')}استنّى شوية…`;
    const emailField = `<div class="form-field"><label for="live-email">الإيميل</label><input id="live-email" name="email" type="email" dir="ltr" autocomplete="email" value="${esc(auth.email)}" placeholder="nom@exemple.com" required>${signup ? '<span class="field-hint">ما يظهر لحد. الناس تشوف كان اسمك المستعار.</span>' : ''}</div>`;
    let title, intro, fields, submit, links;
    if (password) {
      title = signup ? 'اعمل حساب' : 'ادخل لحسابك';
      intro = signup ? 'إيميل وكلمة سر، و تبدا تعاون ولا تطلب معاونة.' : 'بالإيميل وكلمة السر متاعك.';
      fields = emailField + `<div class="form-field"><label for="live-password">كلمة السر</label><input id="live-password" name="password" type="password" dir="ltr" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="${signup ? 8 : 1}" maxlength="128" required>${signup ? '<span class="field-hint">8 حروف على الأقل.</span>' : ''}</div>`;
      submit = signup ? 'نعمل الحساب' : 'ندخل';
      links = (signup
        ? '<button class="text-button" type="button" data-live-auth="mode-login">عندك حساب؟ ادخل</button>'
        : '<button class="text-button" type="button" data-live-auth="mode-signup">ما عندكش حساب؟ اعمل حساب</button>')
        + '<button class="text-button" type="button" data-live-auth="code-mode">نسيت كلمة السر؟ ادخل بكود في الإيميل</button>';
    } else if (code) {
      title = 'ادخل لحسابك';
      intro = `بعثنالك كود فيه 6 أرقام لـ <bdi dir="ltr">${esc(auth.email)}</bdi>.`;
      fields = `<div class="form-field"><label for="live-code">الكود</label><input id="live-code" name="code" type="text" dir="ltr" inputmode="numeric" autocomplete="one-time-code" placeholder="000000" required></div>`;
      submit = 'ندخل';
      links = '<button class="text-button" type="button" data-live-auth="change">نبدّل الإيميل ولا نعاود نبعث الكود</button><button class="text-button" type="button" data-live-auth="password-mode">نرجع لكلمة السر</button>';
    } else {
      title = 'ادخل بكود';
      intro = 'نبعثولك كود بالإيميل. بعد ما تدخل، تنجم تحط كلمة سر من «حسابي».';
      fields = emailField;
      submit = 'ابعثلي الكود';
      links = '<button class="text-button" type="button" data-live-auth="password-mode">نرجع لكلمة السر</button>';
    }
    app.innerHTML = `<section class="page-view auth-view"><div class="auth-container">
      <button class="back-button auth-back" type="button" data-auth-action="back">${icon('chevron-left')}نرجع</button>
      <div class="auth-heading"><span class="auth-emblem" aria-hidden="true">${icon(password ? 'user' : 'mail')}</span><h1 id="auth-title">${title}</h1><p>${intro}</p></div>
      ${context ? `<p class="auth-context">${icon('info')}<span>${context}</span></p>` : ''}
      ${password && CONFIG.googleClientId ? '<div id="live-google" class="live-google"></div><p class="live-or"><span>ولا</span></p>' : ''}
      <form id="live-auth-form" class="panel auth-form" novalidate aria-labelledby="auth-title" aria-busy="${auth.busy}">
        ${fields}
        <p id="auth-submit-error" class="auth-submit-error" role="alert" ${auth.error ? '' : 'hidden'}>${esc(auth.error)}</p>
        <button class="btn primary full auth-submit" type="submit" ${auth.busy ? 'disabled' : ''}>${auth.busy ? busyLabel : submit}</button>
        <div class="live-auth-links">${links}</div>
      </form>
      <button class="btn ghost full auth-guest-button" type="button" data-auth-action="back">نكمّل من غير حساب</button>
    </div></section>`;
    if (password && CONFIG.googleClientId) mountGoogle();
    requestAnimationFrame(() => document.getElementById(code ? 'live-code' : 'live-email')?.focus({ preventScroll: true }));
  };
  function mountGoogle() {
    const host = document.getElementById('live-google');
    if (!host) return;
    const draw = () => {
      if (!window.google?.accounts?.id || !document.body.contains(host)) return;
      window.google.accounts.id.initialize({ client_id: CONFIG.googleClientId, callback: response => signedIn(call('POST', '/auth/google', { id_token: response.credential })) });
      window.google.accounts.id.renderButton(host, { theme: 'filled_black', size: 'large', shape: 'pill', width: Math.min(360, host.clientWidth || 320), locale: 'ar' });
    };
    if (window.google?.accounts?.id) { draw(); return; }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client'; script.async = true; script.onload = draw;
    document.head.append(script);
  }
  async function signedIn(promise) {
    auth.busy = true; auth.error = '';
    if (route() === 'auth/login' || route() === 'auth/signup') renderAuth();
    try {
      live.me = await promise;
      authSignedIn = true;
      try { sessionStorage.setItem(AUTH_SESSION_STORE, 'true'); } catch { /* Memory only. */ }
      await loadMe(true);
      writeJson(AUTH_CHANGE, crypto.randomUUID());
      await refreshMine();
      adoptHelper(); syncHelper();
      reconnectSocket();
      Object.assign(auth, { step: 'password', busy: false, error: '' });
      const destination = authSafeRoute(authContext.returnRoute);
      try { sessionStorage.removeItem(AUTH_RETURN_STORE); } catch { /* Nothing stored. */ }
      navigate(destination, { replace: true });
      toast(`مرحبا بيك ${live.me.nickname}!`);
    } catch (error) {
      auth.busy = false; auth.error = errorText(error);
      if (route() === 'auth/login' || route() === 'auth/signup') renderAuth();
    }
  }
  function reconnectSocket() {
    const socket = live.socket;
    live.socket = null;
    socket?.close();
    connectSocket();
  }
  async function submitAuth(form) {
    if (auth.busy) return;
    if (auth.step === 'password') {
      const signup = route() === 'auth/signup';
      const email = form.elements.email.value.trim(), password = form.elements.password.value;
      auth.email = email;
      if (!/^\S+@\S+\.\S+$/.test(email)) { auth.error = 'اكتب إيميل صحيح.'; renderAuth(); return; }
      if (signup && password.length < 8) { auth.error = 'كلمة السر لازم فيها 8 حروف على الأقل.'; renderAuth(); return; }
      if (!password) { auth.error = 'اكتب كلمة السر.'; renderAuth(); return; }
      if (!signup) { signedIn(call('POST', '/auth/password/login', { email, password })); return; }
      auth.busy = true; auth.error = ''; renderAuth();
      let token;
      try { token = await humanToken('password_register', document.getElementById('live-auth-form')); }
      catch (error) { auth.busy = false; auth.error = errorText(error); if (onAuthRoute()) renderAuth(); return; }
      signedIn(call('POST', '/auth/password/register', { email, password, turnstile_token: token }));
      return;
    }
    if (auth.step === 'email') {
      const email = form.elements.email.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { auth.error = 'اكتب إيميل صحيح.'; renderAuth(); return; }
      auth.email = email; auth.busy = true; auth.error = ''; renderAuth();
      try {
        const token = await humanToken('email_start', document.getElementById('live-auth-form'));
        await call('POST', '/auth/email/start', { email, turnstile_token: token });
        auth.step = 'code';
      } catch (error) { auth.error = errorText(error); }
      auth.busy = false;
      if (onAuthRoute()) renderAuth();
      return;
    }
    // Pasted codes can carry spaces or other text; Arabic keyboards type ٠-٩.
    const code = form.elements.code.value
      .replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x06F0))
      .replace(/\D/g, '');
    if (!/^\d{6}$/.test(code)) { auth.error = 'الكود فيه 6 أرقام.'; renderAuth(); return; }
    signedIn(call('POST', '/auth/email/verify', { email: auth.email, code }));
  }
  function captureEmail() { const field = document.getElementById('live-email'); if (field) auth.email = field.value.trim(); }
  async function logout() {
    try { await call('POST', '/auth/logout'); }
    catch (error) { if (error.status !== 401) { toast(errorText(error)); return; } }
    resetAuthState();
    writeJson(AUTH_CHANGE, crypto.randomUUID());
    history.replaceState(null, '', '#nearby');
    location.reload();
  }

  // ---------------------------------------------------------------- nearby and map
  ui.radius = 25;
  const filteredRequestsBase = filteredRequests;
  function discoverable(request) { return live.pins.has(request.id); }
  filteredRequests = function liveFilteredRequests() {
    if (ui.radius === 3) ui.radius = 25; // The prototype's reset value; live distances are larger.
    return filteredRequestsBase().filter(discoverable);
  };
  requestsOnMap = function liveMapRequests() {
    if (!map) return [];
    const visible = map.getBounds();
    return filteredRequestsBase(Infinity).filter(r => discoverable(r) && visible.contains(r.coordinates));
  };
  const showFiltersBase = showFilters;
  showFilters = function liveShowFilters() {
    showFiltersBase();
    const select = document.getElementById('filter-radius');
    if (select) select.innerHTML = [5, 25, 100, 500].map(n => `<option value="${n}" ${ui.radius === n ? 'selected' : ''}>${n === 500 ? 'تونس الكل' : `في حدود ${n} كم`}</option>`).join('');
  };
  const nearbyIntroBase = nearbyIntro;
  nearbyIntro = selected => {
    const intro = nearbyIntroBase(selected).replace(`في حدود ${ui.radius} كم`, ui.radius >= 500 ? 'تونس الكل' : `في حدود ${ui.radius} كم`);
    return placeChosen ? intro : intro.replace(esc(areaLabel(ui.area)), 'اختار حومتك ولا استعمل بلاصتك');
  };
  initMap = function liveInitMap() {
    const element = document.getElementById('map');
    if (!element || !window.L) return;
    map = L.map(element, { zoomControl: false, attributionControl: true, minZoom: 6, maxZoom: 18, maxBounds: TUNISIA, maxBoundsViscosity: 0.8, scrollWheelZoom: true });
    L.tileLayer(TILES, { maxZoom: 19, attribution: MAP_ATTRIBUTION }).addTo(map);
    map.setView(mapCenter, mapZoom);
    map.attributionControl.setPrefix(false).setPosition('bottomleft');
    if (placeChosen) L.marker(here(), { icon: L.divIcon({ className: 'you-marker', html: '<span class="you-dot"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }), title: 'البلاصة اللي اخترتها', keyboard: false }).addTo(map);
    map.on('dragstart zoomstart', () => { mapInteraction++; });
    map.on('moveend', () => {
      renderNearbyResults();
      refreshNearby();
    });
    renderNearbyResults(); refreshNearby(); requestAnimationFrame(() => map?.invalidateSize());
  };
  const renderNearbyBase = renderNearby;
  renderNearby = function liveRenderNearby() {
    renderNearbyBase();
    clearTimeout(nearbyLoadTimer);
    document.querySelector('.filter-button')?.classList.toggle('has-filters', ui.urgency !== 'all' || ui.radius !== 25 || ui.sort !== 'nearest');
    document.getElementById('map')?.setAttribute('aria-label', 'خريطة طلبات المعاونة');
    document.querySelector('[data-action="locate"]')?.setAttribute('aria-label', 'استعمل بلاصتي الحالية');
  };
  // Static maps on the request screens: 3 x 3 map tiles, centred on the point.
  flowApproxMap = function liveApproxMap(r, confirmed = false) {
    const [lat, lon] = confirmed ? r.exact : r.coordinates, zoom = confirmed ? 16 : 14, n = 2 ** zoom;
    const x = (lon + 180) / 360 * n;
    const y = (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n;
    const left = Math.round((x % 1) * 256 + 256), top = Math.round((y % 1) * 256 + 256);
    const tiles = [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => `<img src="https://tile.openstreetmap.org/${zoom}/${Math.floor(x) + dx}/${Math.floor(y) + dy}.png" style="left:${(dx + 1) * 256}px;top:${(dy + 1) * 256}px" alt="" loading="lazy">`)).join('');
    return `<div class="detail-map live-tile-map" role="img" aria-label="${confirmed ? 'خريطة بلاصة التلاقي' : 'خريطة الحومة بالتقريب'}"><div class="live-tiles" style="left:calc(50% - ${left}px);top:calc(50% - ${top}px)">${tiles}</div><span class="approx-circle ${confirmed ? 'precise' : ''}"><span></span></span><span class="approx-label">${confirmed ? 'بلاصة التلاقي' : 'الحومة بالتقريب'}</span>${staticMapCredit()}</div>`;
  };
  let placeChosen = false, placeRevision = 0, mapInteraction = 0, liveReady = false;
  const placeStore = 'faz3a-live-place-v1';
  function inTunisia(point) {
    return Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) &&
      point[0] >= TUNISIA[0][0] && point[0] <= TUNISIA[1][0] && point[1] >= TUNISIA[0][1] && point[1] <= TUNISIA[1][1];
  }
  function locate(onPlace) {
    if (!navigator.geolocation) { onPlace(null); return; }
    navigator.geolocation.getCurrentPosition(
      position => {
        const point = [position.coords.latitude, position.coords.longitude];
        onPlace(inTunisia(point) ? point : null);
      },
      () => onPlace(null),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }
  function useDevicePlace(explicit) {
    const revision = ++placeRevision, interaction = mapInteraction;
    locate(point => {
      if (revision !== placeRevision) return;
      if (!point) {
        if (explicit) toast('ما نجّمناش نحدّدو بلاصتك. ثبّت في إذن الموقع ولا اختار الحومة.');
        return;
      }
      const previous = here();
      AREAS['My location'] = point;
      ui.area = 'My location';
      placeChosen = true;
      writeJson(placeStore, { area: ui.area, point });
      if (draft && !requestFormContext.editId && !requestFormUI.restored && draft.coordinates.every((v, i) => v === previous[i])) {
        draft.area = ui.area; draft.coordinates = [...point];
      }
      if (offerFormDraft && !offerFormContext.editId && !offerFormUI.restored && offerFormDraft.coordinates.every((v, i) => v === previous[i])) {
        offerFormDraft.area = ui.area; offerFormDraft.coordinates = [...point];
      }
      if (explicit || interaction === mapInteraction) {
        mapCenter = point; mapZoom = 15;
        map?.setView(point, mapZoom, { animate: false });
      }
      if (!liveReady) return;
      rebuild();
      if (route() === 'nearby' || route() === 'nearby/offers') render();
      else if (route() === 'request/new' && draftStep === 2) renderCreate();
      else if (route() === 'offer/new' && offerFormStep === 2) renderOfferCreate();
      refreshNearby();
    });
  }
  useSampleLocation = function liveUseLocation() {
    const hint = document.getElementById('picker-status');
    if (!hint || !pickerState) return;
    hint.textContent = 'نلوّجو على بلاصتك…';
    const picker = pickerState;
    locate(point => {
      if (pickerState !== picker) return;
      if (!point) {
        hint.classList.add('inline-location-error');
        hint.innerHTML = `${icon('info')}ما نجّمناش نحدّدو بلاصتك في تونس. اختار المدينة من القائمة ولا اضغط على الخريطة.`;
        return;
      }
      const select = document.getElementById('picker-area');
      pickerState.points['My location'] = point;
      if (select && !select.querySelector('option[value="My location"]')) select.insertAdjacentHTML('afterbegin', '<option value="My location">بلاصتي</option>');
      pickerState.area = 'My location'; pickerState.coords = point;
      if (select) select.value = 'My location';
      pickerMarker?.setLatLng(point); pickerMap?.setView(point, 16);
      hint.classList.remove('inline-location-error');
      hint.textContent = 'لقينا بلاصتك. تنجم تبدّلها بالضغط على الخريطة.';
    });
  };
  const showLocationPickerBase = showLocationPicker;
  showLocationPicker = function liveShowLocationPicker(context) {
    showLocationPickerBase(context);
    pickerState.points = { [pickerState.area]: pickerState.coords };
    const select = document.getElementById('picker-area');
    if (select && ![...select.options].some(option => option.value === pickerState.area)) {
      select.add(new Option(areaLabel(pickerState.area), pickerState.area, true, true));
    }
    const hint = document.getElementById('picker-status');
    if (hint) hint.textContent = 'استعمل بلاصتك، ولا اختار مدينة، ولا اضغط على الخريطة.';
    if (context !== 'draft' && context !== 'offer-draft') {
      // Browsing: a tap on the map moves the search there too.
      requestAnimationFrame(() => pickerMap?.on('click', e => {
        if (!pickerState) return;
        const point = [e.latlng.lat, e.latlng.lng];
        if (!inTunisia(point)) return;
        pickerState.points['Map point'] = point;
        const select = document.getElementById('picker-area');
        if (select && !select.querySelector('option[value="Map point"]')) select.insertAdjacentHTML('afterbegin', '<option value="Map point">بلاصة اخترتها</option>');
        pickerState.area = 'Map point'; pickerState.coords = point;
        if (select) select.value = pickerState.area;
        pickerMarker?.setLatLng(pickerState.coords);
      }));
    }
  };
  const applyPickerBase = applyPicker;
  applyPicker = function liveApplyPicker() {
    const browsing = pickerState && !['draft', 'offer-draft'].includes(pickerState.context);
    if (pickerState) {
      placeRevision++;
      const { area, coords } = pickerState;
      if (browsing) {
        if (area === 'Map point' || area === 'My location') AREAS[area] = [...coords];
        placeChosen = true;
        writeJson(placeStore, { area, point: coords });
      }
    }
    applyPickerBase();
    if (browsing) refreshNearby();
  };

  // ---------------------------------------------------------------- request form
  newDraft = function liveNewDraft() {
    return { category: '', title: '', description: '', urgency: 'today', area: ui.area, meeting: '', coordinates: [...here()] };
  };
  const renderCreateBase = renderCreate;
  renderCreate = function liveRenderCreate(editId) {
    if (editId) { navigate(`active/${editId}`, { replace: true }); return; }
    renderCreateBase();
  };
  advanceDraft = async function liveAdvanceDraft() {
    if (requestFormUI.submitting) return;
    requestFormUI.publishError = '';
    if (draftStep < 3) {
      requestFormUI.errors = requestDraftErrors(draftStep);
      if (draftStep === 1 && draft.title.trim().length > 80) requestFormUI.errors.title = 'العنوان يلزم ما يفوتش 80 حرف.';
      if (draftStep === 1 && draft.description.trim().length > 500) requestFormUI.errors.description = 'التفاصيل يلزم ما يفوتوش 500 حرف.';
      if (Object.keys(requestFormUI.errors).length) { renderCreate(); focusDraftError(); return; }
      draftStep++; persistDraft(); renderCreate(); focusDraftHeading(); return;
    }
    for (const step of [1, 2]) {
      const errors = requestDraftErrors(step);
      if (Object.keys(errors).length) { draftStep = step; requestFormUI.errors = errors; renderCreate(); focusDraftError(); return; }
    }
    persistDraft();
    if (!requireAuth('publish-request', route())) return;
    const submitted = structuredClone(draft), context = { ...requestFormContext };
    requestFormUI.submitting = true;
    renderCreate();
    try {
      const token = await humanToken('post_request', document.getElementById('request-form'));
      const [lat, lon] = submitted.coordinates;
      const suggestion = submitted.aiSuggestion;
      const useSuggestion = suggestion?.category === submitted.category && suggestion.title === submitted.title &&
        suggestion.description === submitted.description && Object.hasOwn(NEEDS, suggestion.need);
      const created = await call('POST', '/requests', {
        category: submitted.category,
        need: useSuggestion ? suggestion.need : guessNeed(submitted.category, `${submitted.title} ${submitted.description}`),
        urgency: URGENCY_TO[submitted.urgency] || 2,
        title: submitted.title.trim().slice(0, 80),
        description: submitted.description.trim().slice(0, 500) || null,
        meeting_note: submitted.meeting.trim() || null,
        lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)),
        turnstile_token: token
      });
      setMine(created); live.pins.set(created.id, created); pinFetch?.changes.set(created.id, created); rebuild();
      delete requestDraftSlots[context.key];
      writeRequestDraftSlots();
      requestFormUI.submitting = false;
      if (requestFormContext.key === context.key) {
        requestFormContext = { key: null, editId: null };
        requestFormUI.restored = false; requestFormUI.errors = {};
        draft = newDraft(); draftStep = 1;
      }
      navigate(`active/${created.id}`);
      toast('طلبك تنشر. الجيران القراب وصلهم تنبيه.');
    } catch (error) {
      requestFormUI.submitting = false;
      requestFormUI.publishError = errorText(error);
      if (/^#request\/new/.test(location.hash)) { renderCreate(); document.getElementById('form-error')?.scrollIntoView({ block: 'center', behavior: 'instant' }); }
      else toast(requestFormUI.publishError);
    }
  };

  // ---------------------------------------------------------------- request screens
  const renderDetailBase = renderDetail;
  renderDetail = function liveRenderDetail(id) {
    if (!findRequest(id) && !live.full.has(id)) {
      app.innerHTML = `<section class="page-view detail-view">${pageHeading('', '', 'nearby')}<div class="panel empty-state" role="status">${icon('loader-circle', 'form-spinner')}<p>نجيبو في الطلب…</p></div></section>`;
      ensureFull(id);
      return;
    }
    renderDetailBase(id);
    ensureFull(id);
    const r = findRequest(id);
    if (r && !isMine(r) && r.status === 'open') {
      const copy = document.querySelector('.detail-actions > p');
      if (copy) copy.textContent = r.official ? 'كي تشارك، تولّي تشوف بلاصة الجمعية وتنجم تحكي معاهم.' : 'كي تقبل، تشوف البلاصة بالضبط وتنجم تحكي مع صاحب الطلب. ما تقبل كان إذا تنجم تمشي.';
    }
  };
  const activeActionsBase = activeActions;
  activeActions = function liveActiveActions(r) {
    const s = statusOf(r), owner = r.owner === 'me', id = r.id;
    if (owner && s === 'completed') {
      const helpers = (live.mine.get(id)?.helpers || []).filter(h => h.confirmed_at);
      if (helpers.length > 1) {
        const rated = helpers.filter(h => h.stars).map(h => `<p><bdi>${esc(h.nickname)}</bdi> · ${h.stars}/5</p>`).join('');
        return rated + (r.ratingsComplete ? '' : flowButton('rate', id, 'نقيّم معاون', 'secondary', 'star'));
      }
    }
    if (owner && s === 'open' && r.official && r.volunteers > 0) return flowButton('open-chat', id, 'نحلّ المحادثة', 'secondary', 'message-circle');
    if (owner && s === 'open') return `<p class="flow-waiting-line">${icon('bell')}كي يقبل جار يعاونك، تلقاه هنا.</p>`;
    if (owner && s === 'accepted') return `<div class="flow-actions">${flowButton('complete', id, 'المعاونة وصلتني', 'primary', 'check-circle')}${flowButton('open-chat', id, 'نحلّ المحادثة', 'secondary', 'message-circle')}</div>`;
    if (!owner && s === 'accepted') return `<div class="flow-actions">${flowButton('meeting', id, 'شوف البلاصة بالضبط', 'primary', 'navigation')}${flowButton('open-chat', id, 'نحلّ المحادثة', 'secondary', 'message-circle')}</div><p class="flow-waiting-line">${icon('clock')}كي تكمّل، صاحب الطلب يأكّد المعاونة.</p>`;
    if (!owner && s === 'completed') return `<div class="flow-actions"><a class="btn primary" href="#nearby">نرجع للطلبات</a></div>`;
    return activeActionsBase(r);
  };
  const renderActiveBase = renderActive;
  renderActive = function liveRenderActive(id) {
    for (const m of live.messages.get(id) || []) m.read = true;
    if (!live.mine.has(id) && live.me) {
      app.innerHTML = `<section class="page-view active-view">${pageHeading('', '', 'activity')}<div class="panel empty-state" role="status">${icon('loader-circle', 'form-spinner')}<p>نجيبو في التفاصيل…</p></div></section>`;
      refreshMine().then(() => { if (route() === `active/${id}`) { if (live.mine.has(id)) render(); else navigate(`request/${id}`, { replace: true }); } });
      return;
    }
    rebuild();
    renderActiveBase(id);
    const r = findRequest(id);
    if (r && isMine(r)) {
      watch(id);
      if (flowConfirmed(r) || flowClosed(r)) ensureMessages(id);
    }
  };
  const showMeetingPointBase = showMeetingPoint;
  showMeetingPoint = async function liveShowMeetingPoint(id) {
    showMeetingPointBase(id);
    let r = findRequest(id);
    if (!r?.navigation) {
      try { const location = await call('GET', `/requests/${id}/location`); const view = live.mine.get(id); if (view) { view.exact = location.exact; view.navigation = location.navigation; rebuild(); r = findRequest(id); } } catch { return; }
    }
    const body = modalRoot.querySelector('.modal-body');
    if (!body || !r?.navigation) return;
    body.insertAdjacentHTML('beforeend', `<div class="flow-actions live-navigation"><a class="btn primary" href="${esc(r.navigation.google_maps)}" target="_blank" rel="noopener">${icon('navigation')}Google Maps</a><a class="btn secondary" href="${esc(r.navigation.waze)}" target="_blank" rel="noopener">${icon('external-link')}Waze</a></div>`);
    body.querySelector('.field-hint')?.remove();
  };

  function unratedHelpers(id) {
    return (live.mine.get(id)?.helpers || []).filter(h => h.confirmed_at && !h.stars);
  }
  const openRatingBase = openRating;
  openRating = function liveOpenRating(id) {
    const helpers = unratedHelpers(id);
    if (!helpers.length) return;
    openRatingBase(id);
    if ((live.mine.get(id)?.helpers.length || 0) > 1) {
      const options = helpers.map(h => `<option value="${esc(h.nickname)}">${esc(h.nickname)}</option>`).join('');
      document.querySelector('.rating-stars')?.insertAdjacentHTML('beforebegin', `<div class="form-field"><label for="rating-helper">شكون تحب تقيّم؟</label><select id="rating-helper">${options}</select></div>`);
    }
  };
  async function liveSend(id, text) {
    const value = String(text || '').trim().slice(0, 1000);
    if (!value) return;
    if (!live.messages.has(id)) live.messages.set(id, []);
    const list = live.messages.get(id);
    const message = { id: `tmp${Date.now()}`, body: value, mine: true, created_at: new Date().toISOString(), pending: true, read: true };
    list.push(message);
    live.drafts.delete(id);
    const input = document.getElementById('message-input');
    if (input && input.dataset.flowChat === id) input.value = '';
    rebuild(); refreshFlowMessages(id);
    try {
      const saved = await call('POST', `/requests/${id}/messages`, { body: value });
      if (list.some(m => m !== message && m.id === saved.id)) list.splice(list.indexOf(message), 1);
      else Object.assign(message, saved, { mine: true, pending: false });
    } catch (error) {
      message.pending = false; message.failed = true;
      toast(error.code === 'not_allowed' ? 'المحادثة تسكّرت.' : 'المساج ما تبعثش. تنجم تعاود.');
    }
    rebuild(); refreshFlowMessages(id);
  }
  async function act(button, work, done) {
    if (button) button.disabled = true;
    try { const result = await work(); await done?.(result); }
    catch (error) { toast(errorText(error)); }
    finally { if (button?.isConnected) button.disabled = false; }
  }

  // ---------------------------------------------------------------- events (before the prototype's)
  document.addEventListener('click', event => {
    const target = event.target.closest('button,a[data-action]');
    if (!target || target.disabled) return;
    const stop = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (target.dataset.action === 'retry-request') { stop(); render(); return; }
    const flow = target.dataset.flowAction, id = target.dataset.flowId;
    if (target.dataset.authAction === 'logout') { stop(); logout(); return; }
    const liveAuth = target.dataset.liveAuth;
    if (liveAuth === 'change' || liveAuth === 'code-mode') { stop(); captureEmail(); Object.assign(auth, { step: 'email', error: '' }); renderAuth(); return; }
    if (liveAuth === 'password-mode') { stop(); Object.assign(auth, { step: 'password', error: '' }); renderAuth(); return; }
    if (liveAuth === 'mode-login' || liveAuth === 'mode-signup') { stop(); captureEmail(); auth.error = ''; navigate(liveAuth === 'mode-signup' ? 'auth/signup' : 'auth/login', { replace: true }); return; }
    if (target.dataset.action === 'locate') {
      stop();
      useDevicePlace(true);
      return;
    }
    if (target.dataset.action === 'retry-nearby') { stop(); refreshNearby(true); return; }
    if (target.dataset.action === 'reset-demo' || target.dataset.action === 'scenarios') { stop(); return; }
    if (!flow) return;
    if (flow === 'offer') {
      stop(); closeModal();
      if (!requireAuth('contact-request', `request/${id}`)) return;
      act(target, () => call('POST', `/requests/${id}/accept`), view => {
        setMine(view); rebuild(); navigate(`active/${id}`);
        toast('يعطيك الصحة! توا تنجم تشوف البلاصة وتحكي مع صاحب الطلب.');
      }).then(() => { if (!live.mine.has(id)) { live.full.delete(id); ensureFull(id); } });
      return;
    }
    const r = id && findRequest(id);
    if (!r) return;
    const s = statusOf(r), owner = r.owner === 'me';
    if (flow === 'complete' && owner && s === 'accepted') {
      stop();
      openModal('المعاونة وصلتك؟', '<p>أكّد كان المعاونة اللي تستحقّها وفات. بعد التأكيد، الطلب يتسكّر وتنجم تقيّم اللي عاونك.</p>', '<button class="btn secondary" data-action="close-modal">مازالت</button>' + flowButton('confirm-complete', id, 'إي، وصلتني', 'primary', 'check-circle'));
    } else if (flow === 'confirm-complete' && owner) {
      stop();
      act(target, () => call('POST', `/requests/${id}/confirm`, {}), view => { closeModal(); setMine(view); rebuild(); render(); openRating(id); });
    } else if (flow === 'save-rating' && owner && s === 'completed') {
      stop();
      if (!rating) { document.getElementById('rating-error').textContent = 'اختار نجمة ولا اضغط «نعدّي».'; return; }
      const comment = document.getElementById('rating-comment')?.value.trim().slice(0, 280) || null;
      const helper = document.getElementById('rating-helper')?.value || unratedHelpers(id)[0]?.nickname;
      if (!helper) { closeModal(); render(); return; }
      act(target, () => call('POST', `/requests/${id}/rating`, { helper, stars: rating, comment }), async () => {
        closeModal(); await refreshMine(); render(); toast('التقييم تحفّظ. يعطيك الصحة.');
      });
    } else if (flow === 'confirm-cancel') {
      stop();
      act(target, () => call('POST', `/requests/${id}/${owner ? 'cancel' : 'withdraw'}`, {}), async () => {
        closeModal();
        if (owner) { await refreshMine(); render(); toast('طلبك تلغى.'); }
        else { live.mine.delete(id); live.messages.delete(id); messageCursors.delete(id); await refreshMine(); navigate('activity'); toast('انسحابك تحفّظ. الطلب رجع ظاهر للجيران.'); }
      });
    } else if (flow === 'renew' && owner) {
      stop();
      act(target, () => call('POST', `/requests/${id}/renew`, {}), view => { setMine(view); rebuild(); render(); toast('طلبك تجدّد.'); });
    } else if (flow === 'quick-message') {
      stop(); liveSend(id, target.dataset.flowText);
    } else if (flow === 'retry-message') {
      stop();
      const list = live.messages.get(id) || [];
      const failed = list.find(m => `m${m.id}` === target.dataset.flowMessage && m.failed);
      if (failed) { list.splice(list.indexOf(failed), 1); liveSend(id, failed.body); }
    }
  }, true);
  document.addEventListener('submit', event => {
    if (event.target.id === 'live-auth-form') { event.preventDefault(); event.stopImmediatePropagation(); submitAuth(event.target); return; }
    if (event.target.id === 'message-form') {
      event.preventDefault(); event.stopImmediatePropagation();
      liveSend(event.target.dataset.id, new FormData(event.target).get('message'));
      return;
    }
    if (event.target.id === 'profile-form' && live.me) {
      event.preventDefault(); event.stopImmediatePropagation();
      const data = new FormData(event.target), nickname = String(data.get('nickname') || '').trim();
      if (nickname.length < 2) { document.getElementById('profile-nickname')?.focus(); return; }
      const bio = String(data.get('bio') || '').trim();
      const button = event.target.querySelector('[type="submit"]') || document.querySelector('.modal-footer .btn.primary');
      act(button, () => nickname === live.me.nickname ? live.me : call('PATCH', '/me', { nickname }), me => {
        live.me = { ...live.me, ...me }; state.profile.nickname = live.me.nickname;
        state.profile.bio = bio;
        save();
        closeModal(); renderProfile(); toast('حسابك تبدّل.');
      });
    }
  }, true);
  document.addEventListener('input', event => {
    const id = event.target.dataset?.flowChat;
    if (id) live.drafts.set(id, event.target.value);
  }, true);
  document.addEventListener('change', event => {
    if (event.target.dataset?.preference !== 'available' || !live.me) return;
    const available = event.target.checked;
    state.profile.available = available;
    call('PUT', '/me/helper', { available }).then(() => toast('اختيارك تحفّظ.')).catch(error => { event.target.checked = !available; state.profile.available = !available; toast(errorText(error)); });
    event.stopImmediatePropagation();
  }, true);

  const renderProfileBase = renderProfile;
  renderProfile = function liveRenderProfile() {
    renderProfileBase();
    if (live.me) {
      const has = live.me.has_password;
      document.querySelector('.profile-view .side-column')?.insertAdjacentHTML('beforeend', `<div class="panel live-password"><h2 class="panel-heading">${icon('lock')}كلمة السر</h2><p class="text-muted">${has ? 'بدّل كلمة السر متاع حسابك.' : 'حط كلمة سر باش تدخل بالإيميل وكلمة السر من غير كود.'}</p><form id="live-password-form" novalidate>${has ? '<div class="form-field"><label for="live-current-password">كلمة السر الحالية</label><input id="live-current-password" name="current" type="password" dir="ltr" autocomplete="current-password" maxlength="128" required></div>' : ''}<div class="form-field"><label for="live-new-password">كلمة السر الجديدة</label><input id="live-new-password" name="password" type="password" dir="ltr" autocomplete="new-password" minlength="8" maxlength="128" required><span class="field-hint">8 حروف على الأقل.</span></div><button class="btn secondary full" type="submit">${has ? 'نبدّل كلمة السر' : 'نحفظ كلمة السر'}</button></form></div>`);
    }
    if (!live.me?.is_admin) return;
    document.querySelector('.profile-view .side-column')?.insertAdjacentHTML('afterbegin', `<div class="panel"><h2 class="panel-heading">الإدارة</h2><p>تابع الطلبات، الجمعيات والتقارير في لوحة الإدارة.</p><a class="btn secondary full" href="/admin/">${icon('settings')}لوحة الإدارة</a></div>`);
  };

  document.addEventListener('submit', event => {
    if (event.target.id !== 'live-password-form') return;
    event.preventDefault(); event.stopImmediatePropagation();
    const form = event.target, password = form.elements.password.value;
    if (password.length < 8) { toast('كلمة السر لازم فيها 8 حروف على الأقل.'); return; }
    const body = { password };
    if (form.elements.current) body.current_password = form.elements.current.value;
    act(form.querySelector('button[type="submit"]'), () => call('PUT', '/me/password', body), async () => {
      live.me = await call('GET', '/me').catch(() => ({ ...live.me, has_password: true }));
      toast('كلمة السر تحفظت. تنجم تدخل بيها من توّا.');
      if (route() === 'profile') render();
    });
  }, true);

  // ---------------------------------------------------------------- helper presence (alerts)
  // The routing alerts helpers by help zone or last-seen position, skills and trust. The
  // profile's interests become API skills; the chosen place becomes a help zone.
  const SKILL_OF = { Transport: 'has_car', Medical: 'first_aid', Essentials: 'can_deliver', Energy: 'electrician' };
  const INTEREST_OF = Object.fromEntries(Object.entries(SKILL_OF).map(([k, v]) => [v, k]));
  function apiSkills() {
    const skills = new Set((state.profile.skills || []).map(s => SKILL_OF[s]).filter(Boolean));
    if (state.profile.bloodType) skills.add('blood_donor');
    if ((state.profile.assets || []).some(a => /مولّد|مولد|g[ée]n[ée]rat/i.test(a))) skills.add('has_generator');
    return [...skills].sort();
  }
  let syncedSkills = null, syncedZone = null, lastPosition = 0;
  async function syncHelper() {
    if (!live.me) return;
    const skills = apiSkills(), key = skills.join(',');
    if (syncedSkills !== null && key !== syncedSkills) {
      try { live.me = await call('PUT', '/me/helper', { skills }); syncedSkills = key; } catch { /* Next save retries. */ }
    }
    const [lat, lon] = here(), zoneKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
    const inTunisia = lat > TUNISIA[0][0] && lat < TUNISIA[1][0] && lon > TUNISIA[0][1] && lon < TUNISIA[1][1];
    if (placeChosen && inTunisia && zoneKey !== syncedZone) {
      try {
        live.me = await call('PUT', '/me/zones', { zones: [{ label: areaLabel(ui.area).slice(0, 40) || 'حومتي', lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)), radius_m: 10000 }] });
        syncedZone = zoneKey;
      } catch { /* Next pass retries. */ }
    }
    if (state.profile.available && Date.now() - lastPosition > 10 * 60000) {
      lastPosition = Date.now();
      navigator.permissions?.query({ name: 'geolocation' }).then(status => {
        if (status.state !== 'granted') return;
        navigator.geolocation.getCurrentPosition(p => call('PUT', '/me/position', { lat: p.coords.latitude, lon: p.coords.longitude }).catch(() => {}), () => {}, { maximumAge: 120000, timeout: 30000 });
      }).catch(() => {});
    }
  }
  function adoptHelper() {
    // First visit in this browser: start from what the account already has.
    syncedSkills = [...(live.me?.helper?.skills || [])].sort().join(',');
    if (!readJson(draftStorageKey(PROFILE), null)) state.profile.skills = (live.me?.helper?.skills || []).map(k => INTEREST_OF[k]).filter(Boolean);
    syncedZone = null;
  }

  // ---------------------------------------------------------------- notifications (Web Push)
  const pushReady = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  function base64Key(value) {
    const padded = (value + '='.repeat((4 - value.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
  }
  async function enablePush() {
    if (!pushReady) throw new LiveError(0, 'push_unsupported');
    if (await Notification.requestPermission() !== 'granted') throw new LiveError(0, 'push_denied');
    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const { key } = await call('GET', '/push/public-key');
    if (!key) throw new LiveError(0, 'push_unsupported');
    const subscription = await registration.pushManager.getSubscription() || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64Key(key) });
    const json = subscription.toJSON();
    await call('POST', '/me/push', { endpoint: json.endpoint, keys: json.keys });
  }
  async function disablePush() {
    const registration = pushReady && await navigator.serviceWorker.getRegistration('/');
    const subscription = registration && await registration.pushManager.getSubscription();
    if (!subscription) return;
    await call('DELETE', '/me/push', { endpoint: subscription.endpoint }).catch(() => {});
    await subscription.unsubscribe();
  }
  ERRORS.push_unsupported = 'المتصفّح هذا ما يدعمش التنبيهات. على الآيفون، زيد فزعة للشاشة الرئيسية قبل.';
  ERRORS.push_denied = 'التنبيهات مسكّرة في المتصفّح. حلّها من إعدادات الموقع.';
  document.addEventListener('change', event => {
    if (event.target.dataset?.preference !== 'alerts' || !live.me) return;
    event.stopImmediatePropagation();
    const on = event.target.checked, input = event.target;
    (on ? enablePush() : disablePush()).then(async () => {
      state.profile.alerts = on; save();
      if (on && !live.me.helper?.available) {
        // Alerts only reach helpers who said they are available.
        live.me = await call('PUT', '/me/helper', { available: true }).catch(() => live.me);
        state.profile.available = !!live.me.helper?.available;
        const available = document.querySelector('[data-preference="available"]');
        if (available) available.checked = state.profile.available;
      }
      toast(on ? 'التنبيهات تحلّت. كي يستحق جار قريب معاونة، يوصلك تنبيه.' : 'التنبيهات تسكّرت.');
    }).catch(error => { input.checked = !on; state.profile.alerts = !on; toast(errorText(error)); });
  }, true);
  async function showPushState() {
    // The switch shows whether this browser really receives alerts, not a saved wish.
    const input = document.querySelector('[data-preference="alerts"]');
    if (!input || !live.me) return;
    const registration = pushReady && await navigator.serviceWorker.getRegistration('/').catch(() => null);
    const subscribed = !!(registration && await registration.pushManager.getSubscription().catch(() => null));
    input.checked = subscribed; state.profile.alerts = subscribed;
  }
  const renderProfileWithPush = renderProfile;
  renderProfile = function liveRenderProfileWithPush(...args) { renderProfileWithPush(...args); showPushState(); };

  // ---------------------------------------------------------------- assistant (AI draft)
  let aiBusy = false;
  aiSend = async function liveAiSend(suggestedText) {
    if (aiBusy) return;
    const input = document.getElementById('ai-input');
    if (!input) return;
    const text = String(suggestedText || input.value).trim();
    if (!text) { input.focus(); return; }
    input.value = '';
    aiAddMessage('user', text);
    aiPendingDraft = null;
    const apply = document.querySelector('[data-ai="apply"]');
    if (apply) apply.disabled = true;
    if (!live.me) { aiAddMessage('bot', 'ادخل لحسابك باش تستعمل المساعد الذكي.'); return; }
    aiBusy = true;
    const send = document.querySelector('#ai-form button[type="submit"]');
    if (send) send.disabled = true;
    try {
      const result = await call('POST', '/ai/draft', { text: text.slice(0, 500) });
      aiPendingDraft = { category: result.category, title: result.title.slice(0, 75), description: text, urgency: URGENCY_OF[result.urgency] || 'today' };
      aiPendingDraft.aiSuggestion = { category: result.category, title: aiPendingDraft.title, description: text, need: result.need };
      aiEnableApply();
      aiAddMessage('bot', `فهمت. حضّرتلك طلب في «${CATEGORIES[result.category].label}» (${NEEDS[result.need]?.label || ''}) بالعنوان «${result.title}». زيد بلاصة التلاقي، ثبّت، و انشر.`);
    } catch (error) {
      aiAddMessage('bot', errorText(error));
    } finally {
      aiBusy = false;
      if (send?.isConnected) send.disabled = false;
    }
  };
  aiTalk = function liveAiTalk(button) {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) { aiAddMessage('bot', 'المتصفّح هذا ما يدعمش الإملاء الصوتي. تنجم تكتب طلبك.'); return; }
    if (button.dataset.listening) return;
    const recognition = new Recognition();
    recognition.lang = 'ar-TN';
    recognition.interimResults = false;
    button.dataset.listening = 'true';
    button.classList.add('listening');
    button.querySelector('span').textContent = 'نسمعو فيك…';
    recognition.onresult = event => aiSend(event.results[0][0].transcript);
    recognition.onerror = () => aiAddMessage('bot', 'ما نجّمناش نسمعو طلبك. جرّب مرّة أخرى ولا اكتب الطلب.');
    recognition.onend = () => {
      button.classList.remove('listening');
      delete button.dataset.listening;
      button.querySelector('span').textContent = 'اضغط و احكي';
    };
    try { recognition.start(); }
    catch { recognition.onend(); aiAddMessage('bot', 'ما نجّمناش نشغّلو الميكروفون. اكتب طلبك.'); }
  };

  // ---------------------------------------------------------------- emergencies and reports
  const renderCreateLive = renderCreate;
  renderCreate = function liveRenderCreateWithEmergency(editId) {
    renderCreateLive(editId);
    if (draft.category !== 'medical') return;
    document.getElementById('request-form')?.insertAdjacentHTML('afterbegin', `<div class="live-emergency" role="note">${icon('triangle-alert')}<p><strong>خطر على الحياة؟</strong> عيّط قبل كل شي: <a href="tel:190" dir="ltr">190</a> SAMU · <a href="tel:198" dir="ltr">198</a> الحماية المدنية. فزعة موش خدمة استعجالي.</p></div>`);
  };
  const REASONS = { fake: 'طلب مزيّف', scam: 'تحيّل', abuse: 'كلام ولا تصرّف مسيء', dangerous: 'خطير', other: 'حاجة أخرى' };
  function reportButton(id) { return `<button class="text-button live-report" type="button" data-live-report="${esc(id)}">${icon('triangle-alert')}نبلّغ على الطلب هذا</button>`; }
  function showReport(id) {
    openModal('نبلّغ على الطلب', `<p class="modal-intro">فريق فزعة يراجع كل تبليغ. البلاغ ما يظهرش لصاحب الطلب.</p><form id="live-report-form" data-id="${esc(id)}"><div class="live-reasons">${Object.entries(REASONS).map(([key, label], i) => `<label class="setting-row"><span>${label}</span><input type="radio" name="reason" value="${key}" ${i === 0 ? 'checked' : ''}></label>`).join('')}</div><div class="form-field"><label for="live-report-details">تفاصيل <span class="text-muted">(كان تحب)</span></label><textarea id="live-report-details" name="details" rows="3" maxlength="500" dir="auto"></textarea></div></form>`, '<button class="btn secondary" data-action="close-modal">نرجع</button><button class="btn danger" type="submit" form="live-report-form">نبعث البلاغ</button>');
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-live-report]');
    if (!button) return;
    event.preventDefault();
    if (!requireAuth('contact-request', route())) return;
    showReport(button.dataset.liveReport);
  });
  document.addEventListener('submit', event => {
    if (event.target.id !== 'live-report-form') return;
    event.preventDefault();
    const data = new FormData(event.target), id = event.target.dataset.id;
    const button = document.querySelector('button[form="live-report-form"]');
    act(button, () => call('POST', '/reports', { target_type: 'request', target_id: id, reason: data.get('reason'), details: String(data.get('details') || '').trim() || null }), () => { closeModal(); toast('البلاغ وصل. يعطيك الصحة.'); });
  });
  const renderDetailWithReport = renderDetail;
  renderDetail = function liveRenderDetailWithReport(id) {
    renderDetailWithReport(id);
    const r = findRequest(id);
    if (r && r.owner !== 'me') document.querySelector('.detail-actions')?.insertAdjacentHTML('beforeend', reportButton(id));
  };
  const renderActiveWithReport = renderActive;
  renderActive = function liveRenderActiveWithReport(id) {
    renderActiveWithReport(id);
    const r = findRequest(id);
    if (r && r.owner !== 'me') document.querySelector('.flow-active .side-column')?.insertAdjacentHTML('beforeend', reportButton(id));
  };

  // ---------------------------------------------------------------- start
  async function start() {
    state = { requests: [], history: [], offers: [], offerHistory: [], profile: { ...defaultState().profile, bio: '', assets: [], skills: [], confirmed: 0 } };
    const remembered = readJson(placeStore, null);
    if (inTunisia(remembered?.point)) {
      const area = remembered.area || 'My location';
      if (area === 'My location' || area === 'Map point') AREAS[area] = remembered.point;
      if (Object.hasOwn(AREAS, area)) { ui.area = area; mapCenter = remembered.point; placeChosen = true; }
    }
    if (!placeChosen || ui.area === 'My location') useDevicePlace(false);
    app.innerHTML = `<section class="page-view"><div class="panel empty-state live-boot" role="status">${icon('loader-circle', 'form-spinner')}<h2>فزعة تتحلّ…</h2><p>أوّل مرّة تنجم تاخو دقيقة، السيرفور يفيق.</p></div></section>`;
    try { await loadMe(); } catch { /* Signed out until the API answers. */ }
    try { await loadMine(); } catch { /* Shown as empty; refreshed later. */ }
    if (live.me) { adoptHelper(); syncHelper(); }
    await refreshNearby();
    rebuild();
    if (!hasRequestDraftContent(draft)) draft = newDraft();
    connectSocket();
    liveReady = true;
    render();
  }
  setInterval(syncHelper, 5000);
  // Public pins also recover when a socket silently misses a broadcast.
  setInterval(() => {
    if (document.visibilityState === 'visible') syncActiveRequest(live.socket?.readyState !== 1);
    if (liveReady && document.visibilityState === 'visible' && (route() === 'nearby' || (live.me && placeChosen && live.socket?.readyState !== 1))) refreshNearby(true);
  }, 10000);
  setInterval(() => { if (!live.socket && document.visibilityState === 'visible') refreshMine().then(() => scheduleRebuild(route().split('/')[1])); }, 60000);
  start();
})();
