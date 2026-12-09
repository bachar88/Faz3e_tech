'use strict';

// Nearby offers use local sample data; they never add pins to the request map.
const OFFER_CLOSED_STATES = new Set(['completed', 'cancelled', 'expired', 'declined', 'withdrawn']);
const OFFER_DEFAULT_RADIUS = window.FAZ3A_CONFIG?.live ? 25 : 3;
const OFFER_RADII = window.FAZ3A_CONFIG?.live ? [1, 3, 5, 10, 25, 50] : [1, 3, 5];
const offerBrowse = { category: 'all', search: '', kind: 'all', sort: 'nearest', scroll: 0, state: 'normal', radius: OFFER_DEFAULT_RADIUS };
let offerLoadTimer = null;
let offerExpiryTimer = null;

function makeOfferSeeds() {
  const now = Date.now(), day = 86400000;
  const base = { status: 'available', owner: 'neighbor', official: false, photo: '', messages: [], draftMessage: '' };
  return [
    { ...base, id: 'offer-power-bank', kind: 'give', category: 'energy', title: 'باور بانك زايد نعطيه', description: 'باور بانك بحالة باهية ومعاه كابل USB-C. ما عادش نستعمل فيه ونحب نعطيه لشكون يستحقّو.', condition: 'good', area: 'Lafayette', distance: .8, coordinates: [36.8137,10.1821], meeting: 'مثال للتلاقي: قدّام الحانوت في نهج الحرية.', nickname: 'Yassine', initials: 'YA', createdAt: now-1200000, updatedAt: now-1200000, expiresAt: now+2*day },
    { ...base, id: 'offer-blankets', kind: 'give', category: 'essentials', title: 'زوز بطّانيات بحالة باهية', description: 'بطّانيات نظاف ومغسولين، نعطيهم مع بعضهم لعائلة تستحقّهم. تنجمو تجيو تاخذوهم من الحومة.', condition: 'good', area: 'Bab El Khadra', distance: 1.2, coordinates: [36.8095,10.1710], meeting: 'مثال للتلاقي: البطحاء بحذا مدخل الحومة.', nickname: 'Meriem', initials: 'ME', createdAt: now-2400000, updatedAt: now-2400000, expiresAt: now+5*day },
    { ...base, id: 'offer-bicycle-help', kind: 'time', category: 'transport', title: 'نعاونك تصلّح البيسكلات', description: 'نجم نعاون في تعديل السلسلة ولا تبديل عجلة. نجيب معايا الأدوات اللي عندي ونتفاهمو قبل على التفاصيل.', availability: 'غدوة من 4 لـ 6 متاع العشية، بالاتفاق.', area: 'Tunis Centre', distance: .5, coordinates: [36.8084,10.1791], meeting: 'مثال للتلاقي: قدّام قهوة الحومة.', nickname: 'Aziz', initials: 'AZ', createdAt: now-3000000, updatedAt: now-3000000, expiresAt: now+2*day },
    { ...base, id: 'offer-walking-frame', kind: 'give', category: 'medical', title: 'مشّاية متوفّرة للتبرّع', description: 'عندنا مشّاية بحالة باهية للتبرّع. ابعث طلبك باش نتفاهمو على التفاصيل والتلاقي.', condition: 'good', area: 'Belvédère', distance: 1.8, coordinates: [36.8211,10.1789], meeting: 'مثال للتلاقي: استقبال دار الحومة.', nickname: 'جمعية الحومة', initials: 'JH', owner: 'organization', official: true, createdAt: now-4000000, updatedAt: now-4000000, expiresAt: now+6*day },
    { ...base, id: 'offer-grocery-help', kind: 'time', category: 'essentials', title: 'نجم نجيبلك قضية من الحومة', description: 'باش نمشي للحانوت، ونجم نجيب معايا قضية صغيرة لشكون ما ينجمش يخرج. وقت المعاونة بلاش، وتفاصيل القضية نتفاهمو عليهم قبل.', availability: 'غدوة الصباح من 9 لـ 10، بالاتفاق.', area: 'Lafayette', distance: 1, coordinates: [36.8152,10.1830], meeting: 'مثال للتلاقي: قدّام عطّار الحومة.', nickname: 'Sarra', initials: 'SA', createdAt: now-4800000, updatedAt: now-4800000, expiresAt: now+2*day }
  ].map(o => ({ ...o, messages: [] }));
}

function initOfferState() {
  let changed = false;
  if (!Array.isArray(state.offers)) { state.offers = makeOfferSeeds(); changed = true; }
  if (!Array.isArray(state.offerHistory)) { state.offerHistory = []; changed = true; }
  if (expireOffers()) changed = true;
  if (changed) save();
  scheduleOfferExpiry();
}
function findOffer(id) { return [...(state.offers || []), ...(state.offerHistory || [])].find(o => o.id === id); }
function offerIsMine(o) { return o.owner === 'me' || o.interest?.actor === 'me'; }
function offerIsClosed(o) { return OFFER_CLOSED_STATES.has(o.status); }
function offerIsConfirmed(o) { return offerIsMine(o) && o.status === 'reserved'; }
function offerStatus(o) { return o.status === 'available' && o.interest?.status === 'pending' ? 'pending' : o.status; }
function offerUnread(o) { return (o.messages || []).filter(m => m.from === 'them' && !m.read).length; }
function offerActivityRecords() { return [...(state.offers || []), ...(state.offerHistory || [])].filter(offerIsMine).sort((a,b) => (b.updatedAt || b.createdAt || 0)-(a.updatedAt || a.createdAt || 0)); }
function offerUnreadCount() { return offerActivityRecords().reduce((n,o) => n+offerUnread(o),0); }
function offerKindLabel(kind) { return kind === 'time' ? 'وقت نعاون بيه' : 'حاجة نعطيها'; }
function offerConditionLabel(condition) { return ({new:'جديدة',good:'بحالة باهية',used:'مستعملة وتنجم تتستعمل'})[condition] || ''; }
function formatOfferExpiry(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'نتفاهمو على الوقت';
  return new Intl.DateTimeFormat('ar-TN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(date);
}
function offerPhotoSource(o) { return /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(o.photo || '') ? o.photo : ''; }
function offerDistance(o) {
  const from = AREAS[ui.area] || CENTER, to = o.coordinates || AREAS[o.area] || CENTER;
  const rad = n => n*Math.PI/180;
  const a = Math.sin(rad(to[0]-from[0])/2)**2 + Math.cos(rad(from[0]))*Math.cos(rad(to[0]))*Math.sin(rad(to[1]-from[1])/2)**2;
  return Math.max(.1,6371*2*Math.atan2(Math.sqrt(a),Math.sqrt(Math.max(0,1-a))));
}
function expireOffers() {
  let changed = false;
  for (const o of state.offers || []) {
    if (o.status === 'available' && Number.isFinite(o.expiresAt) && o.expiresAt <= Date.now()) {
      o.status = 'expired'; o.updatedAt = Date.now(); changed = true;
    }
  }
  return changed;
}
function scheduleOfferExpiry() {
  clearTimeout(offerExpiryTimer);
  const next = (state.offers || []).filter(o => o.status === 'available' && Number.isFinite(o.expiresAt)).reduce((n,o) => Math.min(n,o.expiresAt),Infinity);
  if (!Number.isFinite(next)) return;
  offerExpiryTimer = setTimeout(() => {
    if (expireOffers()) {
      save();
      if (route() === 'nearby/offers') renderOfferResults();
      else if (route() === 'activity') renderActivity();
      else if (route().startsWith('offer/') && !route().startsWith('offer/edit/') && route() !== 'offer/new') render();
    }
    scheduleOfferExpiry();
  },Math.min(2147483647,Math.max(100,next-Date.now()+100)));
}
function resetOffersUI() {
  clearTimeout(offerLoadTimer); clearTimeout(offerExpiryTimer);
  Object.assign(offerBrowse,{category:'all',search:'',kind:'all',sort:'nearest',scroll:0,state:'normal',radius:OFFER_DEFAULT_RADIUS});
}
function nearbyModeLinks(selected) {
  return `<nav class="nearby-modes" aria-label="نوع المعاونة القريبة"><a href="#nearby" class="${selected === 'requests' ? 'active' : ''}" ${selected === 'requests' ? 'aria-current="page"' : ''}>طلبات معاونة</a><a href="#nearby/offers" class="${selected === 'offers' ? 'active' : ''}" ${selected === 'offers' ? 'aria-current="page"' : ''}>معاونة متوفّرة</a></nav>`;
}

function nearbyIntro(selected) {
  const radius = selected === 'offers' ? offerBrowse.radius : ui.radius;
  return `<h1 class="community-slogan"><span class="slogan-copy">مع بعضنا تونس خير</span><span class="tunisia-badge"><img src="assets/tunisia.svg" alt="علم تونس" width="30" height="20"></span></h1>${nearbyModeLinks(selected)}<button class="location-trigger" data-action="location">${icon('map-pin')}<span>${esc(areaLabel(ui.area))} <span class="text-muted">· في حدود ${radius} كم</span></span>${icon('chevron-down')}</button>`;
}

function nearbyBrowseControls(selected) {
  const offers = selected === 'offers';
  const browse = offers ? offerBrowse : ui;
  const searchId = offers ? 'offer-search' : 'request-search';
  const searchLabel = offers ? 'لوّج على معاونة متوفّرة' : 'لوّج على طلبات قريبة';
  const categoryAttribute = offers ? 'data-offer-category' : 'data-category';
  return `<label class="search-field">${icon('search')}<input dir="auto" id="${searchId}" type="search" placeholder="${searchLabel}" aria-label="${searchLabel}" value="${esc(browse.search)}" autocomplete="off"></label><div class="category-filters" aria-label="${offers ? 'نوع المعاونة المتوفّرة' : 'نوع المعاونة'}"><button class="category-filter ${browse.category === 'all' ? 'active' : ''}" ${categoryAttribute}="all" aria-pressed="${browse.category === 'all'}">${icon('hand-helping')}<span>الكل</span></button>${Object.entries(CATEGORIES).map(([key,c]) => `<button class="category-filter ${browse.category === key ? 'active' : ''}" ${categoryAttribute}="${key}" aria-pressed="${browse.category === key}" style="${categoryStyle(key)}">${icon(c.icon)}<span>${c.label}</span></button>`).join('')}</div>`;
}
function rememberOfferPosition() {
  if (document.querySelector('.offers-view')) offerBrowse.scroll = window.scrollY;
}
function filteredOffers() {
  const q = offerBrowse.search.trim().toLowerCase();
  return (state.offers || []).filter(o => o.status === 'available' && o.interest?.status !== 'pending' && o.expiresAt > Date.now()
    && (offerBrowse.category === 'all' || o.category === offerBrowse.category)
    && (offerBrowse.kind === 'all' || o.kind === offerBrowse.kind)
    && offerDistance(o) <= offerBrowse.radius
    && `${o.title} ${o.description} ${areaLabel(o.area)} ${CATEGORIES[o.category]?.label || ''}`.toLowerCase().includes(q))
    .sort((a,b) => offerBrowse.sort === 'recent' ? b.createdAt-a.createdAt : offerBrowse.sort === 'ending' ? a.expiresAt-b.expiresAt : offerDistance(a)-offerDistance(b));
}
function offerCard(o) {
  const photo = offerPhotoSource(o), own = isSignedIn() && o.owner === 'me', interested = isSignedIn() && o.interest?.actor === 'me';
  return `<a class="offer-card" href="#${own || interested ? 'offer/active/' : 'offer/'}${esc(o.id)}">
    <div class="offer-card-heading"><span class="offer-kind">${icon(o.kind === 'time' ? 'clock' : 'hand-helping')}${offerKindLabel(o.kind)}</span><span class="offer-available">${icon('check')}${own ? 'عرضك' : 'متوفّر'}</span></div>
    <div class="offer-card-main"><span class="offer-card-visual" style="${categoryStyle(o.category)}">${photo ? `<img src="${photo}" alt="" loading="lazy" decoding="async" width="80" height="80">` : icon(CATEGORIES[o.category].icon)}</span><div><h3 dir="auto">${esc(o.title)}</h3><p dir="auto">${esc(o.kind === 'give' ? offerConditionLabel(o.condition) : o.availability)}</p><span class="offer-category">${CATEGORIES[o.category].label}</span></div></div>
    <p class="offer-card-description" dir="auto">${esc(o.description)}</p>
    ${o.official ? `<p class="official-source-label">${icon('badge-check')}مصدر رسمي</p>` : ''}
    <div class="offer-card-meta"><span>${icon('map-pin')}${esc(areaLabel(o.area))} · ${distance(offerDistance(o))}</span><span>${icon('calendar')}العرض ظاهر حتى ${formatOfferExpiry(o.expiresAt)}</span></div>
    <div class="offer-card-footer"><span>${interested ? 'طلبك يستنّى في التأكيد' : own ? 'تابع عرضك' : 'شوف التفاصيل'}</span>${icon(interested ? 'clock' : 'hand-helping')}</div>
  </a>`;
}
function renderOffers() {
  expireOffers();
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view offers-view discovery-view">
    <div class="offers-heading discovery-intro">${nearbyIntro('offers')}</div>
    <div class="offers-controls discovery-controls">${nearbyBrowseControls('offers')}</div>
    <div class="offers-list-heading discovery-toolbar"><h2>معاونات متوفّرة <span class="count" id="offer-count"></span></h2><div class="list-actions"><button class="filter-button ${offerBrowse.radius !== OFFER_DEFAULT_RADIUS || offerBrowse.kind !== 'all' || offerBrowse.sort !== 'nearest' ? 'has-filters' : ''}" data-offer-browse="filters" aria-label="صفّي المعاونات المتوفّرة">${icon('sliders-horizontal')}</button><span class="offers-sort-label" id="offer-sort-label"></span></div></div>
    <div class="offers-content"><p class="offers-intro">حاجات تتعطى ووقت للمعاونة، من ناس قريبة ليك.</p>
    <div class="offer-grid" id="offer-results" aria-label="المعاونات المتوفّرة القريبة"></div><p class="offers-result-status sr-only" id="offer-result-status" role="status" aria-live="polite"></p>
    <button class="text-button medicine-offer-link" data-offer-browse="medicine">${icon('info')}عندي أدوية نحب نتبرّع بيهم</button></div>
    <a class="btn primary mobile-request-button offer-create-cta" href="#offer/new"><span class="request-cta-icon" aria-hidden="true">${icon('plus')}</span>نعرض معاونة</a>
  </section>`;
  renderOfferResults();
  clearTimeout(offerLoadTimer);
  if (offerBrowse.state === 'loading') offerLoadTimer = setTimeout(() => { offerBrowse.state = 'normal'; if (route() === 'nearby/offers') renderOfferResults(); },900);
}
function renderOfferResults() {
  const target = document.getElementById('offer-results'); if (!target) return;
  const offers = offerBrowse.state === 'normal' ? filteredOffers() : [];
  const kind = offerBrowse.state === 'normal' ? (offers.length ? 'normal' : 'empty') : offerBrowse.state;
  target.setAttribute('aria-busy',String(kind === 'loading'));
  if (kind === 'normal') target.innerHTML = offers.map(offerCard).join('');
  else if (kind === 'loading') target.innerHTML = `<div class="state-card" role="status"><span class="loading-symbol">${icon('loader-circle')}</span><h3>نحضّرو في المعاونات…</h3><p>شويّة وقت وتظهرلك الحاجات المتوفّرة.</p><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>`;
  else if (kind === 'error') target.innerHTML = `<div class="state-card" role="alert">${icon('triangle-alert')}<h3>ما نجّمناش نجيبو المعاونات</h3><p>اختياراتك محفوظة. جرّب مرّة أخرى.</p><button class="btn secondary" data-offer-browse="retry">نعاود نحاول</button></div>`;
  else target.innerHTML = `<div class="state-card">${icon('search')}<h3>ما فمّاش معاونة تواتي بحثك توا</h3><p>نحّي التصفية ولا اختار حومة أخرى.</p><div class="state-actions"><button class="btn secondary" data-offer-browse="clear">نحّي التصفية</button><button class="text-button" data-action="location">نبدّل الحومة</button></div><a class="text-button offer-empty-request" href="#request/new">ما لقيتش؟ اطلب معاونة</a></div>`;
  document.getElementById('offer-count').textContent = kind === 'loading' ? '…' : offers.length;
  document.getElementById('offer-sort-label').textContent = ({nearest:'الأقرب ليك',recent:'الأجدد الأوّل',ending:'اللي يوفى وقتو قبل'})[offerBrowse.sort];
  document.getElementById('offer-result-status').textContent = kind === 'normal' ? `${offers.length} معاونات متوفّرة` : kind === 'empty' ? 'ما فمّاش نتائج لبحثك' : '';
}
function showOfferFilters() {
  openModal('لوّج على معاونة تواتيك', `<div class="form-field"><label for="offer-filter-kind">شنوة تلوّج عليه</label><select id="offer-filter-kind"><option value="all">حاجات ووقت للمعاونة</option><option value="give" ${offerBrowse.kind === 'give' ? 'selected' : ''}>حاجة تتعطى</option><option value="time" ${offerBrowse.kind === 'time' ? 'selected' : ''}>وقت للمعاونة</option></select></div><div class="form-field"><label for="offer-filter-radius">قدّاش نبعد في البحث</label><select id="offer-filter-radius">${OFFER_RADII.map(n=>`<option value="${n}" ${offerBrowse.radius === n ? 'selected' : ''}>في حدود ${n} كم</option>`).join('')}</select></div><div class="form-field"><label for="offer-filter-sort">رتّب حسب</label><select id="offer-filter-sort"><option value="nearest">الأقرب ليك</option><option value="recent" ${offerBrowse.sort === 'recent' ? 'selected' : ''}>الأجدد الأوّل</option><option value="ending" ${offerBrowse.sort === 'ending' ? 'selected' : ''}>اللي يوفى وقتو قبل</option></select></div>`, '<button class="btn secondary" data-offer-browse="reset-filters">نرجّع الأصل</button><button class="btn primary" data-offer-browse="apply-filters">ورّيني المعاونات</button>');
}
function showMedicineOfferInfo() {
  openModal('الأدوية عندها مسار خاص', `<div class="medicine-offer-intro">${icon('heart')}<h3>التبرّع بالأدوية يتراجع مع جهة صحّية مخوّلة.</h3></div><p>الأدوية ما تتنشرش هنا كعرض بين الأفراد. يلزم صيدلي ولا جهة صحّية مخوّلة يراجع شنوّة ينجم يتقبل وكيفاش.</p><div class="privacy-note">${icon('info')}<span>المسار هذا موش متاح عبر فزعة توا. اسأل صيدلي على الطريقة المناسبة للتصرّف في الأدوية اللي عندك.</span></div><p>تنجم تعرض مستلزمات بحالة باهية، كيما مشّاية، ولا وقت للمعاونة في الحومة.</p>`, '<button class="btn primary full" data-action="close-modal">فهمت، نرجع</button>');
}
function handleOfferBrowseClick(target) {
  if (target.dataset.offerCategory) {
    offerBrowse.category = target.dataset.offerCategory; offerBrowse.scroll = 0;
    document.querySelectorAll('[data-offer-category]').forEach(el => { const on=el.dataset.offerCategory === offerBrowse.category; el.classList.toggle('active',on); el.setAttribute('aria-pressed',on); });
    renderOfferResults(); return true;
  }
  const action = target.dataset.offerBrowse;
  if (!action) return false;
  if (action === 'filters') showOfferFilters();
  else if (action === 'medicine') showMedicineOfferInfo();
  else if (action === 'clear') { Object.assign(offerBrowse,{category:'all',search:'',kind:'all',sort:'nearest',scroll:0,state:'normal'}); offerBrowse.radius=OFFER_DEFAULT_RADIUS; render(); }
  else if (action === 'retry') { offerBrowse.state='loading'; render(); }
  else if (action === 'reset-filters') { document.getElementById('offer-filter-kind').value='all'; document.getElementById('offer-filter-radius').value=String(OFFER_DEFAULT_RADIUS); document.getElementById('offer-filter-sort').value='nearest'; }
  else if (action === 'apply-filters') { offerBrowse.kind=document.getElementById('offer-filter-kind').value; offerBrowse.radius=Number(document.getElementById('offer-filter-radius').value); offerBrowse.sort=document.getElementById('offer-filter-sort').value; offerBrowse.scroll=0; closeModal(); render(); }
  return true;
}
function handleOfferBrowseInput(event) {
  if (event.target.id === 'offer-search') { offerBrowse.search=event.target.value; offerBrowse.scroll=0; renderOfferResults(); }
}

