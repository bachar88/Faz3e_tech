'use strict';

// Available-help exchanges are local UI demonstrations, separate from request pins.
const offerFlowMessageTimers = new Map();
let offerFlowRating = 0;

function initOfferFlowState() {
  for (const offer of [...state.offers, ...state.offerHistory]) {
    offer.messages ||= [];
    offer.draftMessage ||= '';
    for (const message of offer.messages) {
      message.id ||= crypto.randomUUID();
      message.delivery ||= 'sent';
      if (message.delivery === 'sending') message.delivery = 'failed';
      if (message.read === undefined) message.read = true;
    }
  }
}

function resetOfferFlowState() {
  offerFlowMessageTimers.forEach(timer => clearTimeout(timer));
  offerFlowMessageTimers.clear();
  offerFlowRating = 0;
}

function offerFlowButton(action, offer, label, style = 'primary', symbol = '') {
  const id = typeof offer === 'string' ? offer : offer.id;
  return `<button type="button" class="btn ${style}" data-offer-action="${action}" data-offer-id="${esc(id)}">${symbol ? icon(symbol) : ''}${label}</button>`;
}

function offerFlowStatusLabel(offer) {
  const status = offerStatus(offer);
  if (status === 'pending') return offer.owner === 'me' ? 'طلب جديد' : 'نستنى في التأكيد';
  if (status === 'withdrawn' && offer.interest?.status === 'pending') return 'الطلب تسحب';
  if (status === 'reserved' && offer.completionRequested) return 'نستنى في تأكيد الاستلام';
  return ({ available: 'متوفّرة', reserved: 'محجوزة', completed: 'المعاونة وفات', cancelled: 'العرض تسكّر', expired: 'وفى وقت العرض', declined: 'الطلب ما تقبلش', withdrawn: 'الحجز تلغى' })[status] || status;
}

function offerFlowNextAction(offer) {
  const status = offerStatus(offer), owner = offer.owner === 'me';
  if (status === 'available') return owner ? 'معاونتك ظاهرة للناس. تستنى في شكون يستحقّها' : 'شوف التفاصيل وابعث طلبك';
  if (status === 'pending') return owner ? 'راجع الشخص وأكّد قبل ما تحجز المعاونة' : 'صاحب المعاونة يراجع في طلبك';
  if (status === 'reserved') return offer.completionRequested ? (owner ? 'بقي كان تأكيد الشخص اللي عاونتو' : 'أكّد اللي المعاونة وصلتك') : (owner ? 'تفاهم مع الشخص على التلاقي' : 'المعاونة تحجزتلك. تفاهمو على التلاقي');
  if (status === 'expired') return owner ? 'جدّد المدّة كان المعاونة مازالت متوفّرة' : 'وفى الوقت المحدّد للمعاونة';
  if (status === 'completed') return offer.rating ? 'التجربة والتقييم تحفّظو' : 'المعاونة تأكّدت. التقييم اختياري';
  if (status === 'declined') return owner ? 'الطلب ترفض والمعاونة رجعت متوفّرة' : 'تنجم تلقى معاونة أخرى تناسبك';
  if (status === 'withdrawn') return 'التفاهم هذا تسكّر. تلقى التفاصيل هنا';
  return 'تلقى التفاصيل في النشاط اللي فات';
}

function offerActivityCard(offer) {
  const unread = offerUnread(offer), status = offerStatus(offer);
  return `<a class="activity-card flow-activity-card offer-activity-card ${unread ? 'has-unread' : ''}" href="#offer/active/${esc(offer.id)}"><div class="activity-card-header"><span class="offer-flow-kind">${icon('hand-helping')}معاونة متوفّرة</span><span class="status-label ${status}">${offerFlowStatusLabel(offer)}</span></div><div class="activity-card-body"><h2 dir="auto">${esc(offer.title)}</h2><p>${offer.owner === 'me' ? 'إنت تعرض المعاونة' : `معاونة من <bdi>${esc(offer.nickname)}</bdi>`} · ${offerKindLabel(offer.kind)}</p><div class="flow-next-line">${icon(offerIsClosed(offer) ? 'check-circle' : 'info')}<span>${offerFlowNextAction(offer)}</span></div></div><div class="flow-activity-footer"><span>${icon('map-pin')}${esc(areaLabel(offer.area))}</span>${unread ? `<span class="unread-pill">${unread} ${unread === 1 ? 'مساج جديد' : 'رسايل جديدة'}</span>` : '<span>شوف التفاصيل</span>'}</div></a>`;
}

function offerFlowPhoto(offer) {
  const photo = offerPhotoSource(offer);
  return photo ? `<div class="offer-detail-photo"><img src="${photo}" alt="تصويرة الحاجة المعروضة" loading="lazy" width="640" height="420"></div>` : '';
}

function offerFlowPerson(offer) {
  return offer.owner === 'me' ? offer.interest : { nickname: offer.nickname, official: offer.official };
}

function offerFlowPersonMarkup(person, label) {
  if (!person) return '';
  return `<div class="flow-person-section"><p class="flow-kicker">${label}</p><div class="person-card"><span class="avatar ${person.official ? 'organization-avatar' : ''}" aria-hidden="true">${person.official ? icon('building-2') : esc(person.nickname.slice(0, 2).toUpperCase())}</span><div class="person-info"><strong dir="auto">${esc(person.nickname)}</strong>${person.official ? `<span class="official-source-label">${icon('badge-check')}مصدر رسمي</span>` : '<span>جار من الحومة</span>'}</div></div>${person.note ? `<p class="flow-offer-note" dir="auto">${esc(person.note)}</p>` : ''}</div>`;
}

function offerFlowFacts(offer) {
  return `<div class="flow-fact-row"><span>${icon(offer.kind === 'time' ? 'clock' : 'check-circle')}${offer.kind === 'time' ? 'وقت المعاونة' : 'حالة الحاجة'}</span><strong dir="auto">${esc(offer.kind === 'time' ? offer.availability : offerConditionLabel(offer.condition))}</strong></div><div class="flow-fact-row"><span>${icon('calendar')}العرض يظهر حتى</span><strong>${esc(formatOfferExpiry(offer.expiresAt))}</strong></div>${offer.status === 'reserved' ? '<p class="field-hint offer-reservation-note">مدّة ظهور العرض ما تبدّلش الحجز اللي تأكّد.</p>' : ''}`;
}

function renderOfferDetail(id) {
  expireOffers();
  const offer = findOffer(id);
  if (!offer) {
    app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view offer-detail-view">${pageHeading('المعاونة هاذي ما عادش موجودة', '', 'nearby/offers')}<div class="panel empty-state">${icon('search')}<p>تنجم تلقى حاجات ومعاونات أخرى قريبة منك.</p><a class="btn primary" href="#nearby/offers">شوف المعاونة المتوفّرة</a></div></section>`;
    return;
  }
  const mine = isSignedIn() && offerIsMine(offer), available = offer.status === 'available';
  const canAsk = available && !offer.interest;
  const title = mine ? 'تابع المعاونة من نشاطك' : canAsk ? (offer.kind === 'give' ? 'الحاجة هاذي تنفعك؟' : 'المعاونة هاذي تنفعك؟') : available ? 'فمّا طلب قاعد يتراجع' : 'المعاونة ما عادش متوفّرة';
  const description = mine ? 'تلقى آخر خطوة والمحادثة في نفس البلاصة.' : canAsk ? 'ابعث طلبك. صاحب المعاونة يأكّد وبعد تتفاهمو على التلاقي.' : available ? 'صاحب المعاونة يراجع في طلب. تنجم تشوف معاونات أخرى في الأثناء.' : 'شوف معاونات أخرى قريبة منك.';
  const action = mine ? `<a class="btn primary full" href="#offer/active/${esc(id)}">${icon('activity')}شوف نشاطي</a>` : canAsk ? offerFlowButton('interest', offer, offer.kind === 'give' ? 'نستحقّها' : 'نستحق المعاونة', 'primary full', 'hand-helping') : '<a class="btn primary full" href="#nearby/offers">شوف معاونات أخرى</a>';
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view detail-view flow-detail offer-detail-view">${pageHeading('', '', 'nearby/offers')}<div class="detail-layout"><div class="detail-main"><article class="panel detail-hero"><div class="offer-flow-tags">${categoryBadge(offer)}<span class="offer-flow-kind">${offerKindLabel(offer.kind)}</span>${offer.official ? `<span class="official-source-label">${icon('badge-check')}مصدر رسمي</span>` : ''}</div><h1 dir="auto">${esc(offer.title)}</h1><div class="flow-at-a-glance"><span>${icon('map-pin')}${esc(areaLabel(offer.area))}</span><span>${icon('footprints')}${distance(offerDistance(offer))}</span><span>${icon('hand-helping')}بلاش</span></div>${offerFlowPhoto(offer)}<div class="flow-description"><h2>${offer.kind === 'give' ? 'شنوة متوفّر؟' : 'كيفاش تنجم تعاونك؟'}</h2><p dir="auto">${esc(offer.description)}</p></div>${offerFlowFacts(offer)}</article><div class="panel flow-person-panel">${offerFlowPersonMarkup({ nickname: offer.nickname, official: offer.official }, 'صاحب المعاونة')}<p class="field-hint">بلاصة التلاقي الخاصة تتشارك كان بعد ما يتأكّد الحجز.</p></div></div><aside class="detail-aside"><div class="panel offer-public-location"><h2 class="section-title">المعاونة في الحومة</h2><div class="offer-area-symbol">${icon('map-pin')}<strong>${esc(areaLabel(offer.area))}</strong></div><p class="field-hint">البلاصة بالتقريب. التفاصيل الخاصة تتشارك بعد التأكيد.</p></div><div class="panel detail-actions"><h2>${title}</h2><p>${description}</p><div class="sticky-action">${action}</div></div></aside></div></section>`;
}

function offerFlowTimeline(offer) {
  if (['cancelled', 'expired', 'declined', 'withdrawn'].includes(offer.status)) return '';
  const status = offerStatus(offer), position = status === 'available' ? 0 : status === 'pending' ? 1 : status === 'reserved' ? 2 : 3;
  return `<ol class="flow-timeline" aria-label="مراحل المعاونة المتوفّرة">${['المعاونة', 'الطلب', 'الحجز', 'وفات'].map((label, index) => `<li class="${index < position ? 'done' : index === position ? 'current' : ''}" ${index === position ? 'aria-current="step"' : ''}><span class="timeline-dot">${index < position ? icon('check') : `<span class="sr-only">${index + 1}</span>`}</span><span>${label}</span></li>`).join('')}</ol>`;
}

function offerFlowStatusCopy(offer) {
  const status = offerStatus(offer), owner = offer.owner === 'me';
  if (status === 'available') return ['معاونتك متوفّرة.', offer.lastExchangeId ? 'التفاهم السابق تسكّر. معاونتك رجعت ظاهرة للناس، والمحادثة السابقة محفوظة في نشاطك.' : 'معاونتك ظاهرة في الحومة. كي يوصلك طلب، إنت تختار شكون تعاون.'];
  if (status === 'pending') return owner ? ['فمّا شكون يستحق معاونتك.', 'راجع الشخص وطلبه. الحجز وبلاصة التلاقي يتأكّدو كان بموافقتك.'] : ['طلبك وصل.', 'المعاونة مازالت تستنّى موافقة صاحبها. بلاصة التلاقي والمحادثة يتحلّو كي يأكّدلك.'];
  if (status === 'reserved') {
    if (offer.completionRequested) return owner ? ['بقي كان تأكيد الاستلام.', 'أعلمت الشخص اللي المعاونة وفات. تستنّى في تأكيده باش يتسكّر العرض.'] : ['المعاونة وصلتك؟', 'صاحب المعاونة قال اللي كمّل. أكّد كان الحاجة تسلّمتها ولا المعاونة وصلتك.'];
    return owner ? ['المعاونة تحجزت.', 'اخترت الشخص اللي باش تعاون. العرض ما عادش يظهر للناس، وتنجمو تتفاهمو في المحادثة.'] : ['المعاونة تحجزتلك.', 'صاحب المعاونة وافق. توا تنجم تشوف بلاصة التلاقي وتتفاهم معاه في المحادثة.'];
  }
  if (status === 'completed') return ['المعاونة وفات.', 'الاستلام تأكّد والتجربة تحفّظت في نشاطك. تنجم تقيّمها، كان تحب.'];
  if (status === 'expired') return ['وفى وقت العرض.', owner ? 'المعاونة ما عادش ظاهرة للناس. جدّد المدّة كان مازالت متوفّرة.' : 'الوقت المحدّد وفى. تنجم تشوف معاونات أخرى قريبة.'];
  if (status === 'cancelled') return ['العرض تسكّر.', 'المعاونة تنحّت من القائمة. الرسايل السابقة تبقى في نشاطك.'];
  if (status === 'declined') return ['الطلب ما تقبلش.', owner ? 'الطلب ترفض. العرض الأصلي يبقى متوفّر لين يوفى وقتو.' : 'صاحب المعاونة ما قبلش الطلب هالمرة. تنجم تشوف معاونة أخرى.'];
  return ['التفاهم تسكّر.', offer.exchangeCancelledBy === 'me' ? 'لغيت التفاهم هذا. الرسايل السابقة محفوظة، وبلاصة التلاقي الخاصة تخبّات.' : 'الطرف الآخر لغى التفاهم. الرسايل السابقة تبقى في نشاطك.'];
}

function offerFlowActions(offer) {
  const status = offerStatus(offer), owner = offer.owner === 'me';
  if (status === 'available' && owner) return `<div class="flow-actions"><a class="btn secondary" href="#offer/edit/${esc(offer.id)}">${icon('pencil')}نبدّل المعاونة</a>${offer.lastExchangeId ? `<a class="btn ghost" href="#offer/active/${esc(offer.lastExchangeId)}">${icon('message-circle')}التفاهم السابق</a>` : ''}</div>`;
  if (status === 'pending' && owner) return `<div class="flow-actions">${offerFlowButton('accept', offer, 'نأكّد الحجز', 'primary', 'check')}${offerFlowButton('decline', offer, 'ما يناسبنيش', 'secondary')}</div>`;
  if (status === 'pending') return `<p class="flow-waiting-line">${icon('clock')}تستنى في موافقة صاحب المعاونة.</p>`;
  if (status === 'reserved') {
    let nextAction = '';
    if (owner && !offer.completionRequested) nextAction = offerFlowButton('handover', offer, offer.kind === 'give' ? 'سلّمت الحاجة' : 'كمّلت المعاونة', 'primary', 'check-circle');
    if (!owner && (offer.completionRequested || !window.FAZ3A_CONFIG?.live)) nextAction = offerFlowButton('complete', offer, offer.kind === 'give' ? 'تسلّمت الحاجة' : 'المعاونة وصلتني', 'primary', 'check-circle');
    return `<div class="flow-actions">${nextAction}${offerFlowButton('open-chat', offer, 'نحلّ المحادثة', nextAction ? 'secondary' : 'primary', 'message-circle')}${offerFlowButton('meeting', offer, 'بلاصة التلاقي', 'ghost', 'map-pin')}</div>`;
  }
  if (status === 'expired' && owner && !offer.archived) return `<div class="flow-actions">${offerFlowButton('renew', offer, 'نجدّد المدّة', 'primary', 'rotate-ccw')}<a class="btn secondary" href="#nearby/offers">شوف معاونات أخرى</a></div>`;
  if (status === 'completed') return `<div class="flow-actions">${offer.rating ? '' : offerFlowButton('rate', offer, 'نقيّم التجربة', 'secondary', 'star')}<a class="btn ${offer.rating ? 'primary' : 'ghost'}" href="#nearby/offers">نرجع للمعاونات</a></div>`;
  return '<div class="flow-actions"><a class="btn primary" href="#nearby/offers">شوف معاونات أخرى</a></div>';
}

function offerFlowDemoControls(offer) {
  const status = offerStatus(offer), owner = offer.owner === 'me';
  let actions = '';
  if (owner && status === 'available') actions = offerFlowButton('demo-interest', offer, 'يوصل طلب جديد', 'secondary') + offerFlowButton('demo-expire', offer, 'يوفى وقت العرض', 'ghost');
  if (!owner && status === 'pending') actions = offerFlowButton('demo-accept', offer, 'صاحب المعاونة يقبل', 'secondary') + offerFlowButton('demo-decline', offer, 'صاحب المعاونة يرفض', 'ghost');
  if (status === 'reserved') {
    if (owner) actions += offerFlowButton('demo-complete', offer, 'الشخص يأكّد الاستلام', 'secondary') + offerFlowButton('demo-withdraw', offer, 'الشخص يلغي الحجز', 'ghost');
    else actions += (!offer.completionRequested ? offerFlowButton('demo-handover', offer, 'صاحب المعاونة يكمّل', 'secondary') : '') + offerFlowButton('demo-withdraw', offer, 'صاحب المعاونة يلغي الحجز', 'ghost');
    actions += offerFlowButton('demo-message', offer, 'يوصل مساج جديد', 'ghost', 'message-circle');
  }
  return actions ? `<details class="flow-demo-controls offer-demo-controls"><summary>${icon('sliders-horizontal')}عرض السيناريو</summary><p>أزرار للعرض مع الفريق. توري ردّ الطرف الآخر، وما يتبعث شي لناس آخرين.</p><div class="flow-demo-actions">${actions}</div></details>` : '';
}

function offerFlowMessagesMarkup(offer) {
  return offer.messages?.length ? offer.messages.map(message => `<div class="message ${message.from === 'me' ? 'mine' : ''} ${message.delivery === 'failed' ? 'delivery-failed' : ''}" data-offer-message="${esc(message.id)}"><div class="message-bubble" dir="auto">${esc(message.text)}</div><span class="message-time">${message.from === 'me' ? 'إنت · ' : ''}${esc(message.time || 'توا')}${message.from === 'me' ? ` · <span class="delivery-label">${message.delivery === 'sending' ? 'يتبعث…' : message.delivery === 'failed' ? 'ما تبعثش' : 'تبعث'}</span>` : ''}</span>${message.from === 'me' && message.delivery === 'failed' && offerIsConfirmed(offer) ? `<button type="button" class="message-retry" data-offer-action="retry-message" data-offer-id="${esc(offer.id)}" data-offer-message-id="${esc(message.id)}">${icon('rotate-ccw')}نعاود نبعث</button>` : ''}</div>`).join('') : '<p class="chat-empty">سلّم عليه وتفاهمو على وقت التلاقي.</p>';
}

function offerFlowChatMarkup(offer) {
  const confirmed = offerIsConfirmed(offer);
  if (!confirmed && !(offerIsClosed(offer) && offer.messages?.length)) return '';
  return `<section class="panel chat-panel flow-chat offer-exchange-chat" aria-labelledby="offer-chat-heading"><div class="panel-heading"><h2 id="offer-chat-heading">المحادثة</h2><span class="text-muted">${icon('lock')}خاصة</span></div><div id="offer-message-list" class="message-list" role="log" aria-label="رسايل المعاونة" aria-live="polite" aria-relevant="additions text">${offerFlowMessagesMarkup(offer)}</div>${confirmed ? `<div class="quick-replies">${['وقتاش يواتيك نتلاقاو؟', 'أنا في الثنيّة.', 'يعطيك الصحة.'].map(text => `<button type="button" data-offer-action="quick-message" data-offer-id="${esc(offer.id)}" data-offer-text="${esc(text)}">${esc(text)}</button>`).join('')}</div>${demo.offline ? `<p class="flow-chat-warning" role="status">${icon('info')}الاتصال مقطوع. كلامك يبقى محفوظ وتنجم تعاود تبعثو.</p>` : ''}<form id="offer-message-form" class="message-form" data-offer-id="${esc(offer.id)}"><label class="sr-only" for="offer-message-input">اكتب مساج</label><input id="offer-message-input" dir="auto" name="message" data-offer-chat="${esc(offer.id)}" maxlength="600" value="${esc(offer.draftMessage || '')}" placeholder="اكتب مساج…" autocomplete="off" required><button type="submit" class="btn primary icon-button" aria-label="ابعث المساج">${icon('send')}</button></form>` : '<p class="field-hint flow-chat-closed">المحادثة تسكّرت. الرسايل السابقة تبقى تنجم تشوفها.</p>'}</section>`;
}

function renderOfferActive(id) {
  expireOffers();
  const offer = findOffer(id);
  if (!offer || !offerIsMine(offer)) { navigate(offer ? `offer/${id}` : 'activity'); return; }
  const status = offerStatus(offer), owner = offer.owner === 'me', confirmed = offerIsConfirmed(offer), closed = offerIsClosed(offer);
  const [title, description] = offerFlowStatusCopy(offer);
  let changed = false;
  for (const message of offer.messages || []) if (message.from === 'them' && !message.read) { message.read = true; changed = true; }
  if (changed) save();
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view flow-active offer-active-view" data-offer-record="${esc(id)}">${pageHeading(esc(offer.title), owner ? 'المعاونة اللي تعرضها' : `معاونة من <bdi>${esc(offer.nickname)}</bdi>`, 'activity')}<div class="offer-exchange-layout"><section class="panel status-panel offer-exchange-status ${closed ? 'completion-card' : ''}"><span class="status-label ${status}">${offerFlowStatusLabel(offer)}</span><div class="status-heading">${icon(status === 'completed' ? 'check-circle' : closed ? 'info' : 'hand-helping')}<h2>${title}</h2></div><p>${description}</p>${status === 'pending' && owner ? offerFlowPersonMarkup(offer.interest, 'الشخص اللي يستحق المعاونة') : ''}${offerFlowTimeline(offer)}${offerFlowActions(offer)}${offer.rating ? `<div class="saved-rating" aria-label="${offer.rating} من 5 نجوم">${'★'.repeat(offer.rating)}${'☆'.repeat(5 - offer.rating)}<span>التقييم تحفّظ. يعطيك الصحة.</span></div>` : ''}</section>${confirmed ? `<section class="panel flow-person-panel offer-exchange-person">${offerFlowPersonMarkup(offerFlowPerson(offer), owner ? 'الشخص اللي باش تعاون' : 'صاحب المعاونة')}<span class="flow-confirmed-tag">${icon('check-circle')}الحجز تأكّد</span></section>` : ''}<section class="panel flow-meeting-panel offer-exchange-meeting"><h2 class="panel-heading">${confirmed ? 'بلاصة التلاقي' : 'تفاصيل المعاونة'}</h2><div class="flow-meeting-copy"><span>${icon('map-pin')}${esc(areaLabel(offer.area))}</span><p dir="auto">${confirmed ? esc(offer.meeting) : closed ? 'بلاصة التلاقي الخاصة مخفيّة بعد ما يتسكّر التفاهم.' : 'بلاصة التلاقي الخاصة تظهر كان بعد تأكيد الحجز.'}</p></div>${confirmed ? offerFlowButton('meeting', offer, 'شوف بلاصة التلاقي', 'secondary full', 'map') : `<p class="flow-private-label">${icon('lock')}الحومة ظاهرة بالتقريب</p>`}${offerFlowFacts(offer)}<details class="flow-request-description"><summary>تفاصيل المعاونة</summary><p dir="auto">${esc(offer.description)}</p>${offerFlowPhoto(offer)}</details></section>${offerFlowChatMarkup(offer)}${!closed ? `<div class="offer-exchange-manage">${status === 'reserved' ? offerFlowButton('cancel-arrangement', offer, 'نلغي الحجز', 'ghost danger full') : owner ? offerFlowButton('close-offer', offer, 'نسكّر العرض', 'ghost danger full') : offerFlowButton('withdraw-interest', offer, 'نسحب طلبي', 'ghost danger full')}<p class="field-hint">${status === 'reserved' ? 'الحجز يتلغى، والمعاونة ترجع متوفّرة كان وقتها مازال.' : owner ? 'العرض يتنحّى من المعاونة المتوفّرة.' : 'صاحب المعاونة ما عادش يستنّى في طلبك.'}</p></div>` : ''}${offerFlowDemoControls(offer)}</div></section>`;
  const list = document.getElementById('offer-message-list');
  if (list) list.scrollTop = list.scrollHeight;
}

function offerFlowInterest(offer) {
  if (!requireAuth('request-offer', `offer/${offer.id}`)) return;
  expireOffers();
  if (offer.owner === 'me' || offer.status !== 'available' || offer.interest) { renderOfferDetail(offer.id); return; }
  openModal('نطلب المعاونة', `<p>قول لصاحب المعاونة اللي تستحقّها. الحجز يتأكّد كان بعد موافقته.</p><form id="offer-interest-form" data-offer-id="${esc(offer.id)}"><div class="form-field"><label for="offer-interest-note">كلمة لصاحب المعاونة <span class="text-muted">(اختياري)</span></label><textarea id="offer-interest-note" name="note" dir="auto" maxlength="180" rows="3" placeholder="مثال: نجم نجي اليوم بعد القايلة."></textarea></div><p id="offer-interest-error" class="field-error" role="alert"></p></form>`, '<button class="btn secondary" data-action="close-modal">نرجع</button><button type="submit" class="btn primary" form="offer-interest-form">نبعث طلبي</button>');
}

function submitOfferInterest(offer, note) {
  expireOffers();
  if (!offer || offer.owner === 'me' || offer.status !== 'available' || offer.interest) { closeModal(); if (offer) renderOfferDetail(offer.id); return; }
  if (demo.offline) { const error = document.getElementById('offer-interest-error'); if (error) error.textContent = 'الاتصال مقطوع. خلّي كلامك هنا وعاود كي يرجع.'; return; }
  offer.interest = { id: crypto.randomUUID(), actor: 'me', nickname: state.profile.nickname, note: String(note || '').trim().slice(0, 180), status: 'pending' };
  offer.updatedAt = Date.now();
  save(); closeModal(); navigate(`offer/active/${offer.id}`); toast('طلبك وصل. تستنّى في التأكيد.');
}

function confirmOfferReservation(offer) {
  expireOffers();
  if (offer.status !== 'available' || offer.interest?.status !== 'pending') return;
  offer.status = 'reserved'; offer.interest.status = 'accepted'; offer.updatedAt = Date.now();
  offer.messages = [{ id: crypto.randomUUID(), from: 'them', text: offer.owner === 'me' ? 'يعطيك الصحة! وقتاش يواتيك نتلاقاو؟' : 'عسلامة! المعاونة تحجزتلك. نتفاهمو هنا على التلاقي.', time: 'توا', delivery: 'sent', read: true }];
  offer.draftMessage = ''; delete offer.completionRequested;
  save(); closeModal(); renderOfferActive(offer.id); toast('الحجز تأكّد. توا تنجمو تتفاهمو.');
}

function archiveOfferExchange(offer, status, cancelledBy = 'me') {
  const archived = structuredClone(offer);
  archived.id = `offer-history-${crypto.randomUUID()}`;
  archived.sourceOfferId = offer.id; archived.archived = true; archived.status = status;
  archived.closedAt = Date.now(); archived.updatedAt = archived.closedAt; archived.exchangeCancelledBy = cancelledBy;
  for (const message of archived.messages || []) if (message.delivery === 'sending') message.delivery = 'failed';
  state.offerHistory.unshift(archived);
  for (const message of offer.messages || []) { clearTimeout(offerFlowMessageTimers.get(message.id)); offerFlowMessageTimers.delete(message.id); }
  offer.status = offer.expiresAt > Date.now() ? 'available' : 'expired';
  offer.lastExchangeId = archived.id; offer.lastExchangeReason = status; offer.updatedAt = Date.now();
  offer.messages = []; offer.draftMessage = '';
  delete offer.interest; delete offer.completionRequested; delete offer.rating; delete offer.feedback;
  save();
  return archived.id;
}

function completeOfferExchange(offer) {
  if (!offerIsConfirmed(offer)) return;
  offer.status = 'completed'; offer.completedAt = Date.now(); offer.updatedAt = offer.completedAt;
  if (offer.owner === 'me' && !offer.confirmedCounted) { state.profile.confirmed++; offer.confirmedCounted = true; }
  save(); closeModal(); renderOfferActive(offer.id); showOfferRating(offer);
}

function showOfferRating(offer) {
  if (!offerIsMine(offer) || offer.status !== 'completed' || offer.rating) return;
  offerFlowRating = 0;
  openModal('المعاونة تأكّدت', `<div class="rating-intro">${icon('heart')}<h3>كيفاش كانت التجربة؟</h3><p>التقييم اختياري. المعاونة تحفّظت حتى كان تعدّي.</p></div><div class="rating-stars" role="group" aria-label="قيّم تجربتك">${[1, 2, 3, 4, 5].map(value => `<button type="button" data-offer-action="rating" data-offer-id="${esc(offer.id)}" data-offer-rating="${value}" aria-label="${value} من 5 نجوم" aria-pressed="false">${icon('star')}</button>`).join('')}</div><div class="form-field"><label for="offer-rating-comment">كلمتين منك <span class="text-muted">(كان تحب)</span></label><textarea id="offer-rating-comment" dir="auto" rows="3" maxlength="300" placeholder="شنوة عجبك في التجربة؟"></textarea></div><p id="offer-rating-error" class="field-error" role="alert"></p>`, offerFlowButton('skip-rating', offer, 'نعدّي', 'secondary') + offerFlowButton('save-rating', offer, 'نحفظ التقييم', 'primary'));
}

function showOfferMeeting(offer) {
  if (!offerIsConfirmed(offer)) return;
  openModal('بلاصة التلاقي الخاصة', `<p class="modal-intro">التفاصيل هاذي بين الأطراف اللي تأكّد حجزهم.</p><p class="offer-meeting-address" dir="auto">${esc(offer.meeting)}</p><div id="offer-private-map" class="location-picker-map" role="region" aria-label="بلاصة تلاقي تجريبية في الحومة"></div><p class="field-hint">نقطة للعرض في ${esc(areaLabel(offer.area))}.</p>`, '<button class="btn primary full" data-action="close-modal">فهمت</button>', 'location-sheet');
  requestAnimationFrame(() => {
    const element = document.getElementById('offer-private-map');
    if (!element) return;
    if (!window.L) { element.innerHTML = `<img class="map-fallback" src="assets/tunis-map.webp" alt="خريطة وسط تونس">${staticMapCredit()}`; return; }
    const coordinates = offer.coordinates || AREAS[offer.area] || CENTER;
    privateMap = L.map(element, { zoomControl: false, minZoom: 14, maxZoom: 17, maxBounds: BOUNDS, maxBoundsViscosity: 1, scrollWheelZoom: false }).setView(coordinates, 16);
    L.imageOverlay('assets/tunis-map.webp', BOUNDS, { attribution: MAP_ATTRIBUTION }).addTo(privateMap);
    privateMap.attributionControl.setPrefix(false).setPosition('bottomleft');
    L.marker(coordinates, { icon: L.divIcon({ className: 'you-marker', html: '<span class="you-dot"></span>', iconSize: [24,24], iconAnchor: [12,12] }), title: 'بلاصة التلاقي التجريبية', keyboard: false }).addTo(privateMap);
    privateMap.invalidateSize();
  });
}

function refreshOfferMessages(id) {
  const offer = findOffer(id);
  if (!offer || !document.querySelector(`[data-offer-record="${CSS.escape(id)}"]`)) return;
  const list = document.getElementById('offer-message-list');
  if (list) { list.innerHTML = offerFlowMessagesMarkup(offer); list.scrollTop = list.scrollHeight; }
}

function deliverOfferMessage(offer, message) {
  if (!offerIsConfirmed(offer) || offerFlowMessageTimers.has(message.id)) return;
  const fail = Boolean(demo.offline || demo.failNextMessage);
  demo.failNextMessage = false; message.delivery = 'sending'; offer.updatedAt = Date.now();
  save(); refreshOfferMessages(offer.id);
  offerFlowMessageTimers.set(message.id, setTimeout(() => {
    offerFlowMessageTimers.delete(message.id);
    const current = findOffer(offer.id), stored = current?.messages?.find(item => item.id === message.id);
    if (!stored) return;
    stored.delivery = fail || demo.offline ? 'failed' : 'sent';
    save(); refreshOfferMessages(offer.id);
    if (stored.delivery === 'failed') toast('المساج ما تبعثش. كلامك محفوظ وتنجم تعاود.');
  }, 500));
}

function sendOfferMessage(offer, value) {
  const text = String(value || '').trim().slice(0, 600);
  if (!offer || !offerIsConfirmed(offer) || !text) return;
  const message = { id: crypto.randomUUID(), from: 'me', text, time: 'توا', delivery: 'sending', read: true };
  offer.messages ||= []; offer.messages.push(message); offer.draftMessage = '';
  const input = document.getElementById('offer-message-input');
  if (input && input.dataset.offerChat === offer.id) input.value = '';
  deliverOfferMessage(offer, message);
}

function receiveOfferMessage(offer, text) {
  if (!offerIsConfirmed(offer)) return;
  const visible = Boolean(document.querySelector(`[data-offer-record="${CSS.escape(offer.id)}"]`));
  offer.messages ||= [];
  offer.messages.push({ id: crypto.randomUUID(), from: 'them', text, time: 'توا', delivery: 'sent', read: visible });
  offer.updatedAt = Date.now(); save(); refreshOfferMessages(offer.id); toast('وصل مساج جديد.');
}

function createOfferScenario(kind) {
  if (!['incoming', 'pending', 'reserved', 'expired'].includes(kind)) return 'nearby/offers';
  const offer = structuredClone(makeOfferSeeds().find(item => item.kind === 'give') || makeOfferSeeds()[0]);
  offer.id = `offer-scenario-${kind}`; offer.scenario = kind;
  offer.owner = 'me'; offer.nickname = state.profile.nickname; offer.initials = state.profile.nickname.slice(0,2).toUpperCase();
  offer.status = 'available'; offer.createdAt = Date.now(); offer.updatedAt = Date.now(); offer.expiresAt = Date.now() + 2 * 86400000;
  offer.messages = []; offer.draftMessage = ''; offer.official = false;
  delete offer.interest;
  if (kind === 'incoming') offer.interest = { id: crypto.randomUUID(), actor: 'neighbor', nickname: 'Meriem', note: 'نستحقّها للقراية. نجم نجي اليوم بعد القايلة.', status: 'pending' };
  else if (kind === 'pending' || kind === 'reserved') {
    offer.owner = 'neighbor'; offer.nickname = 'OliveBranch'; offer.initials = 'OB';
    offer.interest = { id: crypto.randomUUID(), actor: 'me', nickname: state.profile.nickname, note: 'نجم نجي اليوم بعد القايلة.', status: kind === 'reserved' ? 'accepted' : 'pending' };
    if (kind === 'reserved') { offer.status = 'reserved'; offer.messages = [{ id: crypto.randomUUID(), from: 'them', text: 'عسلامة! المعاونة تحجزتلك. وقتاش يواتيك نتلاقاو؟', time: 'توا', delivery: 'sent', read: false }]; }
  } else { offer.status = 'expired'; offer.expiresAt = Date.now() - 3600000; }
  state.offers = state.offers.filter(item => item.id !== offer.id); state.offers.unshift(offer);
  ui.activity = kind === 'expired' ? 'past' : 'active';
  save(); return `offer/active/${offer.id}`;
}

function handleOfferFlowClick(target) {
  const action = target.dataset.offerAction;
  if (!action) return false;
  expireOffers();
  const offer = findOffer(target.dataset.offerId);
  if (!offer) return true;
  if (action === 'interest') { offerFlowInterest(offer); return true; }
  if (!offerIsMine(offer)) return true;
  const status = offerStatus(offer), owner = offer.owner === 'me';
  if ((action === 'accept' && owner || action === 'demo-accept' && !owner) && status === 'pending') confirmOfferReservation(offer);
  else if (action === 'decline' && owner && status === 'pending') {
    openModal('الطلب ما يناسبكش؟', '<p>الطلب يتسكّر، ومعاونتك تبقى متوفّرة لين يوفى وقتها.</p>', '<button class="btn secondary" data-action="close-modal">نرجع</button>' + offerFlowButton('confirm-decline', offer, 'نرفض الطلب', 'primary'));
  } else if ((action === 'confirm-decline' && owner || action === 'demo-decline' && !owner) && status === 'pending') {
    closeModal(); const archivedId = archiveOfferExchange(offer, 'declined', owner ? 'me' : 'them');
    if (owner) renderOfferActive(offer.id); else navigate(`offer/active/${archivedId}`);
    toast('الطلب ما تقبلش. المعاونة رجعت متوفّرة.');
  } else if (action === 'demo-interest' && owner && status === 'available' && !offer.interest) {
    offer.interest = { id: crypto.randomUUID(), actor: 'neighbor', nickname: 'Meriem', note: 'نستحق المعاونة هاذي. نجم نجي اليوم بعد القايلة.', status: 'pending' };
    offer.updatedAt = Date.now(); save(); renderOfferActive(offer.id);
  } else if (action === 'demo-expire' && owner && status === 'available') {
    offer.expiresAt = Date.now() - 1000; offer.status = 'expired'; offer.updatedAt = Date.now(); save(); renderOfferActive(offer.id);
  } else if (action === 'handover' && owner && status === 'reserved' && !offer.completionRequested) {
    openModal(offer.kind === 'give' ? 'سلّمت الحاجة؟' : 'المعاونة وفات؟', '<p>الشخص يتعلّم اللي كمّلت. التفاهم يتسكّر كي يأكّد اللي المعاونة وصلتو.</p>', '<button class="btn secondary" data-action="close-modal">مازال</button>' + offerFlowButton('confirm-handover', offer, 'إي، كمّلت', 'primary', 'check-circle'));
  } else if ((action === 'confirm-handover' && owner || action === 'demo-handover' && !owner) && status === 'reserved') {
    offer.completionRequested = true; offer.updatedAt = Date.now(); closeModal(); save(); renderOfferActive(offer.id);
  } else if (action === 'complete' && !owner && status === 'reserved') {
    openModal(offer.kind === 'give' ? 'تسلّمت الحاجة؟' : 'المعاونة وصلتك؟', '<p>أكّد كان المعاونة وصلتك. التفاهم يتسكّر، والتقييم يبقى اختياري.</p>', '<button class="btn secondary" data-action="close-modal">مازالت</button>' + offerFlowButton('confirm-complete', offer, 'إي، وصلتني', 'primary', 'check-circle'));
  } else if ((action === 'confirm-complete' && !owner || action === 'demo-complete' && owner) && status === 'reserved') completeOfferExchange(offer);
  else if (action === 'cancel-arrangement' && status === 'reserved' || action === 'withdraw-interest' && !owner && status === 'pending') {
    openModal(status === 'pending' ? 'تحب تسحب طلبك؟' : 'تحب تلغي الحجز؟', `<p>${status === 'pending' ? 'طلبك يتنحّى. تنجم تلقى معاونة أخرى.' : 'الحجز يتلغى والمعاونة ترجع متوفّرة كان وقتها مازال. المحادثة السابقة تبقى في نشاطك.'}</p>`, '<button class="btn secondary" data-action="close-modal">نرجع</button>' + offerFlowButton('confirm-withdraw', offer, status === 'pending' ? 'نسحب طلبي' : 'نلغي الحجز', 'danger'));
  } else if ((action === 'confirm-withdraw' || action === 'demo-withdraw') && ['pending', 'reserved'].includes(status)) {
    closeModal(); const historyId = archiveOfferExchange(offer, 'withdrawn', action === 'demo-withdraw' ? 'them' : 'me');
    if (owner) renderOfferActive(offer.id); else navigate(`offer/active/${historyId}`);
    toast(status === 'pending' ? 'طلبك تسحب. تنجم تشوف معاونة أخرى.' : offer.status === 'available' ? 'الحجز تلغى والمعاونة رجعت متوفّرة.' : 'التفاهم تسكّر ووقت العرض وفى.');
  } else if (action === 'close-offer' && owner && ['available', 'pending'].includes(status)) {
    openModal('تحب تسكّر العرض؟', '<p>المعاونة تتنحّى من القائمة. كان فمّا طلب، يتسكّر مع العرض.</p>', '<button class="btn secondary" data-action="close-modal">نرجع</button>' + offerFlowButton('confirm-close-offer', offer, 'نسكّر العرض', 'danger'));
  } else if (action === 'confirm-close-offer' && owner && ['available', 'pending'].includes(status)) {
    offer.status = 'cancelled'; offer.closedAt = Date.now(); offer.updatedAt = offer.closedAt; save(); closeModal(); renderOfferActive(offer.id); toast('العرض تسكّر.');
  } else if (action === 'renew' && owner && status === 'expired' && !offer.archived) {
    openModal('نجدّد مدّة المعاونة', '<p>جدّد كان المعاونة مازالت متوفّرة. تنجم تبدّل التفاصيل بعد التجديد.</p><div class="form-field"><label for="offer-renew-days">قدّاش تبقى متوفّرة</label><select id="offer-renew-days"><option value="1">نهار آخر</option><option value="3">3 أيّام</option><option value="7">جمعة</option></select></div>', '<button class="btn secondary" data-action="close-modal">نرجع</button>' + offerFlowButton('confirm-renew', offer, 'نجدّد المعاونة', 'primary', 'rotate-ccw'));
  } else if (action === 'confirm-renew' && owner && status === 'expired' && !offer.archived) {
    const days = Number(document.getElementById('offer-renew-days')?.value);
    if (![1,3,7].includes(days)) return true;
    if (offer.interest) archiveOfferExchange(offer, 'expired');
    offer.status = 'available'; offer.expiresAt = Date.now() + days * 86400000; offer.updatedAt = Date.now();
    save(); closeModal(); renderOfferActive(offer.id); toast('المعاونة تجدّدت ورجعت ظاهرة.');
  } else if (action === 'rate') showOfferRating(offer);
  else if (action === 'rating' && status === 'completed') {
    offerFlowRating = Number(target.dataset.offerRating);
    modalRoot.querySelectorAll('[data-offer-rating]').forEach(el => { el.classList.toggle('selected', Number(el.dataset.offerRating) <= offerFlowRating); el.setAttribute('aria-pressed', String(Number(el.dataset.offerRating) === offerFlowRating)); });
    const error = document.getElementById('offer-rating-error'); if (error) error.textContent = '';
  } else if (action === 'save-rating' && status === 'completed') {
    if (![1,2,3,4,5].includes(offerFlowRating)) { document.getElementById('offer-rating-error').textContent = 'اختار نجمة ولا اضغط «نعدّي».'; return true; }
    offer.rating = offerFlowRating; offer.feedback = document.getElementById('offer-rating-comment').value.trim(); save(); closeModal(); renderOfferActive(offer.id); toast('التقييم تحفّظ.');
  } else if (action === 'skip-rating') { closeModal(); toast('المعاونة تأكّدت. التقييم تنجم تزيدو بعد.'); }
  else if (action === 'meeting' && status === 'reserved') showOfferMeeting(offer);
  else if (action === 'open-chat' && status === 'reserved') {
    document.querySelector('.offer-exchange-chat')?.scrollIntoView({block:'center',behavior:'auto'}); document.getElementById('offer-message-input')?.focus({preventScroll:true});
  } else if (action === 'quick-message') sendOfferMessage(offer, target.dataset.offerText);
  else if (action === 'retry-message' && status === 'reserved') {
    const message = offer.messages?.find(item => item.id === target.dataset.offerMessageId);
    if (message?.from === 'me' && message.delivery === 'failed') deliverOfferMessage(offer, message);
  } else if (action === 'demo-message' && status === 'reserved') receiveOfferMessage(offer, owner ? 'أنا في الثنيّة. نتلاقاو بعد شوية؟' : 'المعاونة حاضرة. وقتاش تنجم تجي؟');
  return true;
}

function handleOfferFlowInput(event) {
  const id = event.target.dataset.offerChat;
  if (!id) return false;
  const offer = findOffer(id);
  if (offer && offerIsConfirmed(offer)) { offer.draftMessage = event.target.value; save(); }
  return true;
}

function handleOfferFlowSubmit(event) {
  if (event.target.id === 'offer-interest-form') {
    event.preventDefault(); submitOfferInterest(findOffer(event.target.dataset.offerId), new FormData(event.target).get('note')); return true;
  }
  if (event.target.id !== 'offer-message-form') return false;
  event.preventDefault(); sendOfferMessage(findOffer(event.target.dataset.offerId), new FormData(event.target).get('message')); return true;
}
