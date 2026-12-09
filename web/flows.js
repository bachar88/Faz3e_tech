'use strict';

/* Local UI scenarios. These functions deliberately make no network requests. */
const FLOW_CLOSED = new Set(['completed', 'cancelled', 'expired', 'declined', 'withdrawn']);
const FLOW_CONFIRMED = new Set(['accepted', 'progress', 'arrived', 'awaiting']);
const flowMessageTimers = new Map();

function flowClosed(r) { return FLOW_CLOSED.has(statusOf(r)); }
function flowConfirmed(r) {
  return FLOW_CONFIRMED.has(statusOf(r)) ||
    Boolean(window.FAZ3A_CONFIG?.live && r.owner === 'me' && r.official && statusOf(r) === 'open' && r.volunteers > 0);
}
function flowMessages(r) { return record(r).messages || []; }
function flowUnread(r) { return flowMessages(r).filter(m => m.from === 'them' && !m.read).length; }
function unreadCount() {
  return [...state.requests, ...state.history].filter(isMine).reduce((total, r) => total + flowUnread(r), 0);
}

function initFlowState() {
  for (const r of [...state.requests, ...state.history]) {
    const rec = record(r);
    for (const message of rec.messages || []) {
      message.id ||= crypto.randomUUID();
      message.delivery ||= 'sent';
      if (message.delivery === 'sending') message.delivery = 'failed';
      if (message.read === undefined) message.read = true;
    }
    if (r.owner === 'me' && flowConfirmed(r) && !r.helperProfile) {
      r.helperProfile = { nickname: typeof r.helper === 'string' && r.helper !== 'me' ? r.helper : 'Yassine', helps: 7, note: 'قريب منك ونجم نعاونك.' };
    }
  }
}

function statusLabel(status) {
  return ({
    open: 'نستنى في معاونة', pending: 'نستنى في التأكيد', accepted: 'المعاونة تأكّدت',
    progress: 'المعاونة ماشية', arrived: 'المعاون وصل', awaiting: 'نستنى في تأكيد الوصول',
    completed: 'وفات', cancelled: 'تلغى', expired: 'وفى وقت الطلب',
    declined: 'العرض ما تقبلش', withdrawn: 'انسحبت'
  })[status] || status;
}

function flowStatusLabel(r) {
  if (statusOf(r) === 'withdrawn' && r.helperWithdrew) return 'المعاون انسحب';
  return statusOf(r) === 'pending' && r.owner === 'me' ? 'عرض معاونة جديد' : statusLabel(statusOf(r));
}

function flowButton(action, id, label, style = 'primary', symbol = '') {
  return `<button type="button" class="btn ${style}" data-flow-action="${action}" data-flow-id="${esc(id)}">${symbol ? icon(symbol) : ''}${label}</button>`;
}

function flowPerson(r) {
  if (r.owner === 'me') return statusOf(r) === 'pending' ? r.offer : r.helperProfile;
  return { nickname: r.nickname, helps: r.helps || 0, official: r.official };
}

function flowPersonCard(person, label) {
  if (!person) return '';
  const caption = window.FAZ3A_CONFIG?.live ? (person.official ? 'طلب رسمي' : '') :
    (person.official ? 'جمعية · حساب للعرض' : `${Number(person.helps) || 0} معاونات مؤكّدة`);
  return `<div class="flow-person-section"><p class="flow-kicker">${label}</p><div class="person-card"><span class="avatar ${person.official ? 'organization-avatar' : ''}" aria-hidden="true">${person.official ? icon('building-2') : esc(person.nickname.slice(0, 2).toUpperCase())}</span><div class="person-info"><strong dir="auto">${esc(person.nickname)}</strong>${caption ? `<span>${caption}</span>` : ''}</div></div>${person.note ? `<p class="flow-offer-note" dir="auto">${esc(person.note)}</p>` : ''}</div>`;
}

function flowApproxMap(r, confirmed = false) {
  return `<div class="detail-map"><img src="assets/tunis-map.webp" alt="خريطة وسط تونس" loading="lazy"><span class="approx-circle ${confirmed ? 'precise' : ''}"><span></span></span><span class="approx-label">${confirmed ? 'بلاصة تلاقي خاصة' : 'الحومة بالتقريب'}</span>${staticMapCredit()}</div>`;
}

function renderDetail(id) {
  const r = findRequest(id);
  if (!r) {
    app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view detail-view">${pageHeading('الطلب هذا ما عادش موجود', '', 'nearby')}<div class="panel empty-state">${icon('search')}<p>تنجم تلقى طلبات أخرى في حومتك.</p><a class="btn primary" href="#nearby">شوف الطلبات القريبة</a></div></section>`;
    return;
  }
  const mine = isSignedIn() && isMine(r);
  const category = CATEGORIES[r.category];
  const unavailable = r.status !== 'open' || Boolean(r.official && r.volunteers >= r.capacity);
  const heading = mine ? 'تابع الطلب متاعك' : unavailable ? 'الطلب ما عادش متوفّر' : r.official ? 'نعاونو مع بعضنا' : 'تنجم تمدّ يد المعاونة؟';
  const description = mine ? 'تلقى آخر تحديث والمحادثة في نشاطك.' : unavailable ? 'حالة الطلب تبدّلت. تنجم تشوف طلب آخر قريب منك.' : r.official ? 'ابعث مشاركتك. الجمعية تأكّدلك قبل ما تشاركك بلاصة التلاقي.' : 'ابعث عرض معاونة. صاحب الطلب يأكّدلك وبعد تتفاهمو على التفاصيل.';
  const action = mine ? `<a class="btn primary full" href="#active/${esc(r.id)}">${icon('activity')}شوف نشاطك</a>` : unavailable ? '<a class="btn primary full" href="#nearby">شوف طلبات أخرى</a>' : flowButton('offer', r.id, r.official ? 'نشارك في الطلب' : 'نجم نعاونك', 'primary full', 'hand-helping');

  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view detail-view flow-detail">
    ${pageHeading('', '', 'nearby')}
    <div class="detail-layout">
      <div class="detail-main">
        <div class="panel detail-hero">
          <div class="detail-topline"><span class="category-badge" style="${categoryStyle(r.category)}">${icon(category.icon)}${category.label}</span>${urgencyBadge(r)}</div>
          <h1 dir="auto">${esc(r.title)}</h1>
          <div class="flow-at-a-glance"><span>${icon('map-pin')}${esc(areaLabel(r.area))}</span><span>${icon('footprints')}${distance(r.distance || 0)}</span><span>${icon('clock')}${esc(timeLabel(r.age))}</span></div>
          ${!mine && unavailable ? `<div class="flow-notice" role="status">${icon('info')}<p>${r.status === 'expired' ? 'وفى الوقت المحدّد للطلب هذا.' : 'الطلب هذا تسكّر ولا لقى شكون يعاون.'}</p></div>` : ''}
          <div class="flow-description"><h2>شنوة المطلوب؟</h2><p dir="auto">${esc(r.description)}</p></div>
          <div class="flow-fact-row"><span>${icon('clock')}وقتاش</span><strong>${URGENCY[r.urgency]}</strong></div>
          <div class="flow-fact-row"><span>${icon('hand-helping')}شنوة يلزم</span><strong dir="auto">${esc(r.needed || 'معاونة من جار قريب')}</strong></div>
          ${r.official ? `<div class="flow-fact-row"><span>${icon('users')}المتطوّعين</span><strong>${r.volunteers || 0} من ${r.capacity} بلايص</strong></div>` : ''}
        </div>
        <div class="panel flow-person-panel">${flowPersonCard({ nickname: r.nickname, helps: r.helps || 0, official: r.official }, r.official ? 'تنظّم فيها' : 'صاحب الطلب')}<p class="field-hint">${r.official && !window.FAZ3A_CONFIG?.live ? 'معلومات الجمعية في النسخة هاذي أمثلة للعرض.' : 'الاسم المستعار يظهر للناس. تفاصيل التلاقي تتشارك بعد التأكيد.'}</p></div>
      </div>
      <aside class="detail-aside">
        <div class="panel map-detail-panel">${flowApproxMap(r)}<div class="privacy-note">${icon('lock')}<p><strong>الحومة ظاهرة بالتقريب.</strong><br>بلاصة التلاقي تظهر بعد قبول المعاونة.</p></div></div>
        <div class="panel detail-actions"><h2>${heading}</h2><p>${description}</p><div class="sticky-action">${action}</div><span class="field-hint">${icon('lock')}نومرو تليفونك يبقى خاص.</span></div>
      </aside>
    </div>
  </section>`;
}

function acceptRequest(id) {
  if (!requireAuth('contact-request', `request/${id}`)) return;
  const r = findRequest(id);
  if (!r || isMine(r)) return;
  if (r.status !== 'open' || (r.official && r.volunteers >= r.capacity)) {
    renderDetail(id);
    toast('الطلب تبدّل. اختار طلب آخر.');
    return;
  }
  if (demo.offline) {
    openModal('عرض المعاونة ما تبعثش', '<div class="flow-notice">'+icon('info')+'<p>الاتّصال مقطوع. جرّب من جديد كي يرجع.</p></div>', flowButton('offer', id, 'نعاود نجرّب', 'primary full', 'rotate-ccw'));
    return;
  }
  const offer = { nickname: state.profile.nickname, helps: state.profile.confirmed, note: 'أنا قريب ونجم نعاونك.', status: 'pending' };
  if (r.official) r.participation = { status: 'pending', helper: 'me', offer, messages: [], draftMessage: '' };
  else { r.helper = 'me'; r.status = 'pending'; r.offer = offer; r.messages = []; }
  r.updatedAt = Date.now();
  save();
  navigate(`active/${id}`);
  toast('عرضك تبعث. تستنى في تأكيد صاحب الطلب.');
}

function flowNextAction(r) {
  const s = statusOf(r), owner = r.owner === 'me';
  if (s === 'pending') return owner ? 'شوف العرض وأكّد اللي يناسبك' : 'صاحب الطلب يراجع عرضك';
  if (s === 'open') return r.noResponse ? 'تنجم تبدّل التفاصيل ولا توسّع البحث' : r.lastOffer === 'withdrawn' ? 'المعاون انسحب وطلبك رجع محلول' : r.lastOffer === 'declined' ? 'طلبك مازال ظاهر للمعاونين' : 'تستنى في شكون يعاونك';
  if (window.FAZ3A_CONFIG?.live && !owner) {
    if (s === 'accepted') return 'تفاهم مع صاحب الطلب على التلاقي';
    if (s === 'completed') return 'المعاونة تأكّدت والطلب تسكّر';
  }
  if (s === 'accepted') return owner ? 'تفاهم مع المعاون على التلاقي' : 'تفاهم على التلاقي وبعد أكّد اللي إنت في الثنيّة';
  if (s === 'progress') return owner ? 'المعاون في الثنيّة' : 'كي توصل، أعلم صاحب الطلب';
  if (s === 'arrived') return owner ? 'كي توصلك المعاونة، أكّدها' : 'كي تكمّل، أعلم صاحب الطلب';
  if (s === 'awaiting') return owner ? 'أكّد اللي المعاونة وصلتك' : 'تستنى في تأكيد صاحب الطلب';
  if (s === 'completed') return record(r).rating || r.ratingsComplete ? 'المعاونة والتقييم تحفّظو' : 'تنجم تزيد تقييم، كان تحب';
  if (s === 'expired') return owner ? 'جدّد الطلب كان مازلت تستحق' : 'وفى وقت الطلب';
  if (s === 'declined') return 'تنجم تلقى شكون آخر يستحق معاونتك';
  if (s === 'withdrawn') return r.helperWithdrew ? 'المعاون انسحب. طلبك الأصلي رجع محلول' : 'انسحابك تحفّظ والطلب ينجم يلقى معاون آخر';
  return 'تلقى التفاصيل في النشاط اللي فات';
}

function renderActivity() {
  if (!isSignedIn()) { renderGuestActivity(); return; }
  const all = [...state.requests, ...state.history].filter(isMine);
  const active = all.filter(r => !flowClosed(r));
  const shown = all.filter(r => ui.activity === 'past' ? flowClosed(r) : !flowClosed(r));
  const offers = offerActivityRecords();
  const activeOffers = offers.filter(o => !offerIsClosed(o));
  const shownOffers = offers.filter(o => ui.activity === 'past' ? offerIsClosed(o) : !offerIsClosed(o));
  const activeCount = active.length + activeOffers.length;
  const pastCount = all.length + offers.length - activeCount;
  const unreadTotal = unreadCount() + offerUnreadCount();
  const requestCards = shown.map(r => {
    const unread = flowUnread(r);
    return `<a class="activity-card flow-activity-card ${unread ? 'has-unread' : ''}" href="#active/${esc(r.id)}"><div class="activity-card-header">${categoryBadge(r)}<span class="status-label ${statusOf(r)}">${flowStatusLabel(r)}</span></div><div class="activity-card-body"><h2 dir="auto">${esc(r.title)}</h2><p>${r.owner === 'me' ? 'إنت طلبت معاونة' : r.official ? 'مشاركتك مع الجمعية' : `معاونتك لـ <bdi>${esc(r.nickname)}</bdi>`}</p><div class="flow-next-line">${icon(flowClosed(r) ? 'check-circle' : 'info')}<span>${flowNextAction(r)}</span></div></div><div class="flow-activity-footer"><span>${icon('map-pin')}${esc(areaLabel(r.area))}</span>${unread ? `<span class="unread-pill">${unread} ${unread === 1 ? 'مساج جديد' : 'رسايل جديدة'}</span>` : '<span>شوف التفاصيل</span>'}</div></a>`;
  }).join('');
  const empty = `<div class="panel empty-state">${icon(ui.activity === 'past' ? 'check-circle' : 'hand-helping')}<h2>${ui.activity === 'past' ? 'ما فماش نشاط سابق توا' : 'معاونتك الجاية تبدا من هنا'}</h2><p>${ui.activity === 'past' ? 'الطلبات والعروض اللي توفى ولا تتلغى تلقاها هنا.' : 'اطلب معاونة، اعرض اللي تنجم تعاون بيه، ولا شوف المتوفّر في حومتك.'}</p><a class="btn primary" href="#nearby">شوف الطلبات القريبة</a><a class="text-button" href="#nearby/offers">شوف المعاونات المتوفّرة</a></div>`;
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view activity-view flow-activity">
    <div class="page-heading"><h1>نشاطي</h1><p>طلباتك ومعاوناتك، خطوة بخطوة.</p></div>
    <div class="activity-tabs" role="group" aria-label="حالة النشاط"><button class="${ui.activity !== 'past' ? 'active' : ''}" data-flow-action="activity-active" aria-pressed="${ui.activity !== 'past'}">مازالت ماشية <span>${activeCount}</span></button><button class="${ui.activity === 'past' ? 'active' : ''}" data-flow-action="activity-past" aria-pressed="${ui.activity === 'past'}">النشاط اللي فات <span>${pastCount}</span></button></div>
    ${unreadTotal ? `<p class="flow-unread-summary">${icon('message-circle')}عندك ${unreadTotal} رسايل جديدة</p>` : ''}
    <div class="activity-list">${shown.length || shownOffers.length
      ? `${shownOffers.length ? `<h2 class="activity-section-title">معاونة متوفّرة</h2>${shownOffers.map(offerActivityCard).join('')}` : ''}${shown.length ? `<h2 class="activity-section-title">طلبات معاونة</h2>${requestCards}` : ''}`
      : empty}</div>
  </section>`;
}

function flowTimeline(r) {
  const s = statusOf(r);
  if (['cancelled', 'expired', 'declined', 'withdrawn'].includes(s)) return '';
  const live = window.FAZ3A_CONFIG?.live;
  const steps = live ? ['الطلب', 'المعاونة', 'وفات'] : ['الطلب', 'العرض', 'التأكيد', 'المعاونة', 'وفات'];
  const pos = live ? ['open', 'accepted', 'completed'].indexOf(s) :
    s === 'open' ? 0 : s === 'pending' ? 1 : s === 'accepted' ? 2 : s === 'completed' ? 4 : 3;
  return `<ol class="flow-timeline" aria-label="مراحل المعاونة">${steps.map((label, index) => `<li class="${index < pos ? 'done' : index === pos ? 'current' : ''}" ${index === pos ? 'aria-current="step"' : ''}><span class="timeline-dot">${index < pos ? icon('check') : `<span class="sr-only">${index + 1}</span>`}</span><span>${label}</span></li>`).join('')}</ol>`;
}

function flowStatusDescription(r) {
  const s = statusOf(r), owner = r.owner === 'me';
  if (window.FAZ3A_CONFIG?.live) {
    if (s === 'open' && r.official && r.volunteers > 0) return 'التسجيل مازال محلول. تنجم تحكي مع المتطوّعين اللي قبلوا.';
    if (s === 'open') return 'طلبك ظاهر في الخريطة.';
    if (s === 'accepted') return 'المعاونة تأكّدت. تفاهمو على بلاصة التلاقي في المحادثة الخاصة.';
  }
  if (s === 'pending') return owner ? 'شوف شكون ينجم يعاونك. إنت تختار قبل ما تتشارك بلاصة التلاقي.' : 'عرضك وصل. بلاصة التلاقي والمحادثة يتحلّو بعد التأكيد.';
  if (s === 'open') return r.noResponse ? 'ما وصلك حتى عرض لتوا. تنجم توضّح الطلب أكثر ولا توسّع المسافة.' : r.lastOffer === 'withdrawn' ? 'المعاون انسحب. طلبك رجع ظاهر في الحومة باش يوصلك عرض آخر، والمحادثة السابقة محفوظة.' : r.lastOffer === 'declined' ? 'العرض ترفض وطلبك مازال محلول. تستنى في عرض آخر.' : 'طلبك ظاهر في الحومة. تنجم تبدّل التفاصيل مادام ما تأكّد حتى معاون.';
  if (s === 'completed') return 'المعاونة تأكّدت والطلب تسكّر. يعطيك الصحة على وقفتك مع حومتك.';
  if (s === 'cancelled') return 'الطلب تسكّر وتنحّى من الطلبات القريبة. الرسايل تبقى في النشاط اللي فات.';
  if (s === 'expired') return 'الوقت المحدّد وفى. راجع التفاصيل وجدّد الطلب كان مازلت تستحق معاونة.';
  if (s === 'declined') return 'صاحب الطلب ما قبلش العرض هالمرة. تنجم تشوف طلب آخر.';
  if (s === 'withdrawn') return r.helperWithdrew ? 'المعاون انسحب والمعاونة هاذي تسكّرت. طلبك الأصلي رجع محلول، وتلقى الرسايل السابقة هنا.' : 'انسحابك تحفّظ. تنجم ترجع للطلبات القريبة وقت اللي تكون حاضر.';
  if (s === 'awaiting') return owner ? 'المعاون كمّل. أكّد كان المعاونة وصلتك، وبعد تنجم تقيّم التجربة.' : 'أعلمت صاحب الطلب اللي المعاونة وفات. بقي كان تأكيده.';
  if (s === 'arrived') return owner ? 'المعاون قال اللي وصل. تفاهمو في المحادثة على آخر التفاصيل.' : 'أعلمت صاحب الطلب اللي وصلت. كي تكمّل المعاونة، أكّد لتحت.';
  if (s === 'progress') return owner ? 'المعاون في الثنيّة. تنجم تبعثلو مساج كان تبدّلت حاجة.' : 'صاحب الطلب يعرف اللي إنت في الثنيّة.';
  return owner ? 'قبلت المعاونة. توا تنجمو تتفاهمو في المحادثة الخاصة.' : 'صاحب الطلب قبل عرضك. توا تنجم تشوف بلاصة التلاقي وتتفاهم معاه.';
}

function activeActions(r) {
  const s = statusOf(r), owner = r.owner === 'me', id = r.id;
  if (s === 'open' && owner) return `<div class="flow-actions"><a class="btn secondary" href="#request/edit/${esc(id)}">${icon('pencil')}نبدّل الطلب</a>${r.noResponse ? flowButton('widen', id, r.radius >= 5 ? 'البحث توسّع لـ 5 كم' : 'نوسّع البحث لـ 5 كم', 'primary', 'map') : ''}${r.lastExchangeId ? `<a class="btn ghost" href="#active/${esc(r.lastExchangeId)}">${icon('message-circle')}المحادثة السابقة</a>` : ''}</div>`;
  if (s === 'pending' && owner) return `<div class="flow-actions">${flowButton('confirm-offer', id, 'نقبل المعاونة', 'primary', 'check')}${flowButton('decline-offer', id, 'ما يناسبنيش', 'secondary')}</div>`;
  if (s === 'pending') return `<p class="flow-waiting-line">${icon('clock')}نعلّموك كي صاحب الطلب يأكّد.</p>`;
  if (s === 'expired' && owner) return `<div class="flow-actions">${flowButton('renew', id, 'نجدّد الطلب', 'primary', 'rotate-ccw')}<a class="btn secondary" href="#nearby">نرجع للخريطة</a></div>`;
  if (s === 'completed') return `<div class="flow-actions">${record(r).rating ? '' : flowButton('rate', id, 'نقيّم التجربة', 'secondary', 'star')}<a class="btn ${record(r).rating ? 'primary' : 'ghost'}" href="#nearby">نرجع للطلبات</a></div>`;
  if (flowClosed(r)) return '<div class="flow-actions"><a class="btn primary" href="#nearby">شوف طلبات أخرى</a></div>';
  if (owner && ['arrived', 'awaiting'].includes(s)) return `<div class="flow-actions">${flowButton('complete', id, 'المعاونة وصلتني', 'primary', 'check-circle')}</div>`;
  if (owner) return `<div class="flow-actions">${flowButton('open-chat', id, 'نحلّ المحادثة', 'primary', 'message-circle')}</div>`;
  const next = { accepted: ['progress', 'أنا في الثنيّة', 'navigation'], progress: ['arrived', 'وصلت', 'map-pin'], arrived: ['awaiting', 'المعاونة وفات', 'check'] }[s];
  return next ? `<div class="flow-actions">${flowButton(`progress-${next[0]}`, id, next[1], 'primary', next[2])}</div>` : '<p class="flow-waiting-line">'+icon('clock')+'نستنى في تأكيد صاحب الطلب.</p>';
}

function flowDemoControls(r) {
  const s = statusOf(r), owner = r.owner === 'me';
  let actions = '';
  if (owner && s === 'open') actions = flowButton('demo-offer', r.id, 'يوصل عرض معاونة', 'secondary') + flowButton('demo-no-response', r.id, 'ما يوصل حتى عرض', 'ghost') + flowButton('demo-expire', r.id, 'يوفى وقت الطلب', 'ghost');
  else if (!owner && s === 'pending') actions = flowButton('demo-accept', r.id, 'صاحب الطلب يقبل', 'secondary') + flowButton('demo-decline', r.id, 'صاحب الطلب يرفض', 'ghost');
  else if (owner && flowConfirmed(r)) {
    const next = { accepted: ['progress', 'المعاون في الثنيّة'], progress: ['arrived', 'المعاون وصل'], arrived: ['awaiting', 'المعاون كمّل'] }[s];
    if (next) actions += flowButton(`demo-${next[0]}`, r.id, next[1], 'secondary');
    actions += flowButton('demo-withdraw', r.id, 'المعاون ينسحب', 'ghost');
  } else if (!owner && s === 'awaiting') actions = flowButton('demo-complete', r.id, 'صاحب الطلب يأكّد', 'secondary');
  if (flowConfirmed(r)) actions += flowButton('demo-message', r.id, 'يوصل مساج جديد', 'ghost', 'message-circle');
  if (!actions) return '';
  return `<details class="flow-demo-controls"><summary>${icon('sliders-horizontal')}عرض السيناريو</summary><p>هاذم أزرار للعرض: يورّيو شنوة يصير من الطرف الآخر.</p><div class="flow-demo-actions">${actions}</div></details>`;
}

function renderActive(id) {
  const r = findRequest(id);
  if (!r || !isMine(r)) { navigate(r ? `request/${id}` : 'activity'); return; }
  const rec = record(r), s = statusOf(r), owner = r.owner === 'me', confirmed = flowConfirmed(r), closed = flowClosed(r);
  const person = flowPerson(r);
  const titles = { open: 'طلبك حاضر.', pending: owner ? 'فمّا شكون يحب يعاونك.' : 'عرضك وصل.', accepted: 'تفاهمو على التلاقي.', progress: owner ? 'المعاون في الثنيّة.' : 'إنت في الثنيّة.', arrived: owner ? 'المعاون وصل.' : 'إنت وصلت.', awaiting: 'بقي كان التأكيد.', completed: 'يعطيك الصحة!', cancelled: 'الطلب تلغى.', expired: 'وفى وقت الطلب.', declined: 'العرض ما تقبلش.', withdrawn: r.helperWithdrew ? 'المعاون انسحب.' : 'انسحبت من الطلب.' };
  const hasMessages = Boolean(rec.messages?.length);
  const chat = confirmed || (closed && hasMessages);
  let readChanged = false;
  for (const m of rec.messages || []) if (m.from === 'them' && !m.read) { m.read = true; readChanged = true; }
  if (readChanged) save();
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view active-view flow-active" data-flow-record="${esc(id)}">
    ${pageHeading(esc(r.title), owner ? 'طلبك' : r.official ? 'مشاركتك مع الجمعية' : `معاونتك لـ <bdi>${esc(r.nickname)}</bdi>`, 'activity')}
    <div class="content-grid">
      <div class="main-column">
        <div class="panel status-panel ${closed ? 'completion-card' : ''}">
          <span class="status-label ${s}">${flowStatusLabel(r)}</span>
          <div class="status-heading">${icon(s === 'completed' ? 'check-circle' : closed ? 'info' : s === 'pending' ? 'hand-helping' : 'heart')}<h2>${titles[s] || statusLabel(s)}</h2></div>
          <p>${flowStatusDescription(r)}</p>
          ${s === 'pending' && owner ? flowPersonCard(person, 'عرض المعاونة') : ''}
          ${flowTimeline(r)}
          ${activeActions(r)}
          ${rec.rating ? `<div class="saved-rating" aria-label="${rec.rating} من 5 نجوم">${'★'.repeat(rec.rating)}${'☆'.repeat(5 - rec.rating)}<span>التقييم تحفّظ. يعطيك الصحة.</span></div>` : ''}
        </div>
        ${confirmed ? `<div class="panel flow-person-panel">${flowPersonCard(person, owner ? 'اللي يعاونك' : r.official ? 'التواصل مع الجمعية' : 'صاحب الطلب')}<span class="flow-confirmed-tag">${icon('check-circle')}المعاونة تأكّدت</span></div>` : ''}
        ${chat ? `<section class="panel chat-panel flow-chat" aria-labelledby="chat-heading"><div class="panel-heading"><h2 id="chat-heading">المحادثة</h2><span class="text-muted">${icon('lock')}خاصة</span></div><div id="message-list" class="message-list" role="log" aria-label="رسايل الطلب" aria-live="polite" aria-relevant="additions text">${messagesHtml(rec, id)}</div>${!closed ? `<div class="quick-replies">${(owner ? ['يعطيك الصحة على معاونتك.', 'تنجم توضّحلي أكثر؟'] : ['أنا في الثنيّة.', 'وصلت.', 'تنجم توضّحلي أكثر؟']).map(text => `<button type="button" data-flow-action="quick-message" data-flow-id="${esc(id)}" data-flow-text="${esc(text)}">${esc(text.replace(/\.$/, ''))}</button>`).join('')}</div>${demo.offline ? `<div class="flow-chat-warning" role="status">${icon('info')}الاتّصال مقطوع. مساجك يبقى محفوظ لين تعاود تبعثو.</div>` : ''}<form id="message-form" class="message-form" data-id="${esc(id)}"><label class="sr-only" for="message-input">اكتب مساج</label><input dir="auto" id="message-input" data-flow-chat="${esc(id)}" name="message" maxlength="600" placeholder="اكتب مساج…" autocomplete="off" value="${esc(rec.draftMessage || '')}" required><button class="btn primary icon-button" type="submit" aria-label="ابعث المساج">${icon('send')}</button></form>` : '<p class="field-hint flow-chat-closed">المحادثة تسكّرت. الرسايل القديمة تبقى تنجم تشوفها.</p>'}</section>` : ''}
        ${flowDemoControls(r)}
      </div>
      <aside class="side-column">
        <div class="panel flow-meeting-panel"><h2 class="panel-heading">${confirmed ? 'بلاصة التلاقي' : 'تفاصيل الطلب'}</h2>${flowApproxMap(r, confirmed)}<div class="flow-meeting-copy"><span>${icon('map-pin')}${esc(areaLabel(r.area))}</span><p dir="auto">${confirmed ? esc(r.meeting) : closed ? 'بلاصة التلاقي الخاصة تتخبّى كي يتسكّر الطلب.' : 'بلاصة التلاقي تظهر بعد قبول المعاونة.'}</p></div>${confirmed ? flowButton('meeting', id, 'شوف بلاصة التلاقي', 'secondary full', 'map') : `<p class="flow-private-label">${icon('lock')}${closed ? 'بلاصة التلاقي الخاصة مخفيّة' : 'البلاصة بالضبط مازالت خاصة'}</p>`}<div class="flow-fact-row"><span>${icon('clock')}وقتاش</span><strong>${URGENCY[r.urgency]}</strong></div><details class="flow-request-description"><summary>تفاصيل الطلب</summary><p dir="auto">${esc(r.description)}</p></details></div>
        ${!closed ? flowButton('cancel', id, owner ? 'نلغي الطلب' : s === 'pending' ? 'نسحب عرضي' : 'ننسحب من المعاونة', 'ghost danger full') : ''}
      </aside>
    </div>
  </section>`;
  const list = document.getElementById('message-list');
  if (list) list.scrollTop = list.scrollHeight;
}

function messagesHtml(rec, requestId = '') {
  return rec.messages?.length ? rec.messages.map(m => `<div class="message ${m.from === 'me' ? 'mine' : ''} ${m.delivery === 'failed' ? 'delivery-failed' : ''}" data-message-id="${esc(m.id || '')}"><div class="message-bubble" dir="auto">${esc(typeof messageLabel === 'function' ? messageLabel(m) : m.text)}</div><span class="message-time">${m.from === 'me' ? 'إنت · ' : ''}${esc(timeLabel(m.time || 'توا'))}${m.from === 'me' ? ` · <span class="delivery-label">${m.delivery === 'sending' ? 'يتبعث…' : m.delivery === 'failed' ? 'ما تبعثش' : 'تبعث'}</span>` : ''}</span>${m.from === 'me' && m.delivery === 'failed' ? `<button type="button" class="message-retry" data-flow-action="retry-message" data-flow-id="${esc(requestId)}" data-flow-message="${esc(m.id)}">${icon('rotate-ccw')}نعاود نبعث</button>` : ''}</div>`).join('') : '<div class="chat-empty">سلّم عليه وتفاهمو على التفاصيل.</div>';
}

function refreshFlowMessages(id) {
  const r = findRequest(id);
  if (!r || !document.querySelector(`[data-flow-record="${CSS.escape(id)}"]`)) return;
  const list = document.getElementById('message-list');
  if (list) { list.innerHTML = messagesHtml(record(r), id); list.scrollTop = list.scrollHeight; }
}

function deliverFlowMessage(id, message) {
  if (flowMessageTimers.has(message.id)) return;
  const fail = Boolean(demo.offline || demo.failNextMessage);
  demo.failNextMessage = false;
  message.delivery = 'sending';
  save();
  refreshFlowMessages(id);
  flowMessageTimers.set(message.id, setTimeout(() => {
    flowMessageTimers.delete(message.id);
    const r = findRequest(id);
    const stored = r && flowMessages(r).find(m => m.id === message.id);
    if (!stored) return;
    stored.delivery = fail || demo.offline ? 'failed' : 'sent';
    save();
    refreshFlowMessages(id);
    if (stored.delivery === 'failed') toast('المساج ما تبعثش. كلامك محفوظ وتنجم تعاود.');
  }, 500));
}

function sendMessage(id, text) {
  const r = findRequest(id);
  const value = String(text || '').trim().slice(0, 600);
  if (!r || !isMine(r) || !flowConfirmed(r) || !value) return;
  const rec = record(r);
  rec.messages ||= [];
  const message = { id: crypto.randomUUID(), from: 'me', text: value, time: 'توا', delivery: 'sending', read: true };
  rec.messages.push(message);
  rec.draftMessage = '';
  const input = document.getElementById('message-input');
  if (input && input.dataset.flowChat === id) input.value = '';
  deliverFlowMessage(id, message);
}

function receiveFlowMessage(r, text) {
  if (!flowConfirmed(r)) return;
  const rec = record(r);
  rec.messages ||= [];
  const visible = Boolean(document.querySelector(`[data-flow-record="${CSS.escape(r.id)}"]`));
  rec.messages.push({ id: crypto.randomUUID(), from: 'them', text, time: 'توا', delivery: 'sent', read: visible });
  save();
  refreshFlowMessages(r.id);
  toast('وصل مساج جديد.');
}

function openRating(id) {
  const r = findRequest(id);
  if (!r || !isMine(r) || statusOf(r) !== 'completed') return;
  rating = 0;
  openModal('المعاونة تأكّدت', `<div class="rating-intro">${icon('heart')}<h3>كيفاش كانت التجربة؟</h3><p>التقييم اختياري. تنجم تعدّي وتكمّل.</p></div><div class="rating-stars" role="group" aria-label="قيّم تجربتك">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-flow-action="rating" data-flow-id="${esc(id)}" data-flow-rating="${n}" aria-label="${n} من 5 نجوم" aria-pressed="false">${icon('star')}</button>`).join('')}</div><div class="form-field"><label for="rating-comment">كلمتين منك <span class="text-muted">(كان تحب)</span></label><textarea dir="auto" id="rating-comment" rows="3" maxlength="300" placeholder="شنوة عجبك في المعاونة؟"></textarea></div><p id="rating-error" class="field-error" role="alert"></p>`, flowButton('skip-rating', id, 'نعدّي', 'secondary') + flowButton('save-rating', id, 'نحفظ التقييم', 'primary'));
}

function completeFlowRequest(r) {
  const rec = record(r);
  if (rec.status === 'completed' || !['arrived', 'awaiting'].includes(rec.status)) return;
  rec.status = 'completed';
  rec.completedAt = Date.now();
  if (r.owner !== 'me' && !rec.confirmedCounted) { state.profile.confirmed++; rec.confirmedCounted = true; }
  save();
  renderActive(r.id);
  openRating(r.id);
}

function cancelRequest(id) {
  const r = findRequest(id);
  if (!r || !isMine(r) || flowClosed(r)) return;
  const owner = r.owner === 'me', pending = statusOf(r) === 'pending';
  openModal(owner ? 'تحب تلغي الطلب؟' : pending ? 'تحب تسحب عرضك؟' : 'تحب تنسحب من المعاونة؟', `<p>${owner ? 'الطلب يتسكّر ويتنحّى من الخريطة. المحادثة تبقى في النشاط اللي فات.' : pending ? 'عرضك يتنحّى. تنجم تلقى طلب آخر يناسبك.' : 'صاحب الطلب يتعلّم بانسحابك وينجم يلقى شكون آخر يعاونو.'}</p>`, '<button class="btn secondary" data-action="close-modal">نرجع</button>' + flowButton('confirm-cancel', id, owner ? 'نلغي الطلب' : pending ? 'نسحب العرض' : 'ننسحب', 'danger'));
}

function archiveFlowParticipation(r, status) {
  const archived = structuredClone(r);
  archived.id = `history-${crypto.randomUUID()}`;
  record(archived).status = status;
  record(archived).closedAt = Date.now();
  state.history.unshift(archived);
  if (r.official) {
    if (flowConfirmed(r)) r.volunteers = Math.max(0, (r.volunteers || 0) - 1);
    delete r.participation;
  } else {
    r.status = 'open';
    delete r.helper;
    delete r.offer;
    delete r.helperProfile;
    r.messages = [];
    r.draftMessage = '';
  }
  save();
  return archived.id;
}

function confirmFlowOffer(r) {
  if (statusOf(r) !== 'pending') return;
  const rec = record(r);
  if (r.official && (r.volunteers || 0) >= r.capacity) { toast('بلايص المتطوّعين تعمّرت.'); return; }
  rec.status = 'accepted';
  if (rec.offer) rec.offer.status = 'accepted';
  if (r.owner === 'me') {
    r.helperProfile = { nickname: r.offer.nickname, helps: r.offer.helps, note: r.offer.note };
    r.helper = r.offer.nickname;
  }
  if (r.official) r.volunteers = (r.volunteers || 0) + 1;
  rec.messages ||= [];
  rec.messages.push({ id: crypto.randomUUID(), from: 'them', text: r.owner === 'me' ? 'يعطيك الصحة. نتفاهمو هنا على التلاقي.' : 'قبلت عرضك، يعطيك الصحة على المعاونة.', time: 'توا', delivery: 'sent', read: true });
  save();
  renderActive(r.id);
  toast('المعاونة تأكّدت.');
}

function flowMoveProgress(r, next) {
  const rec = record(r);
  if (({ accepted: 'progress', progress: 'arrived', arrived: 'awaiting' })[rec.status] !== next) return;
  rec.status = next;
  rec.messages ||= [];
  rec.messages.push({ id: crypto.randomUUID(), from: r.owner === 'me' ? 'them' : 'me', text: next === 'progress' ? 'أنا في الثنيّة.' : next === 'arrived' ? 'وصلت لبلاصة التلاقي.' : 'المعاونة وفات. أكّدلي كي توصلك.', time: 'توا', delivery: 'sent', read: true });
  save();
  renderActive(r.id);
}

function createFlowScenario(kind) {
  const id = `ui-scenario-${kind}`;
  const r = structuredClone(SEED.find(item => item.id === 'groceries') || SEED[0]);
  r.id = id;
  r.createdAt = Date.now();
  r.age = 'توا';
  r.messages = [];
  r.scenario = kind;
  r.owner = 'me';
  r.nickname = state.profile.nickname;
  r.initials = state.profile.nickname.slice(0, 2).toUpperCase();
  r.helps = state.profile.confirmed;
  r.offer = { nickname: 'Meriem', helps: 6, note: 'أنا في الحومة ونجم نقضي القضية بعد شوية.', status: 'pending' };
  if (kind === 'offer') r.status = 'pending';
  else if (kind === 'pending') { r.owner = 'neighbor'; r.nickname = 'OliveBranch'; r.initials = 'OB'; r.helper = 'me'; r.status = 'pending'; r.offer = { nickname: state.profile.nickname, helps: state.profile.confirmed, note: 'نجم نعاونك.', status: 'pending' }; }
  else if (kind === 'accepted' || kind === 'unread') {
    r.status = 'accepted'; r.helper = 'Meriem'; r.helperProfile = { ...r.offer }; r.offer.status = 'accepted';
    r.messages = [{ id: crypto.randomUUID(), from: 'them', text: 'عسلامة! أنا قريب. وقتاش يواتيك نتلاقاو؟', time: 'توا', delivery: 'sent', read: kind !== 'unread' }];
  } else if (kind === 'no-response') { r.status = 'open'; r.noResponse = true; r.age = 'من ساعتين'; delete r.offer; }
  else if (kind === 'expired') { r.status = 'expired'; r.age = 'البارح'; delete r.offer; }
  else if (kind === 'unavailable') { r.owner = 'neighbor'; r.nickname = 'OliveBranch'; r.initials = 'OB'; r.status = 'accepted'; r.helper = 'another-neighbor'; delete r.offer; }
  else return 'nearby';
  state.requests = state.requests.filter(item => item.id !== id);
  state.requests.unshift(r);
  ui.activity = 'active';
  save();
  return kind === 'unread' ? 'activity' : kind === 'unavailable' ? `request/${id}` : `active/${id}`;
}

function handleFlowClick(target) {
  const action = target.dataset.flowAction;
  if (!action) return false;
  const id = target.dataset.flowId;
  const r = id && findRequest(id);
  if (action === 'activity-active' || action === 'activity-past') { ui.activity = action === 'activity-past' ? 'past' : 'active'; renderActivity(); return true; }
  if (!r) return true;
  if (action === 'offer') { closeModal(); acceptRequest(id); return true; }
  if (!isMine(r)) return true;
  const s = statusOf(r), owner = r.owner === 'me', rec = record(r);
  if (action === 'confirm-offer' && owner && s === 'pending') confirmFlowOffer(r);
  else if (action === 'decline-offer' && owner && s === 'pending') {
    openModal('العرض ما يناسبكش؟', '<p>طلبك يبقى محلول باش ينجم يوصلك عرض آخر.</p>', '<button class="btn secondary" data-action="close-modal">نرجع</button>' + flowButton('confirm-decline', id, 'نرفض العرض', 'primary'));
  } else if (action === 'confirm-decline' && owner && s === 'pending') {
    r.status = 'open'; r.lastOffer = 'declined'; delete r.offer; delete r.helper; closeModal(); save(); renderActive(id); toast('العرض ترفض. طلبك مازال محلول.');
  } else if (action === 'demo-offer' && owner && s === 'open') {
    r.status = 'pending'; r.offer = { nickname: 'Meriem', helps: 6, note: 'أنا قريبة منك ونجم نعاونك. وقتاش يواتيك؟', status: 'pending' }; r.noResponse = false; save(); renderActive(id);
  } else if (action === 'demo-no-response' && owner && s === 'open') { r.noResponse = true; save(); renderActive(id); }
  else if (action === 'demo-expire' && owner && s === 'open') { r.status = 'expired'; save(); renderActive(id); }
  else if (action === 'demo-accept' && !owner && s === 'pending') confirmFlowOffer(r);
  else if (action === 'demo-decline' && !owner && s === 'pending') { const historyId = archiveFlowParticipation(r, 'declined'); navigate(`active/${historyId}`); }
  else if (action.startsWith('progress-') && !owner) flowMoveProgress(r, action.slice(9));
  else if (['demo-progress', 'demo-arrived', 'demo-awaiting'].includes(action) && owner) flowMoveProgress(r, action.slice(5));
  else if (action === 'complete' && owner && ['arrived', 'awaiting'].includes(s)) {
    openModal('المعاونة وصلتك؟', '<p>أكّد كان المعاونة اللي تستحقّها وفات. بعد التأكيد، الطلب يتسكّر والتقييم يبقى اختياري.</p>', '<button class="btn secondary" data-action="close-modal">مازالت</button>' + flowButton('confirm-complete', id, 'إي، وصلتني', 'primary', 'check-circle'));
  } else if (action === 'confirm-complete' && owner) { closeModal(); completeFlowRequest(r); }
  else if (action === 'demo-complete' && !owner && s === 'awaiting') completeFlowRequest(r);
  else if (action === 'rate') openRating(id);
  else if (action === 'rating' && s === 'completed') {
    rating = Number(target.dataset.flowRating);
    modalRoot.querySelectorAll('[data-flow-rating]').forEach(el => { el.classList.toggle('selected', Number(el.dataset.flowRating) <= rating); el.setAttribute('aria-pressed', String(Number(el.dataset.flowRating) === rating)); });
    const error = document.getElementById('rating-error'); if (error) error.textContent = '';
  } else if (action === 'save-rating' && s === 'completed') {
    if (!rating) { document.getElementById('rating-error').textContent = 'اختار نجمة ولا اضغط «نعدّي».'; return true; }
    rec.rating = rating; rec.feedback = document.getElementById('rating-comment').value.trim(); save(); closeModal(); renderActive(id); toast('التقييم تحفّظ.');
  } else if (action === 'skip-rating') { closeModal(); toast('المعاونة تأكّدت. تنجم تقيّمها بعد.'); }
  else if (action === 'cancel') cancelRequest(id);
  else if (action === 'confirm-cancel' && !flowClosed(r)) {
    closeModal();
    if (owner) { r.status = 'cancelled'; save(); renderActive(id); }
    else { const historyId = archiveFlowParticipation(r, 'withdrawn'); navigate(`active/${historyId}`); }
    toast(owner ? 'طلبك تلغى.' : 'انسحابك تحفّظ.');
  } else if (action === 'demo-withdraw' && owner && flowConfirmed(r)) {
    const archived = structuredClone(r); archived.id = `history-${crypto.randomUUID()}`; archived.status = 'withdrawn'; archived.helperWithdrew = true; archived.closedAt = Date.now(); state.history.unshift(archived);
    r.lastExchangeId = archived.id; r.messages = []; r.draftMessage = ''; r.status = 'open'; r.lastOffer = 'withdrawn'; delete r.helper; delete r.helperProfile; delete r.offer; save(); renderActive(id); toast('المعاون انسحب. طلبك رجع محلول.');
  } else if (action === 'widen' && owner && s === 'open') { r.radius = 5; save(); renderActive(id); toast('البحث توسّع لـ 5 كم.'); }
  else if (action === 'renew' && owner && s === 'expired') {
    r.status = 'open'; r.noResponse = false; r.createdAt = Date.now(); r.age = 'توا'; delete r.offer; delete r.helper; save(); renderActive(id); toast('طلبك تجدّد. تنجم تراجع تفاصيله.');
  } else if (action === 'meeting' && flowConfirmed(r)) showMeetingPoint(id);
  else if (action === 'open-chat' && flowConfirmed(r)) { document.querySelector('.flow-chat')?.scrollIntoView({ block: 'center', behavior: 'auto' }); document.getElementById('message-input')?.focus({ preventScroll: true }); }
  else if (action === 'quick-message') sendMessage(id, target.dataset.flowText);
  else if (action === 'retry-message' && flowConfirmed(r)) { const message = flowMessages(r).find(m => m.id === target.dataset.flowMessage); if (message?.from === 'me' && message.delivery === 'failed') deliverFlowMessage(id, message); }
  else if (action === 'demo-message') receiveFlowMessage(r, owner ? 'أنا قريب من بلاصة التلاقي. يلزمك حاجة أخرى؟' : 'يعطيك الصحة. نستناك في بلاصة التلاقي.');
  return true;
}

function handleFlowSubmit(event) {
  if (event.target.id !== 'message-form') return false;
  event.preventDefault();
  sendMessage(event.target.dataset.id, new FormData(event.target).get('message'));
  return true;
}

function handleFlowInput(event) {
  const id = event.target.dataset.flowChat;
  if (!id) return false;
  const r = findRequest(id);
  if (!r || !flowConfirmed(r)) return true;
  record(r).draftMessage = event.target.value;
  save();
  return true;
}
