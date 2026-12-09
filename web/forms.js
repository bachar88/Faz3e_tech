'use strict';

/* UI-only request creation and editing. Data stays in this browser. */
const REQUEST_DRAFT_STORE = 'faz3a-request-drafts-v1';
let draftOwner = 'guest';
function draftStorageKey(key) {
  return window.FAZ3A_CONFIG?.live ? `${key}:${draftOwner}` : key;
}
let requestDraftSlots = {};
let requestFormContext = { key: null, editId: null };
let requestFormUI = {
  restored: false,
  storageFailed: false,
  submitting: false,
  publishError: '',
  errors: {}
};
let requestSubmitToken = 0;
let requestDraftInitialized = false;

function newDraft() {
  return {
    category: '', title: '', description: '', urgency: 'today',
    area: 'Tunis Centre', meeting: '', coordinates: [...CENTER]
  };
}

function sanitizeRequestDraft(value) {
  const fresh = newDraft();
  if (!value || typeof value !== 'object') return fresh;
  for (const key of ['title', 'description', 'meeting']) {
    if (typeof value[key] === 'string') fresh[key] = value[key];
  }
  if (CATEGORIES[value.category]) fresh.category = value.category;
  if (value.aiSuggestion?.category === fresh.category && value.aiSuggestion?.title === fresh.title && value.aiSuggestion?.description === fresh.description) {
    fresh.aiSuggestion = value.aiSuggestion;
  }
  if (Object.hasOwn(AREAS, value.area) || Object.hasOwn(AREA_LABELS, value.area)) fresh.area = value.area;
  if (URGENCY[value.urgency]) fresh.urgency = value.urgency;
  fresh.coordinates = Array.isArray(value.coordinates) && value.coordinates.length === 2 && value.coordinates.every(Number.isFinite)
    ? [...value.coordinates] : [...(AREAS[fresh.area] || CENTER)];
  return fresh;
}

function initDraftState() {
  if (requestDraftInitialized) return;
  requestDraftInitialized = true;
  try {
    const stored = JSON.parse(localStorage.getItem(draftStorageKey(REQUEST_DRAFT_STORE)));
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      requestDraftSlots = stored;
    }
  } catch {
    requestDraftSlots = {};
  }
  window.addEventListener('pagehide', persistDraft);
}

function hasRequestDraftContent(value = draft) {
  return Boolean(value.category || value.title.trim() || value.description.trim() || value.meeting.trim());
}

function writeRequestDraftSlots() {
  try {
    if (Object.keys(requestDraftSlots).length) {
      localStorage.setItem(draftStorageKey(REQUEST_DRAFT_STORE), JSON.stringify(requestDraftSlots));
    } else {
      localStorage.removeItem(draftStorageKey(REQUEST_DRAFT_STORE));
    }
    requestFormUI.storageFailed = false;
  } catch {
    requestFormUI.storageFailed = true;
  }
}

function persistDraft() {
  if (!requestFormContext.key || requestFormUI.submitting) return;
  if (hasRequestDraftContent()) {
    requestDraftSlots[requestFormContext.key] = {
      draft: structuredClone(draft), step: draftStep, savedAt: Date.now()
    };
  } else {
    delete requestDraftSlots[requestFormContext.key];
  }
  writeRequestDraftSlots();
  updateDraftSaveStatus();
}

function updateDraftSaveStatus() {
  const el = document.getElementById('draft-save-status');
  if (!el) return;
  el.classList.toggle('draft-save-warning', requestFormUI.storageFailed);
  el.innerHTML = requestFormUI.storageFailed
    ? `${icon('triangle-alert')}<span>المسودة موش محفوظة. خلّي الصفحة محلولة باش ما يضيعش كلامك.</span>`
    : `${icon('check')}<span>${hasRequestDraftContent() ? 'المسودة محفوظة، تنجم تكمّل بعد.' : 'كلامك يتحفظ وحدو كي تبدا تكتب.'}</span>`;
}

function clearDraftState() {
  requestSubmitToken++;
  requestDraftSlots = {};
  requestFormContext = { key: null, editId: null };
  requestFormUI = { restored: false, storageFailed: false, submitting: false, publishError: '', errors: {} };
  writeRequestDraftSlots();
  draft = newDraft();
  draftStep = 1;
}

function formEditIdFromRoute() {
  const match = location.hash.match(/^#request\/edit\/([^/]+)$/);
  return match ? match[1] : null;
}

function editableRequest(id) {
  const request = findRequest(id);
  return request && request.owner === 'me' && request.status === 'open' && !request.helper && !request.selectedHelper
    ? request : null;
}

function prepareRequestForm(editId) {
  initDraftState();
  const id = editId || formEditIdFromRoute();
  const key = id ? `edit:${id}` : 'new';
  const original = id ? editableRequest(id) : null;
  if (id && !original) {
    toast('الطلب تبدّل، ما عادش تنجم تبدّل تفاصيلو.');
    navigate(findRequest(id) ? `active/${id}` : 'activity');
    return false;
  }
  if (requestFormContext.key === key) return true;
  persistDraft();
  requestFormContext = { key, editId: id };
  const saved = requestDraftSlots[key];
  draft = sanitizeRequestDraft(saved?.draft || (original ? {
    category: original.category,
    title: original.title,
    description: original.description,
    urgency: original.urgency,
    area: original.area,
    meeting: original.meeting,
    coordinates: original.exact || original.coordinates
  } : null));
  draftStep = saved ? Math.min(3, Math.max(1, Number(saved.step) || 1)) : 1;
  if (draftStep > 1 && Object.keys(requestDraftErrors(1)).length) draftStep = 1;
  if (draftStep > 2 && Object.keys(requestDraftErrors(2)).length) draftStep = 2;
  requestFormUI.restored = Boolean(saved && hasRequestDraftContent());
  requestFormUI.publishError = '';
  requestFormUI.errors = {};
  return true;
}

function draftFieldError(field) {
  return `<span id="${field}-error" class="field-error form-inline-error" role="alert">${esc(requestFormUI.errors[field] || '')}</span>`;
}

function draftInvalid(field) {
  return requestFormUI.errors[field] ? ' aria-invalid="true"' : '';
}

function renderCreate(editId) {
  if (!prepareRequestForm(editId)) return;
  const editing = Boolean(requestFormContext.editId);
  const steps = ['شنوة تستحق', 'وين ووقتاش', 'نراجع'];
  const back = editing ? `active/${requestFormContext.editId}` : 'nearby';
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}
    <section class="page-view create-view request-form-view">
      <div class="form-container">
        ${pageHeading(editing ? 'نبدّل الطلب' : 'اطلب معاونة من حومتك', editing ? 'بدّل التفاصيل، وراجعهم قبل ما تحفظ.' : 'شوية تفاصيل يعاونو اللي ينجم يعاونك يلقاك.', back)}
        ${authGuestNotice('request')}
        ${requestFormUI.restored ? `
          <div class="draft-resume-notice" role="status">
            ${icon('rotate-ccw')}
            <div><strong>رجّعنا مسودتك</strong><span>كمّل من وين وقفت، كلامك ما ضاعش.</span></div>
            <button type="button" class="icon-button small" data-form-action="dismiss-restored" aria-label="سكّر تذكير المسودة">${icon('x')}</button>
          </div>` : ''}
        <div class="stepper" aria-label="مراحل إضافة الطلب">
          ${steps.map((label, index) => `<div class="step ${draftStep === index + 1 ? 'active' : draftStep > index + 1 ? 'complete' : ''}" ${draftStep === index + 1 ? 'aria-current="step"' : ''}><span class="step-number">${draftStep > index + 1 ? icon('check') : index + 1}</span><span>${label}</span></div>`).join('')}
        </div>
        <form id="request-form" class="panel request-form" novalidate aria-busy="${requestFormUI.submitting}">
          <div class="ai-assist-row">
            <span class="field-hint">${icon('info')}ما تعرفش كيفاش تبدا؟</span>
            <button class="ai-assist-button" type="button" data-action="ai-assist"><span class="ai-assist-icon">${icon('sparkles')}</span><span>مساعد فزعة<span class="ai-assist-beta">بيتا</span></span></button>
          </div>
          <fieldset class="request-form-fields" ${requestFormUI.submitting ? 'disabled' : ''}>
            ${requestFormStep()}
          </fieldset>
          <div id="form-error" class="form-submit-error" role="alert" ${requestFormUI.publishError ? '' : 'hidden'}>
            ${icon('triangle-alert')}<div><strong>ما نجّمش يتحفظ الطلب</strong><p>${esc(requestFormUI.publishError)}</p></div>
          </div>
          <div class="form-actions">
            <button class="btn secondary" type="button" data-form-action="${draftStep > 1 ? 'previous-step' : 'leave'}" ${requestFormUI.submitting ? 'disabled' : ''}>${draftStep > 1 ? 'نرجع' : 'نكمّل بعد'}</button>
            <button class="btn primary" type="submit" ${requestFormUI.submitting ? 'disabled' : ''}>
              ${requestFormUI.submitting ? `${icon('loader-circle', 'form-spinner')}نحفظو في الطلب…` : draftStep === 3 ? (requestFormUI.publishError ? 'نعاود نحاول' : editing ? 'نحفظ التغييرات' : 'ننشر الطلب') : 'نكمل'}
            </button>
          </div>
          <div class="offline-pin-row">
            <button class="offline-pin-button" type="button" data-form-action="offline-pin">
              ${icon('message-circle')}<span class="offline-pin-copy"><strong>ما عندكش إنترنت؟</strong><small>عادي، تنجم تحط البلاصة بـ SMS.</small></span>
            </button>
          </div>
        </form>
        <div class="draft-footer">
          <p id="draft-save-status" class="draft-save-status" role="status"></p>
          <button class="text-button" type="button" data-form-action="discard-draft" ${requestFormUI.submitting ? 'disabled' : ''}>${icon('trash-2')}${editing ? 'نفسخ التغييرات' : 'نفسخ المسودة'}</button>
        </div>
        <p class="form-footnote">${icon('lock')}بلاصة التلاقي تتشارك كان بعد موافقتك على المعاون.</p>
      </div>
    </section>`;
  updateDraftSaveStatus();
}

function requestFormStep() {
  if (draftStep === 1) return `
    <div class="section-title"><h2 id="request-step-heading" tabindex="-1">في شنوة تستحق معاونة؟</h2><p>اختار النوع، وفسّر طلبك بكلام بسيط.</p></div>
    <fieldset class="form-choice-group" aria-describedby="category-error"${draftInvalid('category')}>
      <legend class="form-field-label">نوع المعاونة</legend>
      <div class="category-options">${Object.entries(CATEGORIES).map(([key, category]) => `
        <button type="button" class="category-option ${draft.category === key ? 'selected' : ''}" data-draft-category="${key}" aria-pressed="${draft.category === key}" style="--category-color:${category.color};--category-tint:${category.tint}">
          ${icon(category.icon)}<span>${category.label}</span>${draft.category === key ? icon('check') : ''}
        </button>`).join('')}</div>
      ${draftFieldError('category')}
    </fieldset>
    <div class="form-field">
      <label for="request-title">عنوان قصير لطلبك</label>
      <input dir="auto" id="request-title" name="title" data-draft="title" maxlength="75" placeholder="مثال: معاونة باش نبدّل عجلة" value="${esc(draft.title)}" aria-describedby="title-hint title-error"${draftInvalid('title')} required>
      <span id="title-hint" class="field-hint">خلّي اللي يقرا يفهم شنوة تستحق من العنوان.</span>
      ${draftFieldError('title')}
    </div>
    <div class="form-field">
      <div class="label-row"><label for="request-description">شوية تفاصيل</label><button type="button" class="text-button" data-form-action="draft-help">${icon('message-circle')}عاونّي نفسّر</button></div>
      <textarea dir="auto" id="request-description" name="description" data-draft="description" rows="4" maxlength="500" placeholder="شنوة تستحق؟ وشنوة يلزم اللي باش يعاونك يعرف؟" aria-describedby="description-hint description-error"${draftInvalid('description')} required>${esc(draft.description)}</textarea>
      <div class="form-hint-row"><span id="description-hint" class="field-hint">جملة ولا زوز يكفيو. خلّي التفاصيل الخاصة لبعد.</span><span id="description-count" class="field-hint form-character-count" aria-hidden="true">${draft.description.length}/500</span></div>
      ${draftFieldError('description')}
    </div>`;
  if (draftStep === 2) return `
    <div class="section-title"><h2 id="request-step-heading" tabindex="-1">وين ووقتاش؟</h2><p>الحومة تظهر للناس، وبلاصة التلاقي تبقى خاصة.</p></div>
    <div class="form-field">
      <label for="request-area">الحومة</label>
      <select id="request-area" data-draft="area" aria-describedby="area-hint area-error"${draftInvalid('area')}>
        ${Object.keys(AREAS).map(area => `<option value="${esc(area)}" ${area === draft.area ? 'selected' : ''}>${esc(areaLabel(area))}</option>`).join('')}
      </select>
      <button type="button" class="btn secondary form-location-button" data-form-action="choose-location">${icon('map-pin')}نحدّد البلاصة على الخريطة</button>
      <span id="area-hint" class="field-hint">تنجم تختار حومتك وحدك، حتى كان ما تحبّش تستعمل بلاصتك.</span>
      ${draftFieldError('area')}
    </div>
    <div class="form-field">
      <label for="meeting-point">بلاصة تلاقي خاصة ${icon('lock')}</label>
      <input dir="auto" id="meeting-point" name="meeting" data-draft="meeting" maxlength="180" value="${esc(draft.meeting)}" placeholder="مثال: قدّام الحانوت في نهجي" aria-describedby="meeting-hint meeting-error"${draftInvalid('meeting')} required>
      <span id="meeting-hint" class="field-hint">تظهر كان للمعاون اللي توافق عليه.</span>
      ${draftFieldError('meeting')}
    </div>
    <fieldset class="form-choice-group urgency-field" aria-describedby="urgency-error"${draftInvalid('urgency')}>
      <legend class="form-field-label">وقتاش تستحق المعاونة؟</legend>
      <div class="urgency-options">${Object.entries(URGENCY).map(([key, label]) => `
        <button class="urgency-option ${draft.urgency === key ? 'selected' : ''}" type="button" data-draft-urgency="${key}" aria-pressed="${draft.urgency === key}">
          ${icon(key === 'urgent' ? 'clock' : key === 'today' ? 'activity' : 'smile')}<strong>${label}</strong>
          <span>${key === 'urgent' ? 'في أقرب وقت' : key === 'today' ? 'في وقت من نهار اليوم' : 'وقت ما تتسهّل'}</span>
        </button>`).join('')}</div>
      ${draftFieldError('urgency')}
    </fieldset>
    <div class="privacy-note form-privacy-note">${icon('shield-check')}<p>الناس تشوف الحومة بالتقريب. إنت تختار شكون يشوف بلاصة التلاقي.</p></div>`;
  const category = CATEGORIES[draft.category];
  return `
    <div class="section-title"><h2 id="request-step-heading" tabindex="-1">نراجع قبل ما ${requestFormContext.editId ? 'نحفظ' : 'ننشر'}</h2><p>ثبت في التفاصيل. تنجم ترجع تبدّل أي حاجة.</p></div>
    <div class="form-review-section">
      <div class="form-review-heading"><h3>هكّا يظهر للناس</h3><button type="button" class="text-button" data-form-action="edit-step" data-step="1">${icon('pencil')}نبدّل</button></div>
      <div class="review-card">
        <div class="preview-top"><span class="category-badge" style="--category-color:${category.color};--category-tint:${category.tint}">${icon(category.icon)}${category.label}</span><span class="badge">${URGENCY[draft.urgency]}</span></div>
        <h3 dir="auto">${esc(draft.title)}</h3><p dir="auto">${esc(draft.description)}</p>
        <div class="detail-meta">${icon('map-pin')}${esc(areaLabel(draft.area))} · بلاصة تقريبية</div>
        <div class="person-card"><span class="avatar">${esc(state.profile.nickname.slice(0, 2).toUpperCase())}</span><div class="person-info"><strong dir="auto">${esc(state.profile.nickname)}</strong><span>الاسم اللي يظهر للناس</span></div></div>
      </div>
    </div>
    <div class="form-review-section">
      <div class="form-review-heading"><h3>بلاصة التلاقي الخاصة</h3><button type="button" class="text-button" data-form-action="edit-step" data-step="2">${icon('pencil')}نبدّل</button></div>
      <div class="privacy-note">${icon('lock')}<div><p class="review-meeting" dir="auto">${esc(draft.meeting)}</p><span class="field-hint">تظهر كان للمعاون اللي توافق عليه.</span></div></div>
    </div>`;
}

function requestDraftErrors(step) {
  const errors = {};
  if (step === 1) {
    if (!CATEGORIES[draft.category]) errors.category = 'اختار نوع المعاونة باش نكمّلو.';
    if (draft.title.trim().length < 5) errors.title = 'زيد عنوان واضح، فيه 5 حروف على الأقل.';
    if (draft.description.trim().length < 10) errors.description = 'زيد شوية تفاصيل، فيها 10 حروف على الأقل.';
    else if (/\[(?:المشكلة|حومتي|الأدوات|وقتاش|الحاجة ولا المعاونة|الحاجة ولا القضية|باور بانك ولا حاجة أخرى|قدّاش)\]/.test(draft.description)) errors.description = 'عوّض الكلام بين المعقّفين بتفاصيل طلبك.';
  }
  if (step === 2) {
    if (!AREAS[draft.area]) errors.area = 'اختار الحومة اللي تناسب طلبك.';
    if (draft.meeting.trim().length < 4) errors.meeting = 'اكتب بلاصة تلاقي واضحة، فيها 4 حروف على الأقل.';
    if (!URGENCY[draft.urgency]) errors.urgency = 'اختار وقتاش تستحق المعاونة.';
  }
  return errors;
}

function focusDraftError() {
  const field = Object.keys(requestFormUI.errors)[0];
  const selectors = {
    category: '[data-draft-category]', title: '#request-title',
    description: '#request-description', area: '#request-area',
    meeting: '#meeting-point', urgency: '[data-draft-urgency]'
  };
  const el = document.querySelector(selectors[field] || '#request-step-heading');
  el?.focus();
  el?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

function focusDraftHeading() {
  document.getElementById('request-step-heading')?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function advanceDraft() {
  if (requestFormUI.submitting) return;
  requestFormUI.publishError = '';
  if (draftStep < 3) {
    requestFormUI.errors = requestDraftErrors(draftStep);
    if (Object.keys(requestFormUI.errors).length) {
      renderCreate();
      focusDraftError();
      return;
    }
    draftStep++;
    persistDraft();
    renderCreate();
    focusDraftHeading();
    return;
  }
  for (const step of [1, 2]) {
    const errors = requestDraftErrors(step);
    if (Object.keys(errors).length) {
      draftStep = step;
      requestFormUI.errors = errors;
      renderCreate();
      focusDraftError();
      return;
    }
  }
  persistDraft();
  if (!requireAuth('publish-request', route())) return;
  requestFormUI.submitting = true;
  const token = ++requestSubmitToken;
  const submitted = structuredClone(draft);
  const context = { ...requestFormContext };
  const fails = demo.offline || demo.failNextPublish;
  demo.failNextPublish = false;
  renderCreate();
  setTimeout(() => {
    if (token !== requestSubmitToken) return;
    requestFormUI.submitting = false;
    if (!isSignedIn()) return;
    if (fails || demo.offline) {
      const failure = demo.offline
        ? 'الاتصال مقطوع. كلامك بقى كيف ما هو؛ كي يرجع الاتصال عاود حاول.'
        : 'صار مشكل. كلامك بقى كيف ما هو، تنجم تعاود تحاول.';
      if (requestFormContext.key === context.key) requestFormUI.publishError = failure;
      else toast(failure);
      if (/^#request\/(new|edit\/)/.test(location.hash)) {
        renderCreate();
        document.getElementById('form-error')?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      return;
    }
    const now = Date.now();
    let id = context.editId;
    const fields = {
      category: submitted.category, icon: CATEGORIES[submitted.category].icon,
      title: submitted.title.trim(), description: submitted.description.trim(),
      urgency: submitted.urgency, area: submitted.area, meeting: submitted.meeting.trim(),
      exact: [...submitted.coordinates],
      coordinates: [submitted.coordinates[0] + .001, submitted.coordinates[1] - .001],
      updatedAt: now
    };
    if (id) {
      const original = editableRequest(id);
      if (!original) {
        requestFormUI.publishError = 'الطلب تبدّل وما عادش تنجم تبدّل تفاصيلو. كلامك بقى في المسودة.';
        if (requestFormContext.key === context.key) {
          navigate(`active/${id}`);
          toast(requestFormUI.publishError);
        }
        return;
      }
      Object.assign(original, fields);
    } else {
      id = `request-${crypto.randomUUID()}`;
      state.requests.unshift({
        id, ...fields, createdAt: now, distance: .2, age: 'توا',
        nickname: state.profile.nickname,
        initials: state.profile.nickname.slice(0, 2).toUpperCase(),
        helps: state.profile.confirmed, status: 'open', owner: 'me', messages: []
      });
    }
    save();
    delete requestDraftSlots[context.key];
    writeRequestDraftSlots();
    const stillOnForm = requestFormContext.key === context.key && /^#request\/(new|edit\/)/.test(location.hash);
    if (requestFormContext.key === context.key) {
      requestFormContext = { key: null, editId: null };
      requestFormUI.restored = false;
      requestFormUI.errors = {};
      draft = newDraft();
      draftStep = 1;
    }
    if (stillOnForm) navigate(`active/${id}`);
    else if (/^#request\/(new|edit\/)/.test(location.hash)) renderCreate();
    toast(context.editId ? 'تغييراتك تحفّظت.' : 'طلبك تنشر. تلقى آخر المستجدّات في نشاطي.');
  }, 450);
}

function showDraftDiscardConfirmation() {
  openModal(requestFormContext.editId ? 'نفسخو التغييرات؟' : 'نفسخو المسودة؟',
    `<p>${requestFormContext.editId ? 'الطلب المنشور يبقى كيف ما هو. التغييرات اللي ما حفظتهمش يتنحّاو.' : 'الكلام اللي كتبتو في الطلب هذا باش يتنحّى.'}</p>`,
    '<button type="button" class="btn secondary" data-action="close-modal">نخلّيها</button><button type="button" class="btn danger" data-form-action="confirm-discard">نفسخ</button>');
}

function showDraftExample() {
  if (!CATEGORIES[draft.category]) {
    requestFormUI.errors.category = 'اختار نوع المعاونة، باش المثال يناسب طلبك.';
    renderCreate();
    focusDraftError();
    return;
  }
  const examples = {
    transport: 'نستحق معاونة في [المشكلة] قريب من [حومتي]. عندي [الأدوات] ونستحق المعاونة [وقتاش].',
    medical: 'نلوّج على [الحاجة ولا المعاونة] لـ[وقتاش]. نجم نتفاهم معاك باش نجي ناخذها ولا نتلاقاو قريب.',
    essentials: 'فمّا شكون ينجم يعاونّي في [الحاجة ولا القضية]؟ نستحقّها [وقتاش] ونتفاهمو على بلاصة تلاقي تواتي الزوز.',
    energy: 'نستحق [باور بانك ولا حاجة أخرى] لمدّة [قدّاش]. نجم نجي ناخذها من قريب ونتفاهمو كيفاش نرجّعها.'
  };
  openModal('مثال يعاونك تبدا',
    `<p>عوّض الكلام بين المعقّفين بتفاصيلك.</p><div class="draft-example">${esc(examples[draft.category])}</div>`,
    '<button type="button" class="btn secondary" data-action="close-modal">نخلّي كلامي</button><button type="button" class="btn primary" data-form-action="use-example">نستعمل المثال</button>');
  document.getElementById('modal-root').dataset.formExample = examples[draft.category];
}

function handleFormClick(target) {
  const action = target.dataset.formAction;
  if (!action && !target.dataset.draftCategory && !target.dataset.draftUrgency) return false;
  if (requestFormUI.submitting) return true;
  if (target.dataset.draftCategory) {
    draft.category = target.dataset.draftCategory;
    delete requestFormUI.errors.category;
    persistDraft();
    renderCreate();
    document.querySelector(`[data-draft-category="${draft.category}"]`)?.focus({ preventScroll: true });
    return true;
  }
  if (target.dataset.draftUrgency) {
    draft.urgency = target.dataset.draftUrgency;
    delete requestFormUI.errors.urgency;
    persistDraft();
    renderCreate();
    document.querySelector(`[data-draft-urgency="${draft.urgency}"]`)?.focus({ preventScroll: true });
    return true;
  }
  if (action === 'previous-step' || action === 'edit-step') {
    draftStep = action === 'previous-step' ? Math.max(1, draftStep - 1) : Number(target.dataset.step);
    requestFormUI.errors = {};
    requestFormUI.publishError = '';
    persistDraft();
    renderCreate();
    focusDraftHeading();
  } else if (action === 'leave') {
    persistDraft();
    navigate(requestFormContext.editId ? `active/${requestFormContext.editId}` : 'nearby');
  } else if (action === 'dismiss-restored') {
    requestFormUI.restored = false;
    document.querySelector('.draft-resume-notice')?.remove();
  } else if (action === 'discard-draft') {
    showDraftDiscardConfirmation();
  } else if (action === 'confirm-discard') {
    const editing = requestFormContext.editId;
    delete requestDraftSlots[requestFormContext.key];
    writeRequestDraftSlots();
    requestFormContext = { key: null, editId: null };
    requestFormUI.restored = false;
    requestFormUI.errors = {};
    requestFormUI.publishError = '';
    draft = newDraft();
    draftStep = 1;
    closeModal();
    if (editing) navigate(`active/${editing}`);
    else renderCreate();
    toast(editing ? 'الطلب بقى كيف ما هو.' : 'المسودة تنحّت.');
  } else if (action === 'choose-location') {
    persistDraft();
    showLocationPicker('draft');
  } else if (action === 'offline-pin') {
    showOfflineSmsNotice();
  } else if (action === 'draft-help') {
    showDraftExample();
  } else if (action === 'use-example') {
    draft.description = document.getElementById('modal-root').dataset.formExample || draft.description;
    persistDraft();
    closeModal();
    renderCreate();
    document.getElementById('request-description')?.focus();
  }
  return true;
}

function showOfflineSmsNotice() {
  openModal('قريباً', `<p class="modal-intro">الخدمة هاذي مازالت تتحضّر.</p><p>باش تنجم تبعث SMS فيه كود معيّن لرقمنا، و النظام يحط البلاصة على الخريطة بدليك — حتى كي ما يكونش عندك إنترنت.</p>`, '<button class="btn primary full" data-action="close-modal">فهمت</button>');
}

function handleFormInput(event) {
  const el = event.target;
  const field = el.dataset.draft;
  if (!field || !['title', 'description', 'meeting'].includes(field) || requestFormUI.submitting) return;
  draft[field] = el.value;
  const error = requestDraftErrors(field === 'meeting' ? 2 : 1)[field];
  if (requestFormUI.errors[field] && !error) {
    delete requestFormUI.errors[field];
    el.removeAttribute('aria-invalid');
    const errorEl = document.getElementById(`${field}-error`);
    if (errorEl) errorEl.textContent = '';
  }
  if (field === 'description') {
    const count = document.getElementById('description-count');
    if (count) count.textContent = `${draft.description.length}/500`;
  }
  if (requestFormUI.publishError) {
    requestFormUI.publishError = '';
    const errorEl = document.getElementById('form-error');
    if (errorEl) errorEl.hidden = true;
  }
  persistDraft();
}

function handleFormChange(event) {
  const el = event.target;
  if (el.dataset.draft !== 'area' || requestFormUI.submitting || !AREAS[el.value]) return;
  draft.area = el.value;
  draft.coordinates = [...AREAS[el.value]];
  delete requestFormUI.errors.area;
  el.removeAttribute('aria-invalid');
  persistDraft();
}
