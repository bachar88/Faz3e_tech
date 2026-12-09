'use strict';

const STORE = 'faz3a-prototype-v1';
const MAP_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener" aria-label="مصدر الخريطة وترخيص OpenStreetMap">OpenStreetMap</a>';
const staticMapCredit = () => `<span class="static-map-credit" dir="ltr">${MAP_ATTRIBUTION}</span>`;
const CENTER = [36.8065, 10.1815];
const BOUNDS = [[36.78289206199065, 10.140380859375], [36.835668247244385, 10.206298828125]];
const CATEGORIES = {
  transport: { name: 'Transport', label: 'نقل', icon: 'car', color: '#80B6E8', tint: '#1D3549' },
  medical: { name: 'Medical', label: 'صحّة', icon: 'heart', color: '#F08C96', tint: '#412D36' },
  essentials: { name: 'Essentials', label: 'ضروريات', icon: 'shopping-bag', color: '#7BC591', tint: '#233D31' },
  energy: { name: 'Energy', label: 'طاقة', icon: 'zap', color: '#E8BC65', tint: '#3F3625' }
};
const AREAS = {
  'Tunis Centre': [36.8065, 10.1815],
  'Lafayette': [36.8152, 10.1819],
  'Bab El Khadra': [36.8091, 10.1695],
  'Belvédère': [36.8243, 10.1786]
};
const AREA_LABELS = { 'Tunis Centre': 'وسط تونس', 'Lafayette': 'لافايات', 'Bab El Khadra': 'باب الخضراء', 'Belvédère': 'البلفيدير' };
const areaLabel = area => AREA_LABELS[area] || area;
const URGENCY = { flexible: 'موش مستعجل', today: 'اليوم', urgent: 'مستعجل' };
const SEED = [
  { id: 'flat-tire', category: 'transport', icon: 'car', title: 'معاونة باش نبدّل عجلة مفرّغة', description: 'عندي عجلة احتياطية، أما نستحق شكون يعاونّي نبدّلها. كان عندك كريك ولا تعرف تبدّل عجلة، معاونتك تجي في وقتها.', area: 'Tunis Centre', distance: .4, age: 'من 6 دقايق', urgency: 'urgent', nickname: 'NightOwl', initials: 'NO', helps: 8, coordinates: [36.8074, 10.1772], exact: [36.8080, 10.1781], meeting: 'مثال لبلاصة التلاقي: في زاوية نهج فلسطين، بحذا الباب الأزرق.', needed: 'كريك ولا خبرة في تبديل العجل', status: 'open', owner: 'neighbor' },
  { id: 'groceries', category: 'essentials', icon: 'shopping-bag', title: 'قضية صغيرة لجارنا', description: 'فمّا شكون ينجم يجيب قضية صغيرة لجارنا الكبير في العمر؟ كل شي حاضر عند عطّار الحومة. الطريق ياخو قرابة عشرة دقايق مشي.', area: 'Lafayette', distance: .8, age: 'من 14 دقيقة', urgency: 'today', nickname: 'OliveBranch', initials: 'OB', helps: 5, coordinates: [36.8136, 10.1859], exact: [36.8139, 10.1863], meeting: 'مثال لبلاصة التلاقي: قدّام العطّار في نهج الحرية.', needed: 'شوية مشي ووقت باش تجيب القضية', status: 'open', owner: 'neighbor' },
  { id: 'blood-donation', category: 'medical', icon: 'droplet', title: 'نستحقّو متبرّعين بالدم', description: 'حملة التبرّع بالدم متاعنا تستقبل متطوّعين اليوم. شارك في الطلب باش تشوف بلاصة التلاقي وتتفاهم مع الجمعية. فريق التبرّع يفسّرلك الشروط كي توصل.', area: 'Tunis Centre', distance: 1.1, age: 'من 22 دقيقة', urgency: 'urgent', nickname: 'تونس تعاون', initials: 'TC', helps: 24, official: true, volunteers: 2, capacity: 5, coordinates: [36.8027, 10.1875], exact: [36.8032, 10.1878], meeting: 'مثال لبلاصة تلاقي الجمعية: الاستقبال في قاعة الحومة.', needed: 'التطوّع في حملة التبرّع بالدم', status: 'open', owner: 'organization' },
  { id: 'power-bank', category: 'energy', icon: 'zap', title: 'باور بانك لساعتين', description: 'بطارية تليفوني باش توفّى ونستنى في مكالمة مهمّة. فمّا شكون يسلّفني باور بانك لساعتين؟ عندي كابل الشحن متاعي.', area: 'Bab El Khadra', distance: .7, age: 'من 31 دقيقة', urgency: 'today', nickname: 'BlueSky', initials: 'BS', helps: 2, coordinates: [36.8087, 10.1699], exact: [36.8090, 10.1706], meeting: 'مثال لبلاصة التلاقي: البطحاء الصغيرة بحذا مدخل الحومة.', needed: 'باور بانك مشحون', status: 'open', owner: 'neighbor' },
  { id: 'wheelchair', category: 'medical', icon: 'heart', title: 'كرسي متحرّك بالسلف لغدوة', description: 'نلوّجو على كرسي متحرّك بالسلف لزيارة عائلية غدوة بعد القايلة. نجمو نجيبو من قريب ونرجّعوه نفس العشية.', area: 'Belvédère', distance: 1.8, age: 'من 45 دقيقة', urgency: 'flexible', nickname: 'Jasmine', initials: 'JA', helps: 4, coordinates: [36.8214, 10.1765], exact: [36.8217, 10.1770], meeting: 'مثال لبلاصة التلاقي: المدخل بحذا جنينة الحومة.', needed: 'كرسي متحرّك متوفّر غدوة', status: 'open', owner: 'neighbor' },
  { id: 'bicycle', category: 'transport', icon: 'wrench', title: 'معاونة في سلسلة البيسكلات', description: 'سلسلة البيسكلات خرجت وأنا مروّح للدار. نستحق شكون يعاونّي نرجّعها لبلاصتها. نجم نتلاقى معاك في الحومة.', area: 'Lafayette', distance: 1.3, age: 'من ساعة', urgency: 'flexible', nickname: 'GreenSteps', initials: 'GS', helps: 1, coordinates: [36.8180, 10.1903], exact: [36.8184, 10.1908], meeting: 'مثال لبلاصة التلاقي: الزاوية بحذا قهوة الحومة.', needed: 'شوية خبرة في تصليح البيسكلات', status: 'open', owner: 'neighbor' }
];
const defaultState = () => ({ requests: structuredClone(SEED), offers: makeOfferSeeds(), offerHistory: [], profile: { nickname: 'Foulen', bio: 'نفرح كي نعاون جيراني في الحومة.', skills: ['Transport', 'Essentials'], available: true, alerts: true, confirmed: 3, bloodType: '', assets: ['كريك', 'باور بانك'], verification: 'unverified' }, history: [] });
let state;
try { state = JSON.parse(localStorage.getItem(STORE)) || defaultState(); if (!Array.isArray(state.requests) || !Array.isArray(state.history) || !state.profile) state = defaultState(); } catch { state = defaultState(); }

const LEGACY_SEED_TITLES = {
  'flat-tire': 'A hand with a flat tire',
  groceries: 'Groceries for a neighbor',
  'blood-donation': 'Blood donors needed',
  'power-bank': 'A power bank for a few hours',
  wheelchair: 'Borrow a wheelchair tomorrow',
  bicycle: 'Help fixing a bicycle chain'
};
function localizeSampleData() {
  if (state.profile.nickname === 'SunnyNeighbor') state.profile.nickname = 'Foulen';
  for (const request of [...state.requests, ...state.history]) {
    if (request.owner === 'me') {
      if (request.nickname === 'SunnyNeighbor') { request.nickname = 'Foulen'; request.initials = 'FO'; }
      continue;
    }
    const source = SEED.find(seed => seed.id === request.id || (request.category === seed.category && request.area === seed.area && (request.title === LEGACY_SEED_TITLES[seed.id] || request.title === seed.title)));
    if (!source) continue;
    for (const field of ['title', 'description', 'age', 'meeting', 'needed']) request[field] = source[field];
    if (request.nickname === 'Tunis Community Care') request.nickname = source.nickname;
  }
  if (state.profile.bio === 'Happy to lend a hand around the neighborhood.') state.profile.bio = 'نفرح كي نعاون جيراني في الحومة.';
}
localizeSampleData();
if (!Array.isArray(state.profile.assets)) state.profile.assets = [];
if (typeof state.profile.bloodType !== 'string') state.profile.bloodType = '';
if (!state.profile.verification) state.profile.verification = 'unverified';

const SAMPLE_MESSAGE_LABELS = {
  'Thanks for joining our community request. You can find the meeting point above.': 'يعطيك الصحة على مشاركتك معانا. تلقى بلاصة التلاقي الفوق.',
  'Thanks so much for offering to help! Let me know when you are on your way.': 'يعطيك الصحة على المعاونة! قلّي كي تكون في الثنيّة.',
  'Hi! I am nearby and can lend a hand. What time works best for you?': 'عسلامة! أنا قريب وننجم نعاونك. وقتاش يواتيك؟'
};
const messageLabel = message => message.from === 'them' ? (SAMPLE_MESSAGE_LABELS[message.text] || message.text) : message.text;
const timeLabel = value => value === 'Just now' ? 'توا' : /^\d+ min ago$/.test(value || '') ? `من ${value.split(' ')[0]} دقيقة` : value === '1 hour ago' ? 'من ساعة' : value;

let ui = { category: 'all', search: '', urgency: 'all', radius: 3, sort: 'nearest', view: 'map', selected: 'flat-tire', previewOpen: false, activity: 'active', area: 'Tunis Centre', nearbyMode: 'requests', profileTab: 'overview' };
const demo = { offline: false, failNextPublish: false, failNextMessage: false, nearby: 'normal', location: 'normal' };
let draft = newDraft();
let draftStep = 1;
let map = null;
let markers = [];
let privateMap = null;
let modalReturnFocus = null;
let toastTimer;
let rating = 0;
let mapCenter = CENTER;
let mapZoom = 14;
const app = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');
const icon = (name, extra = '') => `<svg class="icon ${extra}" aria-hidden="true"><use href="assets/icons.svg#${name}"></use></svg>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const categoryStyle = c => `--category-color:${CATEGORIES[c].color};--category-tint:${CATEGORIES[c].tint}`;
const distance = n => n < 1 ? `يبعد قرابة ${Math.round(n * 10) * 100} م` : `يبعد قرابة ${n.toFixed(1)} كم`;
const findRequest = id => state.requests.find(r => r.id === id) || state.history.find(r => r.id === id);
const record = r => r.official && r.participation ? r.participation : r;
const statusOf = r => record(r).status;
const isMine = r => r.owner === 'me' || r.helper === 'me' || Boolean(r.participation);
const activeRequests = () => state.requests.filter(r => isMine(r) && !['completed', 'cancelled', 'expired', 'declined', 'withdrawn'].includes(statusOf(r)));
const route = () => location.hash.slice(1) || 'nearby';
function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* The prototype remains usable in memory. */ } updateNavigation(); scheduleOfferExpiry(); }
function navigate(to, { replace = false } = {}) { closeModal(); if (route() === to) render(); else if (replace) location.replace(`#${to}`); else location.hash = to; }
function toast(message) { clearTimeout(toastTimer); const el = document.getElementById('toast'); el.textContent = message; el.classList.add('visible'); toastTimer = setTimeout(() => el.classList.remove('visible'), 3400); }
function updateNavigation() {
  const current = route(); const tab = current === 'about' ? 'about' : current === 'profile' || current.startsWith('auth/') ? 'profile' : current.startsWith('activity') || current.startsWith('active/') || current.startsWith('offer/active/') ? 'activity' : 'nearby';
  document.querySelectorAll('[data-nav]').forEach(el => { const on = el.dataset.nav === tab; el.classList.toggle('active', on); if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); });
  const count = isSignedIn() ? unreadCount() + offerUnreadCount() : 0;
  document.querySelectorAll('.nav-count').forEach(el => { el.textContent = count; el.hidden = count === 0; el.setAttribute('aria-label', `${count} رسايل جديدة`); });
  const avatar = document.querySelector('.avatar-button');
  avatar.innerHTML = isSignedIn() ? esc(state.profile.nickname.slice(0, 2).toUpperCase()) : icon('user');
  avatar.setAttribute('aria-label', isSignedIn() ? 'حسابك' : 'حسابي — الدخول ولا إنشاء حساب');
  document.body.dataset.signedIn = String(isSignedIn());
  const offersContext = current.startsWith('offer/') || current === 'nearby/offers' || (tab !== 'nearby' && ui.nearbyMode === 'offers');
  document.querySelectorAll('[data-nav="nearby"]').forEach(el => { el.href = offersContext ? '#nearby/offers' : '#nearby'; });
  const primary = document.querySelector('.header-request');
  primary.href = offersContext ? '#offer/new' : '#request/new';
  primary.innerHTML = `<span class="request-cta-icon" aria-hidden="true">${icon('plus')}</span>${offersContext ? 'نعرض معاونة' : 'نستحق معاونة'}`;
}
function cleanupMap() { if (map) { const c = map.getCenter(); mapCenter = [c.lat, c.lng]; mapZoom = map.getZoom(); map.remove(); map = null; markers = []; } }
function render() {
  const fromModeSwitch = Boolean(document.activeElement?.closest('.nearby-modes'));
  rememberNearbyPosition(); rememberOfferPosition(); cleanupMap(); const current = route(); document.body.dataset.page = current.split('/')[0];
  authBeforeRender(current);
  if (/^(active\/|offer\/active\/|request\/edit\/|offer\/edit\/)/.test(current) && !requireAuth('activity', current, { replace: true })) return;
  if (expireOffers()) save();
  if (current === 'nearby') ui.nearbyMode = 'requests';
  else if (current === 'nearby/offers' || current.startsWith('offer/')) ui.nearbyMode = 'offers';
  if (current === 'auth/login' || current === 'auth/signup') renderAuth(current.split('/')[1]);
  else if (current === 'nearby') renderNearby();
  else if (current === 'nearby/offers') renderOffers();
  else if (current === 'offer/new') renderOfferCreate();
  else if (current.startsWith('offer/edit/')) renderOfferCreate(current.slice(11));
  else if (current.startsWith('offer/active/')) renderOfferActive(current.slice(13));
  else if (current.startsWith('offer/')) renderOfferDetail(current.slice(6));
  else if (current === 'request/new') renderCreate();
  else if (current.startsWith('request/edit/')) renderCreate(current.slice(13));
  else if (current.startsWith('request/')) renderDetail(current.slice(8));
  else if (current.startsWith('active/')) renderActive(current.slice(7));
  else if (current === 'activity') renderActivity();
  else if (current === 'profile') renderProfile();
  else if (current === 'about') renderAbout();
  else { navigate('nearby'); return; }
  if (demo.offline && current !== 'nearby' && !app.querySelector('.connection-notice')) app.insertAdjacentHTML('afterbegin', offlineNotice());
  updateNavigation(); window.scrollTo({ top: current === 'nearby/offers' ? offerBrowse.scroll : current === 'nearby' && ui.view === 'list' ? (ui.pageScroll || 0) : 0, behavior: 'instant' });
  if (current === 'nearby') restoreNearbyPosition();
  if (fromModeSwitch) document.querySelector(`.nearby-modes a[href="#${current}"]`)?.focus({preventScroll:true});
}
function categoryBadge(r) { return `<span class="category-badge" style="${categoryStyle(r.category)}">${icon(CATEGORIES[r.category].icon)}${CATEGORIES[r.category].label}</span>`; }
function urgencyBadge(r) { return `<span class="${r.urgency === 'urgent' ? 'urgent-badge' : 'badge'}">${r.urgency === 'urgent' ? icon('clock') : ''}${URGENCY[r.urgency]}</span>`; }
function requestCard(r) {
  return `<a class="request-card ${ui.selected === r.id ? 'selected' : ''}" href="#request/${r.id}" data-request-card="${r.id}">
    <div class="request-card-top"><span class="category-icon" style="${categoryStyle(r.category)}">${icon(r.icon || CATEGORIES[r.category].icon)}</span><div class="request-card-meta"><span class="request-category">${CATEGORIES[r.category].label}</span><span class="request-area">${esc(areaLabel(r.area))}</span></div>${urgencyBadge(r)}</div>
    <h3 dir="auto">${esc(r.title)}</h3><p class="request-summary" dir="auto">${esc(r.description)}</p>
    ${r.official ? `<span class="verified">${icon('badge-check')}جمعية متثبّتين منها</span>` : ''}
    <div class="request-card-bottom"><span class="request-distance">${icon('map-pin')}${distance(r.distance)}</span><span class="request-time">${isSignedIn() && r.owner === 'me' ? 'طلبك' : esc(timeLabel(r.age))}</span></div></a>`;
}
function filteredRequests(radius = ui.radius) {
  return state.requests.filter(r => r.status === 'open' && (ui.category === 'all' || r.category === ui.category) && (ui.urgency === 'all' || r.urgency === ui.urgency) && r.distance <= radius && `${r.title} ${r.description} ${r.area} ${areaLabel(r.area)} ${CATEGORIES[r.category].name} ${CATEGORIES[r.category].label}`.toLowerCase().includes(ui.search.toLowerCase())).sort((a, b) => ui.sort === 'urgent' ? (a.urgency === 'urgent' ? -1 : 1) - (b.urgency === 'urgent' ? -1 : 1) || a.distance - b.distance : ui.sort === 'recent' ? state.requests.indexOf(a) - state.requests.indexOf(b) : a.distance - b.distance);
}
function pageHeading(title, subtitle, back = 'nearby') { return `<div class="page-heading"><a class="back-button" href="#${back}">${icon('chevron-left')}نرجع</a>${title ? `<h1 dir="auto">${title}</h1>` : ''}${subtitle ? `<p>${subtitle}</p>` : ''}</div>`; }
const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const VERIFY_GOVERNORATES = ['تونس', 'أريانة', 'بن عروس', 'منوبة', 'نابل', 'سوسة', 'صفاقس', 'المهدية', 'بنزرت', 'أخرى'];

function profileRating(p) { return Number(p.ratingCount) > 0 ? Number(p.rating) : null; }

function profileStars(value) {
  if (value === null) return '<span class="rating-stars">مازال ما فمّاش تقييمات</span>';
  const filled = Math.round(value);
  return `<span class="rating-stars" role="img" aria-label="التقييم ${value.toFixed(1)} من 5 نجوم">${Array.from({ length: 5 }, (_, index) => `<span class="rating-star${index < filled ? ' is-on' : ''}">${icon('star')}</span>`).join('')}<span class="rating-value">${value.toFixed(1)}</span></span>`;
}

function profileVerification(p) {
  return p.verification === 'verified' ? 'verified' : p.verification === 'pending' ? 'pending' : 'unverified';
}

function profileTrustCard(p, rating) {
  const level = p.trustLevel ?? (Number(p.confirmed) >= 12 ? 3 : Number(p.confirmed) >= 5 ? 2 : 1);
  return `<div class="trust-card">
    <div class="trust-top"><span class="trust-emblem">${icon('shield-check')}</span><div class="trust-copy"><strong>رصيد الثقة</strong><span>يكبر بالمعاونات المؤكّدة و آراء الجيران</span></div><span class="trust-level">${icon('star')}مستوى ${level}</span></div>
    ${profileStars(rating)}
    <div class="trust-facts">
      <span class="trust-fact">${icon('badge-check')}${p.confirmed} معاونة مؤكّدة</span>
      <span class="trust-fact">${icon('users')}${p.skills.length} طرق للمعاونة</span>
      <span class="trust-fact">${icon('clock')}ردّ سريع</span>
    </div>
  </div>`;
}

function profileVerifyCard(p) {
  const status = profileVerification(p);
  const copy = {
    unverified: { icon: 'id-card', title: 'وثّق حسابك', text: 'زيد بطاقة تعريفك باش جيرانك يعرفو اللي إنت شخص حقيقي. معلوماتك ما تظهرش للناس.', button: 'وثّق حسابي', btn: 'primary' },
    pending: { icon: 'clock', title: 'ملفك في المراجعة', text: 'وصلتنا معلوماتك. نراجعوها و نردّو عليك قريب، و ما تنجمش تعاود ترسلها قبل.', button: 'نبدّل المعلومات', btn: 'secondary' },
    verified: { icon: 'badge-check', title: 'حسابك موثّق', text: 'بطاقة تعريفك تثبّتت. العلامة الزرقاء تظهر بحذا اسمك لكل جيرانك.', button: 'نشوف معلومات التوثيق', btn: 'secondary' }
  }[status];
  return `<div class="panel verify-card" data-status="${status}">
    <div class="verify-head"><span class="verify-emblem">${icon(copy.icon)}</span><div class="verify-copy"><h2>${copy.title}</h2><p>${copy.text}</p></div></div>
    <div class="verify-actions">
      <button class="btn ${copy.btn}" data-action="verify-profile">${icon(status === 'verified' ? 'eye' : 'shield-check')}${copy.button}</button>
      ${status === 'verified' ? '' : `<span class="field-hint">${icon('lock')}الصور ما تتشاركش مع الجيران.</span>`}
    </div>
  </div>`;
}

function profileOverviewTab(p, rating) {
  return `<div class="panel">
    <div class="profile-hero"><span class="avatar large">${esc(p.nickname.slice(0, 2).toUpperCase())}</span><div class="profile-title"><h2 dir="auto">${esc(p.nickname)}${profileVerification(p) === 'verified' ? `<span class="verified-pill">${icon('badge-check')}موثّق</span>` : ''}</h2><span class="profile-place">${icon('map-pin')}${esc(areaLabel(ui.area))}</span></div><button class="icon-button" data-action="edit-profile" aria-label="نبدّل حسابي">${icon('pencil')}</button></div>
    <p class="profile-bio" dir="auto">${esc(p.bio)}</p>
    <div class="profile-stats"><div class="profile-stat"><strong>${p.confirmed}</strong><span>معاونات مؤكّدة</span></div><div class="profile-stat"><strong>${p.skills.length}</strong><span>طرق للمعاونة</span></div><div class="profile-stat"><strong>${activeRequests().length + offerActivityRecords().filter(o => !offerIsClosed(o)).length}</strong><span>معاونات ماشية</span></div></div>
    ${profileTrustCard(p, rating)}
  </div>
  ${profileVerifyCard(p)}
  <div class="panel"><div class="section-title"><h2>كيفاش تنجم تعاون</h2><p>اختار اهتماماتك باش تلقى الطلبات اللي تناسبك.</p></div><div class="skills-list">${Object.entries(CATEGORIES).map(([key, c]) => `<button class="skill-chip ${p.skills.includes(c.name) ? 'selected' : ''}" data-skill="${c.name}" aria-pressed="${p.skills.includes(c.name)}" style="${categoryStyle(key)}">${icon(c.icon)}${c.label}${p.skills.includes(c.name) ? icon('check') : icon('plus')}</button>`).join('')}</div><p class="field-hint">الاهتمامات تختارهم إنت، وما يثبتوش اللي عندك تأهيل مهني.</p></div>
  <div class="panel"><h2 class="panel-heading">اختياراتك</h2><div class="settings-list"><label class="setting-row"><span class="setting-copy"><strong id="preference-available-title">موجود باش نعاون</strong><small id="preference-available-description">خلّي جيرانك يعرفو اللي إنت حاضر تعاون.</small></span><span class="switch"><input type="checkbox" data-preference="available" aria-labelledby="preference-available-title" aria-describedby="preference-available-description" ${p.available ? 'checked' : ''}><span class="switch-track"></span></span></label><label class="setting-row"><span class="setting-copy"><strong id="preference-alerts-title">تنبيهات الطلبات القريبة</strong><small id="preference-alerts-description">احفظ اختيارك للطلبات اللي تهمّك في حومتك.</small></span><span class="switch"><input type="checkbox" data-preference="alerts" aria-labelledby="preference-alerts-title" aria-describedby="preference-alerts-description" ${p.alerts ? 'checked' : ''}><span class="switch-track"></span></span></label></div></div>`;
}

function profileDetailsTab(p) {
  const assets = Array.isArray(p.assets) ? p.assets : [];
  return `<div class="panel">
    <div class="section-title"><h2>تفاصيل صحّية</h2><p>اختياري. تتشارك كان مع الطرف اللي تعاونه، و كي تعطي موافقتك.</p></div>
    <div class="form-field"><span class="form-field-label" id="blood-type-label">فصيلة الدم</span>
      <div class="blood-grid" role="group" aria-labelledby="blood-type-label">${BLOOD_TYPES.map(type => `<button type="button" class="blood-chip${p.bloodType === type ? ' selected' : ''}" data-blood-type="${type}" aria-pressed="${p.bloodType === type}">${icon('droplet')}${type}</button>`).join('')}</div>
      <span class="field-hint">${icon('info')}تظهر كان في حالات الطوارئ الصحّية، و إنت اللي تختار تشاركها ولا لا.</span>
    </div>
  </div>
  <div class="panel">
    <div class="section-title"><h2>حاجات و مهارات ننجم نعاون بيها</h2><p>زيد الحاجات اللي عندك ولا المهارات اللي تعرف تعاون بيها جيرانك.</p></div>
    <div class="asset-list">${assets.length ? assets.map((asset, index) => `<span class="asset-chip">${icon('check')}<span dir="auto">${esc(asset)}</span><button type="button" class="asset-remove" data-remove-asset="${index}" aria-label="نحّي ${esc(asset)}">${icon('x')}</button></span>`).join('') : `<p class="empty-note">${icon('plus')}مازلت ما زدتش حاجة. ابدا بأول حاجة من تحت.</p>`}</div>
    <form id="asset-form" class="asset-form"><label class="sr-only" for="asset-input">حاجة ولا مهارة جديدة</label><input id="asset-input" name="asset" maxlength="40" placeholder="مثال: كريك، كرسي متحرّك، خبرة في الكهربا…" autocomplete="off"><button class="btn secondary" type="submit">${icon('plus')}زيد</button></form>
    <p class="field-hint">الحاجات هاذي تظهر للناس اللي يلوّجو على معاونة، و ما تثبتش تأهيل مهني.</p>
  </div>
  <div class="panel">
    <div class="section-title"><h2>شكون يشوف التفاصيل هاذي؟</h2><p>فصيلة الدم و الحاجات اللي عرضتها تظهر كان للطرف اللي تتأكّد معاه المعاونة.</p></div>
    <p class="field-hint">${icon('shield-check')}تنجم تحيّد أي تفصيل وقت ما تحب، و تبقى الاهتمامات وحدها اللي تظهر للجميع.</p>
  </div>`;
}

function renderProfile() {
  if (!isSignedIn()) { renderGuestProfile(); return; }
  const p = state.profile;
  const tab = ui.profileTab === 'details' ? 'details' : 'overview';
  const rating = profileRating(p);
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view profile-view"><div class="page-heading"><span class="eyebrow">جار تنجم تتّكل عليه</span><h1>حسابي</h1><p>شوية عليك، وبرشة طرق باش تعاون.</p></div><div class="profile-tabs" role="tablist" aria-label="أقسام الحساب"><button class="profile-tab${tab === 'overview' ? ' active' : ''}" type="button" role="tab" aria-selected="${tab === 'overview'}" data-profile-tab="overview">${icon('user')}نظرة عامة</button><button class="profile-tab${tab === 'details' ? ' active' : ''}" type="button" role="tab" aria-selected="${tab === 'details'}" data-profile-tab="details">${icon('sliders-horizontal')}تفاصيل متقدّمة</button></div><div class="content-grid"><div class="main-column">${tab === 'details' ? profileDetailsTab(p) : profileOverviewTab(p, rating)}</div><aside class="side-column"><div class="panel profile-privacy"><span class="privacy-emblem">${icon('shield-check')}</span><h2>خصوصيتك قبل كل شي.</h2><p>حسابك يظهر باسم مستعار. نومرو تليفونك ما يظهرش، وبلاصة التلاقي بالضبط تتشارك كان بعد ما تتأكّد المعاونة.</p><button class="text-button" data-action="privacy">كيفاش تتشارك بلاصتك</button></div><div class="panel"><h2 class="panel-heading">تستحق شوية توجيه؟</h2><p>اعرف كيفاش تطلب معاونة، تعاون غيرك، وتزيد الثقة بين الجيران.</p><button class="btn secondary full" data-action="guide">${icon('message-circle')}شوف دليل فزعة</button></div><div class="panel scenario-entry"><span class="scenario-kicker" dir="ltr">UI / UX · 1.1</span><h2>سيناريوهات العرض</h2><p>جرّب حالات الواجهات وورّي الفريق كيفاش تمشي التجربة.</p><button class="btn secondary full" data-action="scenarios">${icon('sliders-horizontal')}نختار حالة نجربها</button></div><div class="profile-actions"><button class="text-button" data-auth-action="logout">${icon('log-out')}نخرج من حسابي</button><button class="text-button" data-action="about-demo">على النسخة التجريبية</button><button class="text-button" data-action="reset-demo">${icon('rotate-ccw')}رجّع الأمثلة الأصلية</button></div></aside></div></section>`;
}
function previewIdPhoto(input) {
  const tile = input.closest('.id-upload');
  const file = input.files && input.files[0];
  if (!tile || !file || !file.type.startsWith('image/')) return;
  const image = tile.querySelector('img');
  if (!image) return;
  if (image.dataset.blobUrl) URL.revokeObjectURL(image.dataset.blobUrl);
  image.src = URL.createObjectURL(file);
  image.dataset.blobUrl = image.src;
  tile.classList.add('has-photo');
  const label = tile.querySelector('.id-upload-label');
  if (label) label.textContent = 'بدّلت الصورة';
}

function idUploadTile(side, label) {
  return `<label class="id-upload"><input type="file" accept="image/*" data-id-photo="${side}" aria-label="صورة ${label}"><span class="id-upload-icon">${icon('id-card')}</span><span class="id-upload-label">${label}</span><span class="id-upload-hint">صورة واضحة</span><img alt=""></label>`;
}

function showVerifyProfile() {
  const p = state.profile;
  const status = profileVerification(p);
  const info = p.verifyInfo || {};
  if (status === 'verified') {
    openModal('حساب موثّق', `<div class="verify-intro">${icon('badge-check')}<div><strong>بطاقتك تثبّتت</strong><p>التوثيق يظهر بحذا اسمك للناس، و التفاصيل متاعك ما يتشاركوش معاهم.</p></div></div><div class="trust-facts"><span class="trust-fact">${icon('user')}${esc(info.name || 'محفوظ')}</span><span class="trust-fact">${icon('map-pin')}${esc(info.gov || '')}</span><span class="trust-fact">${icon('calendar')}${esc(info.birth || '')}</span></div></div>`, '<button class="btn primary full" data-action="close-modal">فهمت</button>');
    return;
  }
  const pending = status === 'pending';
  openModal(pending ? 'ملف التوثيق في المراجعة' : 'وثّق حسابك', `${pending ? `<div class="verify-intro">${icon('clock')}<div><strong>وصلتنا معلوماتك</strong><p>نراجعوها و نردّو عليك قريب. تنجم تبدّل المعلومات قبل ما نكمّلو.</p></div></div>` : `<div class="verify-intro">${icon('shield-check')}<div><strong>علاش التوثيق؟</strong><p>التوثيق يعاون الجيران يثقو فيك. معلوماتك ما تظهرش للناس، و الصور يتشوفو كان فريق المراجعة.</p></div></div>`}<form id="verify-form" class="verify-form"><div class="form-field"><label for="verify-name">الاسم و اللقب كيف ما هو في البطاقة</label><input id="verify-name" name="name" dir="auto" required minlength="3" maxlength="60" autocomplete="name" value="${esc(info.name || '')}"></div><div class="form-grid"><div class="form-field"><label for="verify-cin">رقم بطاقة التعريف</label><input id="verify-cin" name="cin" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" required placeholder="8 أرقام"></div><div class="form-field"><label for="verify-birth">تاريخ الولادة</label><input id="verify-birth" name="birth" type="date" required value="${esc(info.birth || '')}"></div></div><div class="form-field"><label for="verify-gov">الولاية</label><select id="verify-gov" name="gov">${VERIFY_GOVERNORATES.map(gov => `<option value="${esc(gov)}" ${info.gov === gov ? 'selected' : ''}>${esc(gov)}</option>`).join('')}</select></div><fieldset class="form-choice-group"><legend class="form-field-label">صور بطاقة التعريف</legend><div class="id-uploads">${idUploadTile('front', 'الوجه الأوّل')}${idUploadTile('back', 'الوجه الثاني')}</div><span class="field-hint">صور واضحة بلا وميض، و لازم الاسم و الرقم يبانو.</span></fieldset><label class="verify-consent"><input type="checkbox" name="consent" required><span>نأكّد اللي الصور متاعي، و نعطي الحق لفريق فزعة يراجعهم.</span></label><p class="field-hint verify-prototype">${icon('info')}نسخة تجريبية: الصور ما يتنقلوش و ما يتخزّنوش.</p></form>`, `<button class="btn secondary" data-action="close-modal">نرجع</button><button class="btn primary" type="submit" form="verify-form">${pending ? 'نعاود نرسل' : 'نرسل للمراجعة'}</button>`, 'verify-sheet');
}

function submitVerifyProfile() {
  const form = document.getElementById('verify-form');
  if (!form) return;
  const data = new FormData(form);
  const name = String(data.get('name') || '').trim();
  const cin = String(data.get('cin') || '').trim();
  const birth = String(data.get('birth') || '');
  const gov = String(data.get('gov') || '');
  if (name.length < 3) { document.getElementById('verify-name')?.focus(); return; }
  if (!/^\d{8}$/.test(cin)) { const input = document.getElementById('verify-cin'); input?.setAttribute('aria-invalid', 'true'); input?.focus(); return; }
  if (!birth) { document.getElementById('verify-birth')?.focus(); return; }
  if (!data.get('consent')) { form.querySelector('input[name="consent"]')?.focus(); return; }
  state.profile.verification = 'pending';
  state.profile.verifyInfo = { name, cin: `****${cin.slice(-4)}`, birth, gov };
  save(); closeModal(); renderProfile(); toast('ملفك وصل للمراجعة. نردّو عليك قريب.');
}

function showPrivacy() { openModal('تفاصيلك الخاصة محفوظة', `<div class="guide-block">${icon('user')}<div><h3>اسم مستعار يكفي</h3><p>الناس تشوف الاسم المستعار اللي اخترتو. نومرو تليفونك ما يظهرش.</p></div></div><div class="guide-block">${icon('map-pin')}<div><h3>الحومة بالتقريب</h3><p>قبل التأكيد، الطلب ولا العرض يوري الحومة والمسافة بالتقريب.</p></div></div><div class="guide-block">${icon('lock')}<div><h3>شاركها بعد تأكيد المعاونة</h3><p>الطرف اللي تتأكّد معاه المعاونة يشوف بلاصة التلاقي الخاصة. الباقي يشوفو كان البلاصة التقريبية.</p></div></div>`, '<button class="btn primary full" data-action="close-modal">فهمت</button>'); }
function showGuide() { openModal('دليل فزعة', `<div class="guide-welcome">${icon('message-circle')}<h3>معاونة صغيرة باش تستعمل فزعة.</h3><p>اختار سؤال باش تبدا.</p></div><div class="guide-questions"><button data-guide="ask">كيفاش نطلب معاونة؟${icon('chevron-right')}</button><button data-guide="help">كيفاش نعاون شكون؟${icon('chevron-right')}</button><button data-guide="offer">كيفاش نعرض معاونة؟${icon('chevron-right')}</button><button data-guide="trust">كيفاش تتبنى الثقة بين الجيران؟${icon('chevron-right')}</button><button data-guide="privacy">شكون ينجم يشوف بلاصتي؟${icon('chevron-right')}</button></div><div id="guide-answer" class="guide-answer" aria-live="polite"></div>`); }
function showMeetingPoint(id) { const r = findRequest(id); if (!r || !isMine(r) || !['accepted', 'progress', 'arrived', 'awaiting'].includes(statusOf(r))) return; openModal('بلاصة التلاقي الخاصة', `<div class="privacy-note">${icon('lock')}<p dir="auto">${esc(r.meeting)}</p></div><div id="private-map" class="private-map" aria-label="بلاصة تلاقي خاصة للتجربة"></div><p class="field-hint">بلاصة تلاقي كمثال في النسخة التجريبية.</p>`); requestAnimationFrame(() => { if (!window.L || !document.getElementById('private-map')) return; privateMap = L.map('private-map', { zoomControl: false, minZoom: 14, maxZoom: 17, maxBounds: BOUNDS }).setView(r.exact, 16); L.imageOverlay('assets/tunis-map.webp', BOUNDS, { attribution: MAP_ATTRIBUTION }).addTo(privateMap); privateMap.attributionControl.setPrefix(false); privateMap.attributionControl.setPosition('bottomleft'); L.marker(r.exact, { icon: L.divIcon({ className: 'you-marker', html: '<span class="you-dot"></span>', iconSize: [22, 22] }) }).addTo(privateMap); }); }

// Central UI event delegation. Feature modules own their respective interactions.
document.addEventListener('click', event => {
  if (event.target.closest('.skip-link')) {
    event.preventDefault(); app.tabIndex = -1; app.focus(); return;
  }
  const target = event.target.closest('button,a[data-action]');
  if (!target || target.disabled) return;
  if (handleAuthClick(target) || handleOfferFormClick(target) || handleOfferFlowClick(target) || handleOfferBrowseClick(target) || handleFormClick(target) || handleFlowClick(target) || handleExperienceClick(target)) return;
  if (target.dataset.category) {
    ui.category = target.dataset.category;
    document.querySelectorAll('[data-category]').forEach(el => {
      const selected = el.dataset.category === ui.category;
      el.classList.toggle('active',selected); el.setAttribute('aria-pressed',selected);
    });
    ui.listScroll = 0; ui.pageScroll = 0; renderNearbyResults(); return;
  }
  if (target.dataset.mapView) {
    ui.view = target.dataset.mapView;
    document.querySelector('.nearby-view').dataset.view = ui.view;
    document.querySelectorAll('[data-map-view]').forEach(el => {
      const on = el.dataset.mapView === ui.view;
      el.classList.toggle('active',on); el.setAttribute('aria-pressed',on);
    });
    requestAnimationFrame(() => map?.invalidateSize()); return;
  }
  if (target.dataset.activityTab) { ui.activity = target.dataset.activityTab; renderActivity(); return; }
  if (target.dataset.profileTab) {
    ui.profileTab = target.dataset.profileTab === 'details' ? 'details' : 'overview';
    renderProfile(); return;
  }
  if (target.dataset.bloodType !== undefined) {
    state.profile.bloodType = state.profile.bloodType === target.dataset.bloodType ? '' : target.dataset.bloodType;
    save(); renderProfile(); return;
  }
  if (target.dataset.removeAsset !== undefined) {
    const index = Number(target.dataset.removeAsset);
    if (Array.isArray(state.profile.assets) && index >= 0) {
      state.profile.assets = state.profile.assets.filter((_, position) => position !== index);
      save(); renderProfile();
    }
    return;
  }
  if (target.dataset.skill) {
    const skill = target.dataset.skill;
    state.profile.skills = state.profile.skills.includes(skill) ? state.profile.skills.filter(s => s !== skill) : [...state.profile.skills,skill];
    save(); renderProfile(); return;
  }
  if (target.dataset.meetingMap) { showMeetingPoint(target.dataset.meetingMap); return; }
  if (target.dataset.guide) {
    if (target.dataset.guide === 'privacy') { showPrivacy(); return; }
    const answers = {
      ask: 'اضغط على «نستحق معاونة»، اختار النوع وفسّر شنوة تستحق. زيد حومتك وبلاصة التلاقي الخاصة، وبعد راجع الطلب وانشرو. تنجم تحفظو وتكمّلو بعد، ولا تبدّلو وهو مازال محلول.',
      help: window.FAZ3A_CONFIG?.live ? 'حلّ طلب قريب واقرا شنوة مطلوب. كي تقبل المعاونة، تلقى بلاصة التلاقي والمحادثة في «نشاطي».' : 'حلّ طلب قريب واقرا شنوة مطلوب. ابعث عرض معاونة كي تنجم تعاون. كي صاحب الطلب يأكّدك، تلقى بلاصة التلاقي والمحادثة في «نشاطي».',
      offer: 'من قريب ليا، اختار معاونة متوفّرة وبعد نعرض معاونة. زيد الحاجة ولا الوقت اللي تنجم تعاون بيه، ووقتاش العرض يوفى. كي يوصلك طلب، إنت تأكّد شكون باش تعاونو.',
      trust: 'المعاونات المؤكّدة وآراء الناس يعاونوك تتعرّف على المعاون. الاهتمامات اللي يختارهم الشخص ما يثبتوش تأهيل مهني.'
    };
    document.getElementById('guide-answer').textContent = answers[target.dataset.guide] || ''; return;
  }
  switch (target.dataset.action) {
    case 'close-modal': closeModal(); break;
    case 'verify-profile': showVerifyProfile(); break;
    case 'ai-assist': openAssistant(); break;
    case 'privacy': showPrivacy(); break;
    case 'guide': showGuide(); break;
    case 'filters': showFilters(); break;
    case 'location': showLocationPicker('browse'); break;
    case 'zoom-in': map?.zoomIn(); break;
    case 'zoom-out': map?.zoomOut(); break;
    case 'locate': if (map) map.setView(AREAS[ui.area] || CENTER,Math.max(map.getMinZoom(),15)); break;
    case 'dismiss-preview':
      ui.previewOpen = false;
      document.getElementById('map-preview').hidden = true;
      document.querySelector('.nearby-view').dataset.preview = 'closed';
      map?.getContainer()?.querySelector('.map-pin.selected')?.focus({preventScroll:true});
      break;
    case 'clear-filters':
      ui.category = 'all'; ui.urgency = 'all'; ui.radius = 3; ui.search = ''; demo.nearby = 'normal'; ui.listScroll = 0; ui.pageScroll = 0;
      render(); break;
    case 'reset-filters':
      document.getElementById('filter-radius').value = window.FAZ3A_CONFIG?.live ? '25' : '3';
      document.getElementById('filter-urgency').value = 'all';
      document.getElementById('filter-sort').value = 'nearest';
      break;
    case 'apply-filters':
      ui.radius = Number(document.getElementById('filter-radius').value);
      ui.urgency = document.getElementById('filter-urgency').value;
      ui.sort = document.getElementById('filter-sort').value;
      ui.listScroll = 0; ui.pageScroll = 0; closeModal(); render(); break;
    case 'edit-profile':
      openModal('عرّفنا عليك', `<form id="profile-form"><div class="form-field"><label for="profile-nickname">اسمك المستعار للناس</label><input dir="auto" id="profile-nickname" name="nickname" value="${esc(state.profile.nickname)}" minlength="2" maxlength="28" required autocomplete="nickname"><span class="field-hint">الاسم هذا هو اللي يظهر في طلباتك.</span></div><div class="form-field"><label for="profile-bio">شوية عليك</label><textarea dir="auto" id="profile-bio" name="bio" maxlength="200" rows="3">${esc(state.profile.bio)}</textarea></div></form>`, '<button class="btn secondary" data-action="close-modal">نرجع</button><button class="btn primary" type="submit" form="profile-form">نحفظ حسابي</button>');
      break;
    case 'about-demo':
      openModal('فزعة · واجهات 1.1', `<div class="guide-welcome">${icon('hand-helping')}<h3>مع بعضنا تونس خير</h3><p>هاذي نسخة تفاعلية باش نراجعو الواجهات والتجربة مع الفريق.</p></div><p>الطلبات والأشخاص والرسايل أمثلة. تنجم تطلب معاونة، تعرض حاجة ولا وقت للمعاونة، وتتابع الاتفاق والمحادثة في نشاطك. التغييرات تبقى في المتصفّح هذا.</p><p>من «سيناريوهات العرض» تنجم تجرّب التحميل، الاتصال المقطوع، والأخطاء، وتشوف ردّ الطرف الآخر.</p>`, '<button class="btn primary full" data-action="close-modal">فهمت</button>');
      break;
    case 'reset-demo':
      openModal('تحب تبدا من جديد؟', '<p>هذا ينحّي طلباتك وعروضك ورسايلك ومسودّاتك في النسخة التجريبية، ويرجّع الأمثلة الأصلية.</p>', '<button class="btn secondary" data-action="close-modal">نخلّي تغييراتي</button><button class="btn danger" data-action="confirm-reset">نرجّع النسخة الأصلية</button>');
      break;
    case 'confirm-reset':
      resetAuthState();
      cleanupMap(); clearDraftState(); clearOfferDraftState(); resetOfferFlowState(); resetOffersUI();
      flowMessageTimers.forEach(timer => clearTimeout(timer)); flowMessageTimers.clear();
      state = defaultState(); draft = newDraft(); draftStep = 1;
      ui = {category:'all',search:'',urgency:'all',radius:3,sort:'nearest',view:'map',selected:'flat-tire',previewOpen:false,activity:'active',area:'Tunis Centre',nearbyMode:'requests'};
      mapCenter = [...CENTER]; mapZoom = 14;
      Object.assign(demo,{offline:false,failNextPublish:false,failNextMessage:false,nearby:'normal',location:'normal'});
      initFlowState(); initOfferState(); initOfferFlowState(); save(); closeModal(); navigate('nearby'); toast('النسخة التجريبية رجعت كيما كانت.');
      break;
  }
});

document.addEventListener('input', event => {
  handleAuthInput(event);
  if (event.target.id === 'request-search') { ui.search = event.target.value; renderNearbyResults(); }
  handleOfferBrowseInput(event); handleOfferFormInput(event); handleOfferFlowInput(event); handleFormInput(event); handleFlowInput(event);
});
document.addEventListener('change', event => {
  if (event.target.dataset.idPhoto) { previewIdPhoto(event.target); return; }
  if (handlePickerChange(event)) return;
  if (handleOfferFormChange(event)) return;
  handleFormChange(event);
  if (event.target.dataset.preference) {
    state.profile[event.target.dataset.preference] = event.target.checked; save(); toast('اختيارك تحفّظ.');
  }
});
document.addEventListener('submit', event => {
  if (event.target.id === 'asset-form') {
    event.preventDefault();
    const input = document.getElementById('asset-input');
    const value = String(input?.value || '').trim();
    if (!value) { input?.focus(); return; }
    state.profile.assets = [...(Array.isArray(state.profile.assets) ? state.profile.assets : []), value].slice(0, 12);
    save(); renderProfile(); toast('زدنا الحاجة لقائمة معاونتك.');
    return;
  }
  if (event.target.id === 'verify-form') { event.preventDefault(); submitVerifyProfile(); return; }
  if (handleAuthSubmit(event)) return;
  if (handleOfferFormSubmit(event) || handleOfferFlowSubmit(event)) return;
  if (event.target.id === 'request-form') { event.preventDefault(); advanceDraft(); return; }
  if (handleFlowSubmit(event)) return;
  if (event.target.id !== 'profile-form') return;
  event.preventDefault();
  const data = new FormData(event.target), nickname = String(data.get('nickname') || '').trim();
  if (nickname.length < 2) { document.getElementById('profile-nickname').focus(); return; }
  state.profile.nickname = nickname;
  state.profile.bio = String(data.get('bio') || '').trim();
  state.requests.filter(r => r.owner === 'me').forEach(r => { r.nickname = nickname; r.initials = nickname.slice(0,2).toUpperCase(); });
  state.offers.filter(o => o.owner === 'me').forEach(o => { o.nickname = nickname; o.initials = nickname.slice(0,2).toUpperCase(); });
  save(); closeModal(); renderProfile(); toast('حسابك تبدّل.');
});
modalRoot.addEventListener('click', event => {
  if (event.target.classList.contains('modal-backdrop')) closeModal();
});
document.addEventListener('keydown', event => {
  if (!modalRoot.firstElementChild) return;
  if (event.key === 'Escape') { event.preventDefault(); closeModal(); return; }
  if (event.key !== 'Tab') return;
  const focusable = [...modalRoot.querySelectorAll('button,input,textarea,select,a[href],summary,[tabindex="0"]')].filter(el => !el.disabled && el.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length-1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});
window.addEventListener('hashchange', () => { closeModal(); render(); });
window.addEventListener('resize', () => { map?.invalidateSize(); renderMapPreview(); updateKeyboardLayout(); });
window.visualViewport?.addEventListener('resize', updateKeyboardLayout);
document.addEventListener('focusin', updateKeyboardLayout);
document.addEventListener('focusout', () => requestAnimationFrame(updateKeyboardLayout));
initAuthState();
initFlowState();
initDraftState();
initOfferState();
initOfferFlowState();
initOfferDraftState();
updateKeyboardLayout();
// With the real backend (live.js), the first render waits for the session and the data.
if (!window.FAZ3A_CONFIG?.live) render();
