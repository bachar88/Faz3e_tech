'use strict';

// Presentation-only map, panels and review scenarios. No remote services.
let pickerMap = null;
let pickerMarker = null;
let pickerState = null;
let nearbyLoadTimer = null;
let keyboardBaseline = 0;

function offlineNotice() {
  return `<div class="connection-notice" role="status">${icon('info')}<span>الاتصال مقطوع. اللي كتبتو يبقى محفوظ.</span><button class="text-button" data-action="restore-connection">نعاود الاتصال</button></div>`;
}

function rememberNearbyPosition() {
  if (!document.querySelector('.nearby-view')) return;
  ui.listScroll = document.getElementById('request-list')?.scrollTop || 0;
  ui.pageScroll = window.scrollY;
}
function restoreNearbyPosition() {
  requestAnimationFrame(() => {
    const list = document.getElementById('request-list');
    if (list) list.scrollTop = ui.listScroll || 0;
    if (ui.view === 'list') window.scrollTo({ top: ui.pageScroll || 0, behavior: 'instant' });
  });
}

function renderNearby() {
  app.innerHTML = `<section class="nearby-view discovery-view" data-view="${ui.view}" data-preview="${ui.previewOpen ? 'open' : 'closed'}" data-offline="${demo.offline}">
    <div class="explore-intro discovery-intro">${nearbyIntro('requests')}</div>
    <div class="explore-controls discovery-controls">${nearbyBrowseControls('requests')}</div>
    <div class="list-heading discovery-toolbar"><h2><span class="desktop-label">طلبات قريبة</span><span class="mobile-label">قريب ليك</span> <span id="result-count" class="count"></span></h2><div class="list-actions"><button class="filter-button ${ui.urgency !== 'all' || ui.radius !== 3 || ui.sort !== 'nearest' ? 'has-filters' : ''}" data-action="filters" aria-label="صفّي الطلبات">${icon('sliders-horizontal')}</button><div class="view-switch" role="group" aria-label="كيفاش نوري الطلبات"><button class="${ui.view === 'map' ? 'active' : ''}" data-map-view="map" aria-pressed="${ui.view === 'map'}">${icon('map')}<span>خريطة</span></button><button class="${ui.view === 'list' ? 'active' : ''}" data-map-view="list" aria-pressed="${ui.view === 'list'}">${icon('menu')}<span>قائمة</span></button></div></div></div>
    ${demo.offline ? offlineNotice() : ''}
    <div class="request-list" id="request-list" aria-label="طلبات معاونة قريبة"></div>
    <div class="map-panel"><div id="map" role="region" aria-label="خريطة طلبات معاونة تجريبية في وسط تونس"></div><div class="map-topline"><span class="map-label">${icon('hand-helping')}<span id="map-count-label"></span></span></div><div class="map-tools"><button class="icon-button" data-action="zoom-in" aria-label="كبّر الخريطة">${icon('plus')}</button><button class="icon-button" data-action="zoom-out" aria-label="صغّر الخريطة">${icon('minus')}</button><button class="icon-button" data-action="locate" aria-label="رجّع الخريطة للحومة اللي اخترتها">${icon('locate-fixed')}</button></div><button class="map-privacy" data-action="privacy">${icon('lock')}بلايص تقريبية</button><div id="map-state" class="map-state" hidden></div><div id="map-preview" class="map-preview" hidden></div></div>
    <a class="btn primary mobile-request-button" href="#request/new"><span class="request-cta-icon" aria-hidden="true">${icon('plus')}</span>نستحق معاونة</a></section>`;
  renderNearbyResults();
  requestAnimationFrame(initMap);
  clearTimeout(nearbyLoadTimer);
  if (demo.nearby === 'loading') nearbyLoadTimer = setTimeout(() => {
    if (demo.nearby !== 'loading') return;
    demo.nearby = 'normal';
    if (route() === 'nearby') renderNearbyResults();
  }, 1400);
}

function nearbyStateMarkup(kind, inMap = false) {
  if (kind === 'loading') return `<div class="state-card loading-state" role="status" aria-live="polite"><span class="loading-symbol">${icon('loader-circle')}</span><h3>نحضّرو في الطلبات…</h3><p>شويّة وقت وتظهرلك الحومة.</p><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>`;
  if (kind === 'error') return `<div class="state-card" role="alert">${icon('triangle-alert')}<h3>ما نجّمناش نجيبو الطلبات</h3><p>اختياراتك ما تبدّلتش. جرّب مرّة أخرى.</p><button class="btn secondary" data-action="retry-nearby">${icon('rotate-ccw')}نعاود نحاول</button></div>`;
  return `<div class="state-card ${inMap ? 'map-empty' : ''}">${icon('search')}<h3>ما فمّاش طلبات قريبة توا</h3><p>جرّب حومة أخرى ولا نحّي التصفية.</p><div class="state-actions"><button class="btn secondary" data-action="clear-filters">نحّي التصفية</button><button class="text-button" data-action="location">نبدّل الحومة</button></div></div>`;
}
function renderNearbyResults() {
  const el = document.getElementById('request-list');
  if (!el) return;
  const items = demo.nearby === 'normal' ? filteredRequests() : [];
  const kind = demo.nearby === 'normal' ? (items.length ? 'normal' : 'empty') : demo.nearby;
  const visible = requestsOnMap();
  if (![...items, ...visible].some(r => r.id === ui.selected)) ui.selected = items[0]?.id || '';
  el.setAttribute('aria-busy', String(kind === 'loading'));
  el.innerHTML = kind === 'normal' ? items.map(requestCard).join('') : nearbyStateMarkup(kind);
  document.getElementById('result-count').textContent = kind === 'loading' ? '…' : items.length;
  document.getElementById('map-count-label').textContent = kind === 'loading' ? 'نحضّرو في الحومة' : `${visible.length} ${visible.length === 1 ? 'طلب' : 'طلبات'} في الخريطة`;
  const mapState = document.getElementById('map-state');
  mapState.hidden = true;
  mapState.innerHTML = '';
  document.querySelector('.map-panel').dataset.state = visible.length && kind === 'empty' ? 'normal' : kind;
  updateMapMarkers(); renderMapPreview();
}
function initMap() {
  const element = document.getElementById('map');
  if (!element) return;
  if (!window.L) {
    element.innerHTML = `<img class="map-fallback" src="assets/tunis-map.webp" alt="خريطة وسط تونس">${staticMapCredit()}<div class="map-fallback-notice">الخريطة موش تفاعلية توا. الطلبات موجودة في القائمة.</div>`;
    return;
  }
  map = L.map(element, { zoomControl: false, attributionControl: true, minZoom: 13, maxZoom: 17, maxBounds: BOUNDS, maxBoundsViscosity: 1, scrollWheelZoom: true });
  L.imageOverlay('assets/tunis-map.webp', BOUNDS, { attribution: MAP_ATTRIBUTION }).addTo(map);
  const minimum = Math.max(13, map.getBoundsZoom(BOUNDS, true));
  map.setMinZoom(minimum); map.setView(mapCenter, Math.max(minimum, mapZoom));
  map.attributionControl.setPrefix(false).setPosition('bottomleft');
  L.marker(AREAS[ui.area] || CENTER, { icon: L.divIcon({ className: 'you-marker', html: '<span class="you-dot"></span>', iconSize: [22,22], iconAnchor: [11,11] }), title: 'وسط الحومة اللي اخترتها', keyboard: false }).addTo(map);
  updateMapMarkers(); requestAnimationFrame(() => map?.invalidateSize());
}
function requestsOnMap() { return filteredRequests(); }
function updateMapMarkers() {
  if (!map) return;
  markers.forEach(marker => marker.remove()); markers = [];
  if (demo.nearby !== 'normal') return;
  requestsOnMap().forEach(r => {
    const c = CATEGORIES[r.category];
    const label = `${r.title}, ${c.label}, ${URGENCY[r.urgency]}, بلاصة تقريبية${r.official ? ', مصدر رسمي' : ''}`;
    const marker = L.marker(r.coordinates, { icon: L.divIcon({ className: `map-pin ${r.official ? 'official-source' : ''} ${ui.selected === r.id ? 'selected' : ''} ${r.urgency === 'urgent' ? 'urgent' : ''}`, html: `<span class="map-pin-core" style="background:${c.color}">${icon(r.icon || c.icon)}</span>${r.urgency === 'urgent' ? '<span class="pin-alert">!</span>' : ''}`, iconSize: [44,52], iconAnchor: [22,48] }), title: label, alt: r.title, riseOnHover: true });
    marker.on('click', () => {
      ui.selected = r.id; ui.previewOpen = true;
      updateMapMarkers(); renderMapPreview();
      document.querySelectorAll('[data-request-card]').forEach(el => el.classList.toggle('selected', el.dataset.requestCard === r.id));
      document.getElementById('map-preview-title')?.focus({preventScroll:true});
    });
    marker.addTo(map);
    marker.getElement()?.setAttribute('aria-label', label);
    markers.push(marker);
  });
}
function renderMapPreview() {
  const el = document.getElementById('map-preview'); if (!el) return;
  const r = findRequest(ui.selected);
  const show = demo.nearby === 'normal' && r && requestsOnMap().some(item => item.id === r.id) && (window.innerWidth > 760 || ui.previewOpen);
  el.hidden = !show;
  const view = document.querySelector('.nearby-view');
  if (view) view.dataset.preview = show ? 'open' : 'closed';
  if (!show) return;
  el.innerHTML = `<div class="preview-top">${categoryBadge(r)}${urgencyBadge(r)}<button class="icon-button preview-close" data-action="dismiss-preview" aria-label="سكّر لمحة الطلب">${icon('x')}</button></div>${r.official ? `<p class="official-source-label">${icon('badge-check')}مصدر رسمي</p>` : ''}<h3 id="map-preview-title" tabindex="-1" dir="auto">${esc(r.title)}</h3><div class="preview-meta"><span>${icon('map-pin')}${distance(r.distance)}</span><span>${esc(timeLabel(r.age))}</span></div><a class="btn primary preview-action" href="#request/${r.id}">شوف الطلب</a>`;
}

function openModal(title, body, footer = '', className = '') {
  if (!modalRoot.firstElementChild) modalReturnFocus = document.activeElement;
  destroyLocationPicker();
  if (privateMap) { privateMap.remove(); privateMap = null; }
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal sheet ${className}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="sheet-handle" aria-hidden="true"></div><div class="modal-header"><h2 id="modal-title">${title}</h2><button class="icon-button" data-action="close-modal" aria-label="سكّر النافذة">${icon('x')}</button></div><div class="modal-body">${body}</div>${footer ? `<div class="modal-footer">${footer}</div>` : ''}</section></div>`;
  document.body.classList.add('modal-open');
  requestAnimationFrame(() => modalRoot.querySelector('.modal-header button')?.focus({preventScroll:true}));
}
function closeModal() {
  destroyLocationPicker();
  if (privateMap) { privateMap.remove(); privateMap = null; }
  modalRoot.innerHTML = ''; document.body.classList.remove('modal-open');
  if (modalReturnFocus?.isConnected) modalReturnFocus.focus({preventScroll:true});
  modalReturnFocus = null;
}
function showFilters() {
  openModal('لوّج على طلب يناسبك', `<p class="modal-intro">اختيارات قليلة، باش تلقى المعاونة اللي تناسبك.</p><div class="form-field"><label for="filter-radius">قدّاش نبعد في البحث</label><select id="filter-radius">${[1,3,5].map(n => `<option value="${n}" ${ui.radius === n ? 'selected' : ''}>في حدود ${n} كم</option>`).join('')}</select></div><div class="form-field"><label for="filter-urgency">وقتاش المعاونة مطلوبة</label><select id="filter-urgency"><option value="all">أي وقت</option>${Object.entries(URGENCY).map(([key,label]) => `<option value="${key}" ${ui.urgency === key ? 'selected' : ''}>${label}</option>`).join('')}</select></div><div class="form-field"><label for="filter-sort">رتّب حسب</label><select id="filter-sort"><option value="nearest" ${ui.sort === 'nearest' ? 'selected' : ''}>الأقرب الأوّل</option><option value="recent" ${ui.sort === 'recent' ? 'selected' : ''}>الأجدد الأوّل</option><option value="urgent" ${ui.sort === 'urgent' ? 'selected' : ''}>المستعجل الأوّل</option></select></div>`, '<button class="btn secondary" data-action="reset-filters">نرجّع الأصل</button><button class="btn primary" data-action="apply-filters">ورّيني الطلبات</button>', 'filter-sheet');
}

function destroyLocationPicker() {
  if (pickerMap) { pickerMap.remove(); pickerMap = null; }
  pickerMarker = null; pickerState = null;
}
function showLocationPicker(context = 'browse') {
  const editingPoint = context === 'draft' || context === 'offer-draft';
  const locationDraft = context === 'offer-draft' ? getOfferDraftLocation() : draft;
  const area = editingPoint ? locationDraft.area : ui.area;
  const coords = editingPoint ? [...locationDraft.coordinates] : [...(AREAS[area] || CENTER)];
  openModal(editingPoint ? 'نختار بلاصة المعاونة' : 'نختار الحومة', `<p class="modal-intro">${editingPoint ? 'اختار بلاصة التلاقي. الناس تشوف الحومة بالتقريب.' : 'اختار حومة باش تشوف المعاونات القريبة منها.'}</p><button class="btn secondary full" data-action="picker-use-location">${icon('locate-fixed')}استعمل بلاصتي</button><p id="picker-status" class="field-hint" role="status">بلاصة تجريبية في وسط تونس. تنجم تختارها وحدك لتحت.</p><div class="form-field"><label for="picker-area">نختار الحومة وحدي</label><select id="picker-area">${Object.keys(AREAS).map(a => `<option value="${esc(a)}" ${a === area ? 'selected' : ''}>${esc(areaLabel(a))}</option>`).join('')}</select></div><div class="location-picker-map" id="location-picker-map" role="region" aria-label="نختار نقطة على خريطة وسط تونس"></div><p class="field-hint">${editingPoint ? 'تنجم تضغط على الخريطة باش تحدّد نقطة التلاقي، ولا تختار الحومة من القائمة.' : 'الحومة والمسافة يظهروا بالتقريب.'}</p><div class="location-privacy-note">${icon('lock')}<span>بلاصة التلاقي الخاصة تظهر كان بعد ما تتأكّد المعاونة.</span></div>`, '<button class="btn secondary" data-action="close-modal">نرجع</button><button class="btn primary" data-action="confirm-picker">نأكّد البلاصة</button>', 'location-sheet');
  pickerState = { context, area, coords, returnRoute: ui.nearbyMode === 'offers' ? 'nearby/offers' : 'nearby' };
  requestAnimationFrame(() => {
    const element = document.getElementById('location-picker-map');
    if (!element || !pickerState) return;
    if (!window.L) { element.innerHTML = `<img class="map-fallback" src="assets/tunis-map.webp" alt="خريطة وسط تونس">${staticMapCredit()}`; return; }
    pickerMap = L.map(element,{zoomControl:false,minZoom:14,maxZoom:17,maxBounds:BOUNDS,maxBoundsViscosity:1,scrollWheelZoom:false}).setView(coords,15);
    L.imageOverlay('assets/tunis-map.webp',BOUNDS,{attribution:MAP_ATTRIBUTION}).addTo(pickerMap);
    pickerMap.attributionControl.setPrefix(false).setPosition('bottomleft');
    pickerMarker = L.marker(coords,{icon:L.divIcon({className:'you-marker',html:'<span class="you-dot"></span>',iconSize:[24,24],iconAnchor:[12,12]}),title:'النقطة اللي اخترتها',keyboard:false}).addTo(pickerMap);
    pickerMap.on('click', e => {
      if (!pickerState || !['draft','offer-draft'].includes(pickerState.context)) return;
      const lat = Math.max(BOUNDS[0][0],Math.min(BOUNDS[1][0],e.latlng.lat));
      const lng = Math.max(BOUNDS[0][1],Math.min(BOUNDS[1][1],e.latlng.lng));
      pickerState.coords = [lat,lng];
      pickerState.area = Object.keys(AREAS).sort((a,b) => Math.hypot(AREAS[a][0]-lat,AREAS[a][1]-lng)-Math.hypot(AREAS[b][0]-lat,AREAS[b][1]-lng))[0];
      document.getElementById('picker-area').value = pickerState.area;
      pickerMarker.setLatLng(pickerState.coords);
      document.getElementById('picker-status').textContent = 'النقطة تبدّلت. أكّدها كي تولّي تواتيك.';
    });
    requestAnimationFrame(() => pickerMap?.invalidateSize());
  });
}
function handlePickerChange(event) {
  if (event.target.id !== 'picker-area' || !pickerState) return false;
  pickerState.area = event.target.value;
  pickerState.coords = [...(pickerState.points?.[pickerState.area] || AREAS[pickerState.area])];
  pickerMarker?.setLatLng(pickerState.coords); pickerMap?.panTo(pickerState.coords);
  document.getElementById('picker-status').textContent = 'الحومة تبدّلت. تنجم تأكّد اختيارك.';
  return true;
}
function useSampleLocation() {
  const hint = document.getElementById('picker-status');
  if (!hint || !pickerState) return;
  if (demo.location === 'denied') {
    hint.classList.add('inline-location-error');
    hint.innerHTML = `${icon('info')}ما نجّمناش نحدّدو بلاصتك. اختار الحومة من القائمة، وتكمّل عادي.`;
    document.getElementById('picker-area').focus(); return;
  }
  pickerState.area = 'Tunis Centre'; pickerState.coords = [...CENTER];
  document.getElementById('picker-area').value = pickerState.area;
  pickerMarker?.setLatLng(CENTER); pickerMap?.panTo(CENTER);
  hint.classList.remove('inline-location-error');
  hint.textContent = 'حطّينا بلاصة المثال في وسط تونس. تنجم تبدّلها قبل التأكيد.';
}
function applyPicker() {
  if (!pickerState) return;
  const selection = { ...pickerState, coords:[...pickerState.coords] };
  closeModal();
  if (selection.context === 'offer-draft') {
    applyOfferDraftLocation({area:selection.area,coordinates:selection.coords});
  } else if (selection.context === 'draft') {
    draft.area = selection.area; draft.coordinates = selection.coords;
    persistDraft(); renderCreate();
    document.querySelector('[data-form-action="choose-location"], [data-action="draft-location"]')?.focus({preventScroll:true});
  } else {
    cleanupMap(); ui.area = selection.area; mapCenter = selection.coords; mapZoom = 15;
    ui.listScroll = 0; ui.pageScroll = 0; ui.previewOpen = false;
    offerBrowse.scroll = 0;
    if (offerBrowse.state === 'empty') offerBrowse.state = 'normal';
    if (demo.nearby === 'empty') demo.nearby = 'normal';
    if (route() === selection.returnRoute) render(); else navigate(selection.returnRoute);
  }
}

function showScenarioPanel() {
  const rows = [
    ['offer','فمّا شكون عرض المعاونة','راجع المعاون وأكّد ولا ارفض.','hand-helping'],
    ['pending','عرضي يستنّى في التأكيد','شوف التجربة من جهة المعاون.','clock'],
    ['accepted','معاونة ماشية','المحادثة وبلاصة التلاقي بعد التأكيد.','check-circle'],
    ['unread','مساج جديد','علامة الرسايل الجديدة في نشاطي.','message-circle'],
    ['no-response','طلب من غير جواب','تعديل الطلب ولا تغيير الحومة.','clock'],
    ['expired','طلب وفى وقتو','نجدّد الطلب ولا نتعدّى.','calendar'],
    ['unavailable','طلب ما عادش متوفّر','الرجوع للطلبات القريبة.','info'],
    ['nearby-empty','حومة من غير طلبات','حالة فارغة مع اختيار واضح.','search'],
    ['nearby-loading','الطلبات تتحمّل','عرض قصير لحالة التحميل.','loader-circle'],
    ['nearby-error','تحميل ما نجحش','نعاود نحاول من غير ما نضيّع الاختيارات.','rotate-ccw'],
    ['offline','الاتصال مقطوع','المسودّة تبقى، والنشر يستنّى الاتصال.','info'],
    ['publish-error','النشر ما نجحش','جرّب نشر طلب، وبعد عاود المحاولة.','triangle-alert'],
    ['message-error','مساج ما تبعثش','ابعث مساج وجرّب تعاود تبعثو.','send'],
    ['location-denied','تحديد البلاصة موش متاح','اختيار يدوي من نفس النافذة.','map-pin'],
    ['available-incoming','شكون يستحق العرض متاعي','راجع الطلب وأكّد الحجز.','hand-helping'],
    ['available-pending','طلبت معاونة متوفّرة','تستنى في تأكيد صاحب العرض.','clock'],
    ['available-reserved','معاونة محجوزة','المحادثة وبلاصة التلاقي بعد التأكيد.','check-circle'],
    ['available-expired','عرض وفى وقتو','جدّد عرضك كان مازال متوفّر.','calendar'],
    ['available-empty','ما فمّاش عروض قريبة','حالة فارغة، مع الرجوع لطلب معاونة.','search'],
    ['available-error','العروض ما تحمّلوش','جرّب تعاود التحميل.','triangle-alert'],
    ['available-publish-error','نشر العرض ما نجحش','مسودتك تبقى وتعاود المحاولة.','rotate-ccw'],
    ['available-message-error','مساج العرض ما تبعثش','جرّب إعادة إرسال المساج.','send']
  ];
  openModal('سيناريوهات العرض', `<p class="scenario-note">واجهات تجريبية للمراجعة مع الفريق. الطلبات والرسايل أمثلة محلّية، وما يتبعث شي لناس آخرين.</p><div class="scenario-grid">${rows.filter(([key]) => !key.startsWith('available-')).map(([key,title,desc,symbol]) => `<button class="scenario-card" data-scenario="${key}">${icon(symbol)}<span><strong>${title}</strong><small>${desc}</small></span></button>`).join('')}</div><h3 class="scenario-group-title">معاونة متوفّرة</h3><div class="scenario-grid">${rows.filter(([key]) => key.startsWith('available-')).map(([key,title,desc,symbol]) => `<button class="scenario-card" data-scenario="${key}">${icon(symbol)}<span><strong>${title}</strong><small>${desc}</small></span></button>`).join('')}</div>`, '<button class="btn secondary full" data-action="normal-scenario">نرجع للعرض العادي</button>', 'scenario-sheet');
}
function runScenario(kind) {
  demo.offline = false; demo.failNextPublish = false; demo.failNextMessage = false; demo.nearby = 'normal'; demo.location = 'normal';
  offerBrowse.state = 'normal';
  closeModal();
  if (kind.startsWith('available-')) {
    const name = kind.slice(10);
    if (name === 'empty' || name === 'error') { offerBrowse.state = name; navigate('nearby/offers'); return; }
    if (name === 'publish-error') { demo.failNextPublish = true; navigate('offer/new'); return; }
    if (name === 'message-error') { demo.failNextMessage = true; navigate(createOfferScenario('reserved')); return; }
    navigate(createOfferScenario(name)); return;
  }
  if (kind.startsWith('nearby-')) {
    demo.nearby = kind.slice(7); ui.previewOpen = false;
    navigate('nearby'); return;
  }
  if (kind === 'location-denied') { demo.location = 'denied'; showLocationPicker('browse'); return; }
  if (kind === 'offline' || kind === 'publish-error') {
    demo.offline = kind === 'offline'; demo.failNextPublish = kind === 'publish-error'; navigate('request/new'); return;
  }
  if (kind === 'message-error') { demo.failNextMessage = true; navigate(createFlowScenario('accepted')); return; }
  const destination = createFlowScenario(kind);
  if (destination) navigate(destination);
}
function handleExperienceClick(target) {
  if (target.dataset.scenario) { runScenario(target.dataset.scenario); return true; }
  const action = target.dataset.action;
  if (action === 'scenarios') showScenarioPanel();
  else if (action === 'normal-scenario') {
    Object.assign(demo,{offline:false,failNextPublish:false,failNextMessage:false,nearby:'normal',location:'normal'});
    offerBrowse.state = 'normal';
    navigate(ui.nearbyMode === 'offers' ? 'nearby/offers' : 'nearby'); toast('رجعنا للعرض العادي.');
  } else if (action === 'restore-connection') { demo.offline = false; toast('الاتصال رجع. تنجم تعاود المحاولة.'); render(); }
  else if (action === 'retry-nearby') { demo.nearby = 'loading'; render(); }
  else if (action === 'picker-use-location') useSampleLocation();
  else if (action === 'confirm-picker') applyPicker();
  else if (action === 'draft-location' || action === 'use-location') showLocationPicker('draft');
  else return false;
  return true;
}
function updateKeyboardLayout() {
  const viewport = window.visualViewport;
  const focused = document.activeElement;
  const editing = focused && /INPUT|TEXTAREA/.test(focused.tagName);
  if (!editing) keyboardBaseline = Math.max(keyboardBaseline, window.innerHeight);
  const available = viewport?.height || window.innerHeight;
  const keyboardOpen = Boolean(editing && Math.max(window.innerHeight,keyboardBaseline)-available > 150);
  document.body.classList.toggle('keyboard-open', keyboardOpen);
  document.documentElement.style.setProperty('--visible-height', `${Math.round(available)}px`);
}
