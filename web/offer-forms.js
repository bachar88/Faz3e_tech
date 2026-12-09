'use strict';

// Local creation/editing of available help. Photos are resized before storage.
const OFFER_DRAFT_STORE = 'faz3a-offer-drafts-v1';
const OFFER_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const OFFER_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
let offerDraftSlots = {};
let offerFormDraft = null;
let offerFormStep = 1;
let offerFormContext = { key: null, editId: null };
let offerFormUI = { restored: false, storageFailed: false, submitting: false, photoBusy: false, publishError: '', errors: {} };
let offerDraftInitialized = false;
let offerDraftSaveTimer = null;
let offerSubmitToken = 0;
let offerPhotoToken = 0;

function freshOfferFormDraft() {
  const area = AREAS[ui.area] ? ui.area : 'Tunis Centre';
  const expires = new Date();
  expires.setDate(expires.getDate() + 3);
  expires.setHours(20, 0, 0, 0);
  return { kind: '', category: '', title: '', description: '', area, coordinates: [...AREAS[area]], meeting: '', condition: 'good', availability: '', expiresAt: expires.getTime(), photo: '' };
}

function safeOfferFormPhoto(value) {
  return typeof value === 'string' && value.length <= 240000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';
}

function sanitizeOfferFormDraft(value) {
  const result = freshOfferFormDraft();
  if (!value || typeof value !== 'object') return result;
  if (['give', 'time'].includes(value.kind)) result.kind = value.kind;
  if (CATEGORIES[value.category]) result.category = value.category;
  if (Object.hasOwn(AREAS, value.area) || Object.hasOwn(AREA_LABELS, value.area)) result.area = value.area;
  if (['new', 'good', 'used'].includes(value.condition)) result.condition = value.condition;
  for (const field of ['title', 'description', 'meeting', 'availability']) {
    if (typeof value[field] === 'string') result[field] = value[field].slice(0, field === 'description' ? 700 : field === 'title' ? 75 : 180);
  }
  result.coordinates = Array.isArray(value.coordinates) && value.coordinates.length === 2 && value.coordinates.every(Number.isFinite) ? [...value.coordinates] : [...(AREAS[result.area] || CENTER)];
  if (Number.isFinite(value.expiresAt)) result.expiresAt = value.expiresAt;
  result.photo = safeOfferFormPhoto(value.photo);
  return result;
}

function initOfferDraftState() {
  if (offerDraftInitialized) return;
  offerDraftInitialized = true;
  try {
    const stored = JSON.parse(localStorage.getItem(draftStorageKey(OFFER_DRAFT_STORE)));
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) offerDraftSlots = stored;
  } catch { offerDraftSlots = {}; }
  offerFormDraft = freshOfferFormDraft();
  window.addEventListener('pagehide', persistOfferFormDraft);
}

function offerDraftHasContent(value = offerFormDraft) {
  return Boolean(value && (value.kind || value.category || value.title.trim() || value.description.trim() || value.meeting.trim() || value.availability.trim() || value.photo));
}

function writeOfferDraftSlots() {
  try {
    if (Object.keys(offerDraftSlots).length) localStorage.setItem(draftStorageKey(OFFER_DRAFT_STORE), JSON.stringify(offerDraftSlots));
    else localStorage.removeItem(draftStorageKey(OFFER_DRAFT_STORE));
    offerFormUI.storageFailed = false;
  } catch { offerFormUI.storageFailed = true; }
}

function persistOfferFormDraft() {
  clearTimeout(offerDraftSaveTimer);
  offerDraftSaveTimer = null;
  if (!offerFormContext.key || !offerFormDraft || offerFormUI.submitting) return;
  if (offerDraftHasContent()) offerDraftSlots[offerFormContext.key] = { draft: structuredClone(offerFormDraft), step: offerFormStep, savedAt: Date.now() };
  else delete offerDraftSlots[offerFormContext.key];
  writeOfferDraftSlots();
  updateOfferDraftSaveStatus();
}

function scheduleOfferDraftSave() {
  clearTimeout(offerDraftSaveTimer);
  offerDraftSaveTimer = setTimeout(persistOfferFormDraft, 180);
}

function updateOfferDraftSaveStatus() {
  const el = document.getElementById('offer-draft-save-status');
  if (!el) return;
  el.classList.toggle('draft-save-warning', offerFormUI.storageFailed);
  el.innerHTML = offerFormUI.storageFailed
    ? `${icon('triangle-alert')}<span>المسودة موش محفوظة. خلّي الصفحة محلولة، ولا نحّي التصويرة وعاود جرّب.</span>`
    : `${icon('check')}<span>${offerDraftHasContent() ? 'المسودة محفوظة، تنجم تكمّل بعد.' : 'كلامك يتحفظ وحدو كي تبدا تكتب.'}</span>`;
}

function clearOfferDraftState() {
  offerSubmitToken++;
  offerPhotoToken++;
  clearTimeout(offerDraftSaveTimer);
  offerDraftSaveTimer = null;
  offerDraftSlots = {};
  offerFormContext = { key: null, editId: null };
  offerFormUI = { restored: false, storageFailed: false, submitting: false, photoBusy: false, publishError: '', errors: {} };
  offerFormDraft = freshOfferFormDraft();
  offerFormStep = 1;
  writeOfferDraftSlots();
}

function editableFormOffer(id) {
  const value = findOffer(id);
  return value && value.owner === 'me' && value.status === 'available' && value.interest?.status !== 'pending' && value.expiresAt > Date.now() ? value : null;
}

function offerFormRouteMatches(context = offerFormContext) {
  return location.hash === (context.editId ? `#offer/edit/${context.editId}` : '#offer/new');
}

function prepareOfferForm(editId) {
  initOfferDraftState();
  const id = editId || location.hash.match(/^#offer\/edit\/([^/]+)$/)?.[1] || null;
  const key = id ? `edit:${id}` : 'new';
  const original = id ? editableFormOffer(id) : null;
  if (id && !original) {
    toast('العرض تبدّل، ما عادش تنجم تبدّل تفاصيلو توا.');
    navigate(findOffer(id) ? `offer/active/${id}` : 'activity');
    return false;
  }
  if (offerFormContext.key === key) return true;
  persistOfferFormDraft();
  offerPhotoToken++;
  offerFormContext = { key, editId: id };
  const saved = offerDraftSlots[key];
  offerFormDraft = sanitizeOfferFormDraft(saved?.draft || original);
  offerFormStep = saved ? Math.min(3, Math.max(1, Number(saved.step) || 1)) : 1;
  offerFormUI = { restored: Boolean(saved && offerDraftHasContent()), storageFailed: false, submitting: false, photoBusy: false, publishError: '', errors: {} };
  if (offerFormStep > 1 && Object.keys(offerFormErrors(1)).length) offerFormStep = 1;
  if (offerFormStep > 2 && Object.keys(offerFormErrors(2)).length) offerFormStep = 2;
  return true;
}

function offerFormError(field) {
  return `<span class="field-error form-inline-error" id="offer-${field}-error" role="alert">${esc(offerFormUI.errors[field] || '')}</span>`;
}

function offerFormInvalid(field) { return offerFormUI.errors[field] ? ' aria-invalid="true"' : ''; }

function offerFormDateValue(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const value = new Date(timestamp);
  return new Date(timestamp - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function renderOfferCreate(editId) {
  if (!prepareOfferForm(editId)) return;
  const editing = Boolean(offerFormContext.editId);
  const busy = offerFormUI.submitting || offerFormUI.photoBusy;
  const steps = ['شنوة تعرض', 'وين ووقتاش', 'نراجع'];
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view create-view request-form-view offer-form-view"><div class="form-container">
    ${pageHeading(editing ? 'نبدّل عرض المعاونة' : 'اعرض معاونة لحومتك', editing ? 'بدّل التفاصيل، وراجعهم قبل ما تحفظ.' : 'حاجة ببلاش ولا شوية من وقتك، تنجم تفرّق برشة.', editing ? `offer/active/${offerFormContext.editId}` : 'nearby/offers')}
    ${authGuestNotice('offer')}
    ${offerFormUI.restored ? `<div class="draft-resume-notice offer-draft-resume" role="status">${icon('rotate-ccw')}<div><strong>رجّعنا مسودة العرض</strong><span>كمّل من وين وقفت، كلامك ما ضاعش.</span></div><button type="button" class="icon-button small" data-offer-form-action="dismiss-restored" aria-label="سكّر تذكير المسودة">${icon('x')}</button></div>` : ''}
    <div class="stepper" aria-label="مراحل عرض المعاونة">${steps.map((label, index) => `<div class="step ${offerFormStep === index + 1 ? 'active' : offerFormStep > index + 1 ? 'complete' : ''}" ${offerFormStep === index + 1 ? 'aria-current="step"' : ''}><span class="step-number">${offerFormStep > index + 1 ? icon('check') : index + 1}</span><span>${label}</span></div>`).join('')}</div>
    <form id="offer-form" class="panel request-form offer-form" novalidate aria-busy="${busy}">
      <fieldset class="request-form-fields offer-form-fields" ${busy ? 'disabled' : ''}>${offerFormStepMarkup()}</fieldset>
      <div id="offer-submit-error" class="form-submit-error" role="alert" ${offerFormUI.publishError ? '' : 'hidden'}>${icon('triangle-alert')}<div><strong>ما نجّمش يتحفظ العرض</strong><p>${esc(offerFormUI.publishError)}</p></div></div>
      <div class="form-actions"><button type="button" class="btn secondary" data-offer-form-action="${offerFormStep > 1 ? 'previous-step' : 'leave'}" ${busy ? 'disabled' : ''}>${offerFormStep > 1 ? 'نرجع' : 'نكمّل بعد'}</button><button type="submit" class="btn primary" ${busy ? 'disabled' : ''}>${offerFormUI.photoBusy ? `${icon('loader-circle', 'form-spinner')}نحضّرو التصويرة…` : offerFormUI.submitting ? `${icon('loader-circle', 'form-spinner')}نحفظو العرض…` : offerFormStep === 3 ? (offerFormUI.publishError ? 'نعاود نحاول' : editing ? 'نحفظ التغييرات' : 'ننشر المعاونة') : 'نكمل'}</button></div>
    </form>
    <div class="draft-footer"><p class="draft-save-status" id="offer-draft-save-status" role="status"></p><button type="button" class="text-button" data-offer-form-action="discard-draft" ${offerFormUI.submitting ? 'disabled' : ''}>${icon('trash-2')}${editing ? 'نفسخ التغييرات' : 'نفسخ المسودة'}</button></div>
    <p class="form-footnote">${icon('lock')}بلاصة التلاقي تظهر كان للشخص اللي توافق عليه.</p>
  </div></section>`;
  updateOfferDraftSaveStatus();
}

function offerFormStepMarkup() {
  const value = offerFormDraft;
  if (offerFormStep === 1) return `
    <div class="section-title"><h2 id="offer-step-heading" tabindex="-1">شنوة تنجم توفّر؟</h2><p>اختار حاجة تعطيها ولا معاونة بوقتك.</p></div>
    <fieldset class="form-choice-group" aria-describedby="offer-kind-error"${offerFormInvalid('kind')}><legend class="form-field-label">نوع العرض</legend><div class="offer-kind-options">${[['give', 'shopping-bag', 'حاجة نعطيها', 'حاجة ما عادش تستحقّها، ببلاش.'], ['time', 'hand-helping', 'وقت نعاون بيه', 'معاونة مرّة واحدة في وقت يناسبك.']].map(([kind, symbol, label, hint]) => `<button type="button" class="offer-kind-option ${value.kind === kind ? 'selected' : ''}" data-offer-form-action="kind" data-offer-kind="${kind}" aria-pressed="${value.kind === kind}">${icon(symbol)}<span><strong>${label}</strong><small>${hint}</small></span>${value.kind === kind ? icon('check') : ''}</button>`).join('')}</div>${offerFormError('kind')}</fieldset>
    <fieldset class="form-choice-group offer-category-field" aria-describedby="offer-category-error"${offerFormInvalid('category')}><legend class="form-field-label">في أي مجال؟</legend><div class="category-options">${Object.entries(CATEGORIES).map(([key, category]) => `<button type="button" class="category-option ${value.category === key ? 'selected' : ''}" data-offer-form-action="category" data-offer-category="${key}" aria-pressed="${value.category === key}" style="${categoryStyle(key)}">${icon(category.icon)}<span>${category.label}</span>${value.category === key ? icon('check') : ''}</button>`).join('')}</div>${offerFormError('category')}</fieldset>
    ${value.category === 'medical' ? `<div class="offer-medical-note">${icon('info')}<div><p>هنا للمستلزمات والمعاونة اليومية. الأدوية عندها مسار خاص مع جهة صحّية مخوّلة.</p><button type="button" class="text-button" data-offer-form-action="medicine">عندي أدوية للتبرّع</button></div></div>` : ''}
    <div class="form-field"><label for="offer-title">عنوان قصير وواضح</label><input id="offer-title" dir="auto" data-offer-draft="title" maxlength="75" value="${esc(value.title)}" placeholder="${value.kind === 'time' ? 'مثال: نعاون في تصليح سلسلة بيسكلات' : 'مثال: باور بانك زايد نعطيه'}" aria-describedby="offer-title-hint offer-title-error"${offerFormInvalid('title')} required><span id="offer-title-hint" class="field-hint">خلّي اللي يقرا يفهم شنوة موجود من العنوان.</span>${offerFormError('title')}</div>
    <div class="form-field"><label for="offer-description">شوية تفاصيل</label><textarea id="offer-description" dir="auto" data-offer-draft="description" rows="4" maxlength="700" placeholder="${value.kind === 'time' ? 'شنوة تنجم تعاون فيه؟ وقدّاش من وقت تنجم تخصّص؟' : 'شنوة الحاجة؟ وفي أي حالة؟ زيد التفاصيل اللي تهمّ اللي باش ياخذها.'}" aria-describedby="offer-description-hint offer-description-error"${offerFormInvalid('description')} required>${esc(value.description)}</textarea><div class="form-hint-row"><span id="offer-description-hint" class="field-hint">خلّي نومرو التليفون والبلاصة بالضبط للمحادثة الخاصة.</span><span id="offer-description-count" class="field-hint form-character-count" aria-hidden="true">${value.description.length}/700</span></div>${offerFormError('description')}</div>
    ${value.kind === 'give' ? `<div class="form-field"><label for="offer-condition">حالة الحاجة</label><select id="offer-condition" data-offer-draft="condition" aria-describedby="offer-condition-error"${offerFormInvalid('condition')}>${['new', 'good', 'used'].map(condition => `<option value="${condition}" ${value.condition === condition ? 'selected' : ''}>${esc(offerConditionLabel(condition))}</option>`).join('')}</select>${offerFormError('condition')}</div><div class="form-field offer-photo-field"><label>تصويرة <span class="text-muted">(كان تحب)</span></label>${offerPhotoMarkup()}<span class="field-hint" id="offer-photo-hint">تصويرة واحدة، JPEG ولا PNG ولا WebP، حتى لـ 5 MB.</span>${offerFormError('photo')}</div>` : ''}`;
  if (offerFormStep === 2) return `
    <div class="section-title"><h2 id="offer-step-heading" tabindex="-1">وين ووقتاش؟</h2><p>الحومة تظهر للناس. إنت تأكّد شكون تتلاقى معاه.</p></div>
    <div class="form-field"><label for="offer-area">الحومة</label><select id="offer-area" data-offer-draft="area" aria-describedby="offer-area-error"${offerFormInvalid('area')}>${Object.keys(AREAS).map(area => `<option value="${esc(area)}" ${value.area === area ? 'selected' : ''}>${esc(areaLabel(area))}</option>`).join('')}</select><button type="button" class="btn secondary form-location-button" data-offer-form-action="choose-location">${icon('map-pin')}نحدّد بلاصة التلاقي على الخريطة</button>${offerFormError('area')}</div>
    <div class="form-field"><label for="offer-meeting">بلاصة تلاقي خاصة ${icon('lock')}</label><input id="offer-meeting" dir="auto" data-offer-draft="meeting" maxlength="180" value="${esc(value.meeting)}" placeholder="مثال: قدّام الحانوت في نهج الحرية" aria-describedby="offer-meeting-hint offer-meeting-error"${offerFormInvalid('meeting')} required><span id="offer-meeting-hint" class="field-hint">تظهر كان بعد ما توافق على الشخص اللي يستحق المعاونة.</span>${offerFormError('meeting')}</div>
    ${value.kind === 'time' ? `<div class="form-field"><label for="offer-availability">وقتاش تنجم تعاون؟</label><input id="offer-availability" dir="auto" data-offer-draft="availability" maxlength="160" value="${esc(value.availability)}" placeholder="مثال: غدوة من 4 للـ 6 متاع العشية" aria-describedby="offer-availability-hint offer-availability-error"${offerFormInvalid('availability')} required><span id="offer-availability-hint" class="field-hint">نهار ووقت واضحين، باش اللي يستحق يعرف كان يواتيه.</span>${offerFormError('availability')}</div>` : ''}
    <div class="form-field"><label for="offer-expires">العرض يبقى ظاهر حتى</label><input type="datetime-local" id="offer-expires" data-offer-draft="expiresAt" dir="ltr" value="${offerFormDateValue(value.expiresAt)}" min="${offerFormDateValue(Date.now())}" aria-describedby="offer-expires-hint offer-expiresAt-error"${offerFormInvalid('expiresAt')} required><span id="offer-expires-hint" class="field-hint">بعد الوقت هذا، العرض يتنحّى من القائمة. الحجز اللي تأكّد يبقى.</span>${offerFormError('expiresAt')}</div>
    <div class="privacy-note form-privacy-note">${icon('shield-check')}<p>المعاونة ببلاش ولشخص واحد. تنجم تلغي العرض مادام ما كملش.</p></div>`;
  const category = CATEGORIES[value.category];
  return `
    <div class="section-title"><h2 id="offer-step-heading" tabindex="-1">نراجع قبل ما ${offerFormContext.editId ? 'نحفظ' : 'ننشر'}</h2><p>ثبت في التفاصيل. العرض يظهر في «معاونة متوفّرة».</p></div>
    <div class="form-review-section"><div class="form-review-heading"><h3>هكّا يظهر للناس</h3><button type="button" class="text-button" data-offer-form-action="edit-step" data-offer-step="1">${icon('pencil')}نبدّل</button></div><div class="review-card offer-form-review">
      ${value.kind === 'give' && value.photo ? `<img class="offer-review-photo" src="${esc(value.photo)}" alt="تصويرة الحاجة اللي باش تعرضها" width="400" height="240">` : ''}
      <div class="preview-top"><span class="category-badge" style="${categoryStyle(value.category)}">${icon(category.icon)}${category.label}</span><span class="badge">${esc(offerKindLabel(value.kind))}</span></div>
      <h3 dir="auto">${esc(value.title)}</h3><p dir="auto">${esc(value.description)}</p>
      <div class="offer-review-facts">${value.kind === 'give' ? `<span>${icon('check-circle')}${esc(offerConditionLabel(value.condition))}</span>` : `<span>${icon('clock')}<bdi>${esc(value.availability)}</bdi></span>`}<span>${icon('map-pin')}${esc(areaLabel(value.area))} · بلاصة تقريبية</span><span>${icon('calendar')}${esc(formatOfferExpiry(value.expiresAt))}</span></div>
      <div class="person-card"><span class="avatar">${esc(state.profile.nickname.slice(0, 2).toUpperCase())}</span><div class="person-info"><strong dir="auto">${esc(state.profile.nickname)}</strong><span>الاسم اللي يظهر للناس</span></div></div>
    </div></div>
    <div class="form-review-section"><div class="form-review-heading"><h3>التلاقي والوقت</h3><button type="button" class="text-button" data-offer-form-action="edit-step" data-offer-step="2">${icon('pencil')}نبدّل</button></div><div class="privacy-note">${icon('lock')}<div><p class="review-meeting" dir="auto">${esc(value.meeting)}</p><span class="field-hint">البلاصة هاذي خاصة. تظهر كان بعد موافقتك.</span></div></div></div>`;
}

function offerPhotoMarkup() {
  return `<div class="offer-photo-picker">${offerFormDraft.photo ? `<img class="offer-photo-preview" src="${esc(offerFormDraft.photo)}" width="160" height="120" alt="تصويرة الحاجة"><div class="offer-photo-actions"><button type="button" class="btn secondary" data-offer-form-action="choose-photo">${icon('pencil')}نبدّل التصويرة</button><button type="button" class="text-button" data-offer-form-action="remove-photo">${icon('trash-2')}نحّي التصويرة</button></div>` : `<button type="button" class="btn secondary full" data-offer-form-action="choose-photo">${icon('plus')}نزيد تصويرة</button>`}<input type="file" id="offer-photo" accept="image/jpeg,image/png,image/webp" aria-label="تصويرة الحاجة" aria-describedby="offer-photo-hint offer-photo-error" hidden></div>`;
}

function offerFormErrors(step) {
  const value = offerFormDraft;
  const errors = {};
  if (step === 1) {
    if (!['give', 'time'].includes(value.kind)) errors.kind = 'اختار حاجة تعطيها ولا معاونة بوقتك.';
    if (!CATEGORIES[value.category]) errors.category = 'اختار المجال اللي يناسب العرض.';
    if (value.title.trim().length < 5) errors.title = 'زيد عنوان واضح، فيه 5 حروف على الأقل.';
    if (value.description.trim().length < 10) errors.description = 'زيد شوية تفاصيل، فيها 10 حروف على الأقل.';
    if (value.kind === 'give' && !['new', 'good', 'used'].includes(value.condition)) errors.condition = 'اختار حالة الحاجة.';
  }
  if (step === 2) {
    if (!AREAS[value.area]) errors.area = 'اختار حومة من القائمة.';
    if (value.meeting.trim().length < 4) errors.meeting = 'اكتب بلاصة تلاقي واضحة.';
    if (value.kind === 'time' && value.availability.trim().length < 4) errors.availability = 'وضّح النهار والوقت اللي تنجم تعاون فيه.';
    if (!Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now()) errors.expiresAt = 'اختار وقت مازال ما جاش، باش العرض يبقى متوفّر.';
  }
  return errors;
}

function focusOfferFormError() {
  const field = Object.keys(offerFormUI.errors)[0];
  const selectors = { kind: '[data-offer-kind]', category: '[data-offer-category]', title: '#offer-title', description: '#offer-description', condition: '#offer-condition', photo: '[data-offer-form-action="choose-photo"]', area: '#offer-area', meeting: '#offer-meeting', availability: '#offer-availability', expiresAt: '#offer-expires' };
  const el = document.querySelector(selectors[field] || '#offer-step-heading');
  el?.focus();
  el?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

function focusOfferFormHeading() {
  document.getElementById('offer-step-heading')?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function advanceOfferForm() {
  if (offerFormUI.submitting || offerFormUI.photoBusy) return;
  offerFormUI.publishError = '';
  const stepsToCheck = offerFormStep === 3 ? [1, 2] : [offerFormStep];
  for (const step of stepsToCheck) {
    const errors = offerFormErrors(step);
    if (Object.keys(errors).length) {
      offerFormStep = step;
      offerFormUI.errors = errors;
      renderOfferCreate();
      focusOfferFormError();
      return;
    }
  }
  offerFormUI.errors = {};
  if (offerFormStep < 3) {
    offerFormStep++;
    persistOfferFormDraft();
    renderOfferCreate();
    focusOfferFormHeading();
    return;
  }
  persistOfferFormDraft();
  if (!requireAuth('publish-offer', route())) return;
  const submitted = structuredClone(offerFormDraft);
  const context = { ...offerFormContext };
  const token = ++offerSubmitToken;
  const fails = Boolean(demo.offline || demo.failNextPublish);
  demo.failNextPublish = false;
  offerFormUI.submitting = true;
  renderOfferCreate();
  setTimeout(() => {
    if (token !== offerSubmitToken) return;
    offerFormUI.submitting = false;
    if (!isSignedIn()) return;
    if (fails || demo.offline) {
      const failure = demo.offline ? 'الاتصال مقطوع. كلامك محفوظ؛ كي يرجع الاتصال عاود حاول.' : 'صار مشكل. تفاصيل العرض بقات كيف ما هي، تنجم تعاود تحاول.';
      if (offerFormContext.key === context.key) offerFormUI.publishError = failure;
      if (offerFormRouteMatches(context)) { renderOfferCreate(); document.getElementById('offer-submit-error')?.scrollIntoView({ block: 'center', behavior: 'instant' }); }
      else toast(failure);
      return;
    }
    if (submitted.expiresAt <= Date.now()) {
      offerFormUI.errors = { expiresAt: 'وقت العرض وفى وإنت تكتب. اختار وقت آخر.' };
      offerFormStep = 2;
      if (offerFormRouteMatches(context)) { renderOfferCreate(); focusOfferFormError(); }
      return;
    }
    const now = Date.now();
    const fields = { kind: submitted.kind, category: submitted.category, title: submitted.title.trim(), description: submitted.description.trim(), area: submitted.area, coordinates: [...submitted.coordinates], meeting: submitted.meeting.trim(), condition: submitted.kind === 'give' ? submitted.condition : '', availability: submitted.kind === 'time' ? submitted.availability.trim() : '', expiresAt: submitted.expiresAt, photo: submitted.kind === 'give' ? submitted.photo : '', updatedAt: now };
    let id = context.editId;
    if (id) {
      const original = editableFormOffer(id);
      if (!original) {
        toast('العرض تبدّل وما عادش تنجم تبدّل تفاصيلو. التغييرات بقات في المسودة.');
        if (offerFormRouteMatches(context)) navigate(`offer/active/${id}`);
        return;
      }
      Object.assign(original, fields);
    } else {
      id = `offer-${crypto.randomUUID()}`;
      state.offers.unshift({ id, ...fields, distance: .2, owner: 'me', nickname: state.profile.nickname, initials: state.profile.nickname.slice(0, 2).toUpperCase(), official: false, status: 'available', createdAt: now, messages: [], draftMessage: '' });
    }
    save();
    delete offerDraftSlots[context.key];
    writeOfferDraftSlots();
    const stillOnForm = offerFormContext.key === context.key && offerFormRouteMatches(context);
    if (offerFormContext.key === context.key) {
      offerFormContext = { key: null, editId: null };
      offerFormDraft = freshOfferFormDraft();
      offerFormStep = 1;
      offerFormUI.restored = false;
      offerFormUI.errors = {};
    }
    if (stillOnForm) navigate(`offer/active/${id}`);
    toast(context.editId ? 'تغييرات العرض تحفّظت.' : 'المعاونة تنشرت. تلقاها زادة في نشاطي.');
  }, 450);
}

function getOfferDraftLocation() {
  initOfferDraftState();
  return { area: offerFormDraft.area, coordinates: [...offerFormDraft.coordinates] };
}

function applyOfferDraftLocation(selection) {
  if (!offerFormDraft || !AREAS[selection.area]) return;
  offerFormDraft.area = selection.area;
  offerFormDraft.coordinates = [...selection.coordinates];
  delete offerFormUI.errors.area;
  persistOfferFormDraft();
  renderOfferCreate();
  document.querySelector('[data-offer-form-action="choose-location"]')?.focus({ preventScroll: true });
}

function handleOfferFormClick(target) {
  const action = target.dataset.offerFormAction;
  if (!action) return false;
  if (offerFormUI.submitting) return true;
  if (action === 'kind' || action === 'category') {
    const field = action;
    const value = action === 'kind' ? target.dataset.offerKind : target.dataset.offerCategory;
    if (action === 'kind' && !['give', 'time'].includes(value)) return true;
    if (action === 'category' && !CATEGORIES[value]) return true;
    offerFormDraft[field] = value;
    delete offerFormUI.errors[field];
    if (action === 'kind' && value === 'time') { offerPhotoToken++; offerFormUI.photoBusy = false; delete offerFormUI.errors.photo; }
    persistOfferFormDraft();
    renderOfferCreate();
    document.querySelector(`[data-offer-${action}="${value}"]`)?.focus({ preventScroll: true });
  } else if (action === 'previous-step' || action === 'edit-step') {
    offerFormStep = action === 'previous-step' ? Math.max(1, offerFormStep - 1) : Math.min(2, Math.max(1, Number(target.dataset.offerStep) || 1));
    offerFormUI.errors = {};
    offerFormUI.publishError = '';
    persistOfferFormDraft(); renderOfferCreate(); focusOfferFormHeading();
  } else if (action === 'leave') {
    persistOfferFormDraft(); navigate(offerFormContext.editId ? `offer/active/${offerFormContext.editId}` : 'nearby/offers');
  } else if (action === 'dismiss-restored') {
    offerFormUI.restored = false; document.querySelector('.offer-draft-resume')?.remove();
  } else if (action === 'discard-draft') {
    openModal(offerFormContext.editId ? 'نفسخو التغييرات؟' : 'نفسخو مسودة العرض؟', `<p>${offerFormContext.editId ? 'العرض المنشور يبقى كيف ما هو. التغييرات اللي ما حفظتهمش يتنحّاو.' : 'تفاصيل العرض والتصويرة اللي زدتهم باش يتنحّاو.'}</p>`, '<button type="button" class="btn secondary" data-action="close-modal">نخلّيها</button><button type="button" class="btn danger" data-offer-form-action="confirm-discard">نفسخ</button>');
  } else if (action === 'confirm-discard') {
    const editing = offerFormContext.editId;
    offerPhotoToken++;
    clearTimeout(offerDraftSaveTimer);
    delete offerDraftSlots[offerFormContext.key]; writeOfferDraftSlots();
    offerFormContext = { key: null, editId: null };
    offerFormDraft = freshOfferFormDraft(); offerFormStep = 1;
    offerFormUI = { restored: false, storageFailed: false, submitting: false, photoBusy: false, publishError: '', errors: {} };
    closeModal();
    if (editing) navigate(`offer/active/${editing}`); else renderOfferCreate();
    toast(editing ? 'العرض بقى كيف ما هو.' : 'مسودة العرض تنحّت.');
  } else if (action === 'choose-location') {
    persistOfferFormDraft(); showLocationPicker('offer-draft');
  } else if (action === 'medicine') {
    persistOfferFormDraft(); showMedicineOfferInfo();
  } else if (action === 'choose-photo') {
    document.getElementById('offer-photo')?.click();
  } else if (action === 'remove-photo') {
    offerPhotoToken++; offerFormDraft.photo = ''; offerFormUI.photoBusy = false; delete offerFormUI.errors.photo;
    persistOfferFormDraft(); renderOfferCreate(); document.querySelector('[data-offer-form-action="choose-photo"]')?.focus({ preventScroll: true });
  }
  return true;
}

function handleOfferFormInput(event) {
  const el = event.target, field = el.dataset.offerDraft;
  if (!field || !['title', 'description', 'meeting', 'availability'].includes(field) || offerFormUI.submitting) return;
  offerFormDraft[field] = el.value;
  const error = offerFormErrors(['meeting', 'availability'].includes(field) ? 2 : 1)[field];
  if (offerFormUI.errors[field] && !error) { delete offerFormUI.errors[field]; el.removeAttribute('aria-invalid'); const note = document.getElementById(`offer-${field}-error`); if (note) note.textContent = ''; }
  if (field === 'description') { const count = document.getElementById('offer-description-count'); if (count) count.textContent = `${offerFormDraft.description.length}/700`; }
  if (offerFormUI.publishError) { offerFormUI.publishError = ''; const alert = document.getElementById('offer-submit-error'); if (alert) alert.hidden = true; }
  scheduleOfferDraftSave();
}

function handleOfferFormChange(event) {
  const el = event.target;
  if (el.id === 'offer-photo') { void setOfferDraftPhoto(el.files?.[0]); return true; }
  const field = el.dataset.offerDraft;
  if (!field || offerFormUI.submitting) return false;
  if (field === 'area' && AREAS[el.value]) { offerFormDraft.area = el.value; offerFormDraft.coordinates = [...AREAS[el.value]]; }
  else if (field === 'condition' && ['new', 'good', 'used'].includes(el.value)) offerFormDraft.condition = el.value;
  else if (field === 'expiresAt') offerFormDraft.expiresAt = el.value ? (new Date(el.value).getTime() || 0) : 0;
  else return false;
  const error = offerFormErrors(field === 'condition' ? 1 : 2)[field];
  if (!error) { delete offerFormUI.errors[field]; el.removeAttribute('aria-invalid'); const note = document.getElementById(`offer-${field}-error`); if (note) note.textContent = ''; }
  persistOfferFormDraft();
  return true;
}

function handleOfferFormSubmit(event) {
  if (event.target.id !== 'offer-form') return false;
  event.preventDefault(); advanceOfferForm(); return true;
}

async function setOfferDraftPhoto(file) {
  if (!file || offerFormUI.submitting || offerFormDraft.kind !== 'give') return;
  const context = offerFormContext.key;
  const token = ++offerPhotoToken;
  let failure = '';
  if (!OFFER_PHOTO_TYPES.has(file.type)) failure = 'اختار تصويرة JPEG ولا PNG ولا WebP.';
  else if (file.size > OFFER_PHOTO_MAX_BYTES) failure = 'التصويرة كبيرة. اختار واحدة أصغر من 5 MB.';
  if (failure) { offerFormUI.errors.photo = failure; renderOfferCreate(); focusOfferFormError(); return; }
  delete offerFormUI.errors.photo;
  offerFormUI.photoBusy = true;
  renderOfferCreate();
  let source;
  let objectUrl = '';
  try {
    if (typeof createImageBitmap === 'function') source = await createImageBitmap(file);
    else {
      objectUrl = URL.createObjectURL(file);
      source = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = objectUrl; });
    }
    if (!source.width || !source.height || source.width * source.height > 40000000) throw new Error('image-size');
    const canvas = document.createElement('canvas');
    let edge = 800;
    let data = '';
    for (const quality of [.78, .65, .54]) {
      const scale = Math.min(1, edge / Math.max(source.width, source.height));
      canvas.width = Math.max(1, Math.round(source.width * scale)); canvas.height = Math.max(1, Math.round(source.height * scale));
      const context2d = canvas.getContext('2d');
      if (!context2d) throw new Error('image-canvas');
      context2d.drawImage(source, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL('image/webp', quality);
      if (safeOfferFormPhoto(data)) break;
      edge = 600;
    }
    if (!safeOfferFormPhoto(data)) throw new Error('image-size');
    if (token !== offerPhotoToken || offerFormContext.key !== context) return;
    offerFormDraft.photo = data;
  } catch {
    if (token !== offerPhotoToken || offerFormContext.key !== context) return;
    offerFormUI.errors.photo = 'ما نجّمناش نحلّو التصويرة. جرّب تصويرة أخرى أصغر، ولا كمّل من غيرها.';
  } finally {
    source?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if (token === offerPhotoToken && offerFormContext.key === context) {
      offerFormUI.photoBusy = false;
      persistOfferFormDraft();
      if (offerFormRouteMatches()) {
        renderOfferCreate();
        document.querySelector('[data-offer-form-action="choose-photo"]')?.focus({ preventScroll: true });
      }
    }
  }
}
