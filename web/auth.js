'use strict';

// UI demonstration only. No credentials are stored, compared, or transmitted.
const AUTH_SESSION_STORE = 'faz3a-ui-session-v1';
const AUTH_RETURN_STORE = 'faz3a-ui-return-v1';
const AUTH_REASONS = new Set(['profile', 'activity', 'publish-request', 'publish-offer', 'contact-request', 'request-offer']);
let authSignedIn = false;
let authInitialized = false;
let authContextReady = false;
let authContext = { reason: 'profile', returnRoute: 'profile' };
let authFields = { phone: '', name: '' };
let authUI = { mode: 'login', busy: false };
let authLastRoute = null;
let authSubmitTimer = null;
let authSubmitToken = 0;

function authSafeRoute(value, fallback = 'profile') {
  return typeof value === 'string' && /^(?:nearby(?:\/offers)?|profile|activity|request\/(?:new|edit\/[a-zA-Z0-9_-]+|[a-zA-Z0-9_-]+)|offer\/(?:new|(?:edit|active)\/[a-zA-Z0-9_-]+|[a-zA-Z0-9_-]+)|active\/[a-zA-Z0-9_-]+)$/.test(value) ? value : fallback;
}

function initAuthState() {
  if (authInitialized) return;
  authInitialized = true;
  try {
    authSignedIn = sessionStorage.getItem(AUTH_SESSION_STORE) === 'true';
    const saved = JSON.parse(sessionStorage.getItem(AUTH_RETURN_STORE));
    if (saved && AUTH_REASONS.has(saved.reason) && authSafeRoute(saved.returnRoute, '') === saved.returnRoute) {
      authContext = { reason: saved.reason, returnRoute: saved.returnRoute };
      authContextReady = true;
    }
  } catch { /* The current tab remains usable without browser storage. */ }
  window.addEventListener('pagehide', clearAuthSensitiveInput);
}

function isSignedIn() { return authSignedIn; }

function writeAuthContext() {
  try { sessionStorage.setItem(AUTH_RETURN_STORE, JSON.stringify(authContext)); } catch { /* In-memory context remains. */ }
}

function preserveAuthDrafts() {
  persistDraft();
  persistOfferFormDraft();
}

function syncAuthPasswordToggle(visible) {
  const toggle = document.querySelector('.auth-password-toggle');
  if (!toggle) return;
  toggle.innerHTML = icon(visible ? 'eye-off' : 'eye');
  toggle.setAttribute('aria-pressed', String(visible));
  toggle.setAttribute('aria-label', visible ? 'نخبّي كلمة السر' : 'نوري كلمة السر');
}

function clearAuthSensitiveInput() {
  const password = document.getElementById('auth-password');
  if (password) { password.value = ''; password.type = 'password'; syncAuthPasswordToggle(false); }
}

function captureAuthFields() {
  const phone = document.getElementById('auth-phone');
  const name = document.getElementById('auth-name');
  if (phone) authFields.phone = phone.value;
  if (name) authFields.name = name.value;
}

function requireAuth(reason, returnRoute = route(), navigation = {}) {
  if (isSignedIn()) return true;
  preserveAuthDrafts();
  authContext = { reason: AUTH_REASONS.has(reason) ? reason : 'profile', returnRoute: authSafeRoute(returnRoute) };
  authContextReady = true;
  writeAuthContext();
  navigate('auth/login', navigation);
  return false;
}

function authBeforeRender(currentRoute) {
  initAuthState();
  const currentAuth = currentRoute === 'auth/login' || currentRoute === 'auth/signup';
  const previousAuth = authLastRoute === 'auth/login' || authLastRoute === 'auth/signup';
  if (previousAuth && currentRoute !== authLastRoute) {
    captureAuthFields();
    clearAuthSensitiveInput();
    clearTimeout(authSubmitTimer);
    authSubmitTimer = null;
    authSubmitToken++;
    authUI.busy = false;
    if (!currentAuth) {
      authFields = { phone: '', name: '' };
      authContextReady = false;
      try { sessionStorage.removeItem(AUTH_RETURN_STORE); } catch { /* No stored context. */ }
    }
  }
  if (currentAuth && !authContextReady) {
    authContext = { reason: authLastRoute === 'activity' ? 'activity' : 'profile', returnRoute: authSafeRoute(authLastRoute) };
    authContextReady = true;
    writeAuthContext();
  }
  authLastRoute = currentRoute;
}

function resetAuthState() {
  clearTimeout(authSubmitTimer);
  authSubmitTimer = null;
  authSubmitToken++;
  clearAuthSensitiveInput();
  authSignedIn = false;
  authContextReady = false;
  authContext = { reason: 'profile', returnRoute: 'profile' };
  authFields = { phone: '', name: '' };
  authUI = { mode: 'login', busy: false };
  try { sessionStorage.removeItem(AUTH_SESSION_STORE); sessionStorage.removeItem(AUTH_RETURN_STORE); } catch { /* In-memory state is already cleared. */ }
}

function authGuestReturnRoute() {
  const destination = authSafeRoute(authContext.returnRoute, 'nearby');
  if (destination.startsWith('active/') || destination.startsWith('offer/active/')) return 'activity';
  if (destination.startsWith('request/edit/')) return 'nearby';
  if (destination.startsWith('offer/edit/')) return 'nearby/offers';
  return destination;
}

function authContextMessage() {
  return ({
    'publish-request': 'ادخل باش تنشر طلبك. ترجع للمراجعة وكلامك يبقى كيف ما هو.',
    'publish-offer': 'ادخل باش تنشر معاونتك. ترجع للمراجعة وكلامك يبقى كيف ما هو.',
    'contact-request': 'ادخل باش تبعث عرض معاونة وتتابع جواب صاحب الطلب.',
    'request-offer': 'ادخل باش تطلب المعاونة وتتابع جواب صاحبها.',
    activity: 'ادخل باش تلقى طلباتك، معاوناتك ورسايلك.',
    profile: ''
  })[authContext.reason] || '';
}

function authGuestNotice(kind) {
  if (isSignedIn()) return '';
  return `<p class="auth-guest-notice">${icon('info')}<span>تنجم تحضّر ${kind === 'offer' ? 'عرضك' : 'طلبك'} توا. قبل النشر، يلزمك تدخل لحسابك ولا تعمل حساب.</span></p>`;
}

function renderAuth(mode = 'login') {
  if (isSignedIn()) { navigate('profile', { replace: true }); return; }
  captureAuthFields();
  clearAuthSensitiveInput();
  authUI.mode = mode === 'signup' ? 'signup' : 'login';
  const signup = authUI.mode === 'signup', context = authContextMessage();
  const returnLabel = ['publish-request', 'publish-offer'].includes(authContext.reason) ? 'نرجع لمسودّتي' : 'نكمّل من غير حساب';
  app.innerHTML = `<section class="page-view auth-view">
    <div class="auth-container">
      <button class="back-button auth-back" type="button" data-auth-action="back">${icon('chevron-left')}نرجع</button>
      <div class="auth-heading"><span class="auth-emblem" aria-hidden="true">${icon(signup ? 'hand-helping' : 'user')}</span><h1 id="auth-title">${signup ? 'نعمل حساب في فزعة' : 'ادخل لحسابك'}</h1><p>${signup ? 'حسابك يجمع طلباتك، معاوناتك ورسايلك.' : 'ارجع لطلباتك ومعاوناتك، وكمّل من وين وقفت.'}</p></div>
      ${context ? `<p class="auth-context">${icon('info')}<span>${context}</span></p>` : ''}
      <form id="auth-form" class="panel auth-form" novalidate aria-labelledby="auth-title" aria-busy="${authUI.busy}">
        ${signup ? `<div class="form-field"><label for="auth-name">اسمك</label><input id="auth-name" name="name" type="text" dir="auto" autocomplete="nickname" maxlength="28" value="${esc(authFields.name)}" placeholder="مثال: Foulen" aria-describedby="auth-name-hint auth-name-error" required><span id="auth-name-hint" class="field-hint">الاسم اللي يظهر للناس. تنجم تستعمل اسم مستعار.</span><span id="auth-name-error" class="field-error auth-field-error" role="alert"></span></div>` : ''}
        <div class="form-field"><label for="auth-phone">نومرو التليفون</label><div class="auth-phone-control"><span class="auth-country-code" dir="ltr">+216</span><input id="auth-phone" name="phone" type="tel" dir="ltr" inputmode="tel" autocomplete="tel-national" value="${esc(authFields.phone)}" placeholder="20 000 000" aria-describedby="auth-phone-hint auth-phone-error" required></div><span id="auth-phone-hint" class="field-hint">النومرو متاعك ما يظهرش للناس.</span><span id="auth-phone-error" class="field-error auth-field-error" role="alert"></span></div>
        <div class="form-field"><label for="auth-password">كلمة السر</label><div class="auth-password-control"><input id="auth-password" name="password" type="password" dir="auto" autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="${signup ? 'اختار كلمة سر' : 'اكتب كلمة السر'}" ${signup ? 'minlength="8"' : ''} aria-describedby="${signup ? 'auth-password-hint ' : ''}auth-password-error" required><button type="button" class="auth-password-toggle" data-auth-action="toggle-password" aria-controls="auth-password" aria-pressed="false" aria-label="نوري كلمة السر">${icon('eye')}</button></div>${signup ? '<span id="auth-password-hint" class="field-hint">8 حروف ولا أكثر. تنجم تزيد أرقام ورموز.</span>' : '<button class="text-button auth-forgot" type="button" data-auth-action="forgot">نسيت كلمة السر؟</button>'}<span id="auth-password-error" class="field-error auth-field-error" role="alert"></span></div>
        <p id="auth-submit-error" class="auth-submit-error" role="alert" hidden></p>
        <button class="btn primary full auth-submit" type="submit">${signup ? 'نعمل حساب' : 'ندخل'}</button>
        <p class="auth-demo-note">${icon('info')}<span>واجهة تجريبية. استعمل معطيات وهمية.</span></p>
      </form>
      <p class="auth-switch">${signup ? 'عندك حساب؟' : 'ما عندكش حساب؟'} <button class="text-button" type="button" data-auth-action="switch" data-auth-mode="${signup ? 'login' : 'signup'}">${signup ? 'ادخل لحسابك' : 'اعمل حساب'}</button></p>
      <button class="btn ghost full auth-guest-button" type="button" data-auth-action="back">${returnLabel}</button>
    </div>
  </section>`;
  if (authUI.busy) setAuthBusy(true);
}

function authEntryActions(returnRoute = 'profile') {
  return `<div class="auth-entry-actions"><button class="btn primary full" data-auth-action="start" data-auth-mode="login" data-auth-return="${returnRoute}">ندخل لحسابي</button><button class="btn secondary full" data-auth-action="start" data-auth-mode="signup" data-auth-return="${returnRoute}">نعمل حساب</button></div>`;
}

function authBenefits() {
  return `<ul class="auth-benefits"><li>${icon('activity')}<span>تابع طلباتك ومعاوناتك</span></li><li>${icon('message-circle')}<span>ارجع لرسايلك وقت ما تحب</span></li><li>${icon('check-circle')}<span>كمّل من وين وقفت</span></li></ul>`;
}

function renderGuestProfile() {
  app.innerHTML = `<section class="page-view guest-profile-view"><div class="guest-account-container"><div class="page-heading"><h1>حسابي</h1><p>تنجم تتفرّج وتلوّج من غير حساب.</p></div><section class="panel guest-account-card"><span class="auth-emblem" aria-hidden="true">${icon('user')}</span><h2>معاوناتك ورسايلك، في بلاصة واحدة.</h2>${authBenefits()}${authEntryActions('profile')}<a class="btn ghost full" href="#${ui.nearbyMode === 'offers' ? 'nearby/offers' : 'nearby'}">نكمّل نتفرّج</a></section><p class="guest-account-footnote">تدخل لحسابك كي تحب تنشر ولا تتفاهم على معاونة.</p></div></section>`;
}

function renderGuestActivity() {
  preserveAuthDrafts();
  const request = requestDraftSlots.new?.draft;
  const offer = offerDraftSlots.new?.draft;
  const drafts = [];
  if (request && hasRequestDraftContent(sanitizeRequestDraft(request))) drafts.push(`<a class="guest-draft-card" href="#request/new"><span class="category-icon">${icon('pencil')}</span><span><strong>مسودّة طلب معاونة</strong><span dir="auto">${esc(request.title || 'كمّل من وين وقفت')}</span></span><span class="guest-draft-action">نكمّل</span></a>`);
  if (offer && offerDraftHasContent(sanitizeOfferFormDraft(offer))) drafts.push(`<a class="guest-draft-card" href="#offer/new"><span class="category-icon">${icon('hand-helping')}</span><span><strong>مسودّة معاونة متوفّرة</strong><span dir="auto">${esc(offer.title || 'كمّل من وين وقفت')}</span></span><span class="guest-draft-action">نكمّل</span></a>`);
  app.innerHTML = `<section class="page-view guest-activity-view"><div class="guest-activity-container"><div class="page-heading"><h1>نشاطي</h1><p>طلباتك ومعاوناتك، خطوة بخطوة.</p></div>${drafts.length ? `<section class="guest-drafts"><h2>مسودّاتك في المتصفّح هذا</h2><div class="guest-draft-list">${drafts.join('')}</div></section>` : ''}<section class="panel guest-account-card"><span class="auth-emblem" aria-hidden="true">${icon('activity')}</span><h2>ادخل باش تتابع معاوناتك</h2><p>تلقى طلباتك، عروضك والرسايل اللي تخصّك في نفس البلاصة.</p>${authEntryActions('activity')}<a class="btn ghost full" href="#${ui.nearbyMode === 'offers' ? 'nearby/offers' : 'nearby'}">نكمّل نتفرّج</a></section></div></section>`;
}

function normalizeAuthPhone(value) {
  let number = String(value || '').trim().replace(/[\u0660-\u0669\u06f0-\u06f9]/g, character => String(character.charCodeAt(0) - (character.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660))).replace(/[\s()-]/g, '');
  if (number.startsWith('+216')) number = number.slice(4);
  else if (number.startsWith('00216')) number = number.slice(5);
  else if (number.length === 11 && number.startsWith('216')) number = number.slice(3);
  return /^\d{8}$/.test(number) ? number : '';
}

function setAuthFieldError(field, message) {
  const input = document.getElementById(`auth-${field}`);
  const error = document.getElementById(`auth-${field}-error`);
  if (input) { if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); }
  if (error) error.textContent = message || '';
}

function setAuthBusy(busy) {
  authUI.busy = busy;
  const form = document.getElementById('auth-form');
  if (!form) return;
  form.setAttribute('aria-busy', String(busy));
  form.querySelectorAll('input,button').forEach(element => { element.disabled = busy; });
  const submit = form.querySelector('.auth-submit');
  if (submit) submit.innerHTML = busy ? `${icon('loader-circle', 'form-spinner')}نحضّرو التجربة…` : authUI.mode === 'signup' ? 'نعمل حساب' : 'ندخل';
}

function handleAuthClick(target) {
  const action = target.dataset.authAction;
  if (!action) return false;
  if (action === 'start') {
    preserveAuthDrafts();
    authContext = { reason: target.dataset.authReturn === 'activity' ? 'activity' : 'profile', returnRoute: authSafeRoute(target.dataset.authReturn) };
    authContextReady = true; writeAuthContext();
    navigate(target.dataset.authMode === 'signup' ? 'auth/signup' : 'auth/login');
  } else if (action === 'switch') {
    captureAuthFields(); clearAuthSensitiveInput();
    navigate(target.dataset.authMode === 'signup' ? 'auth/signup' : 'auth/login', { replace: true });
  } else if (action === 'back') {
    const destination = authGuestReturnRoute();
    clearAuthSensitiveInput(); navigate(destination, { replace: true });
  } else if (action === 'toggle-password') {
    const input = document.getElementById('auth-password');
    if (!input) return true;
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    syncAuthPasswordToggle(visible);
  } else if (action === 'forgot') {
    openModal('نسيت كلمة السر؟', '<p>استرجاع كلمة السر موش متاح في النسخة التجريبية هاذي.</p><p>باش تجرّب الواجهة، ارجع واستعمل معطيات وهمية. ما يتعملش حساب حقيقي.</p>', '<button class="btn primary full" data-action="close-modal">نرجع للدخول</button>');
  } else if (action === 'logout') {
    preserveAuthDrafts(); resetAuthState(); closeModal();
    navigate(ui.nearbyMode === 'offers' ? 'nearby/offers' : 'nearby');
    toast('خرجت من حساب التجربة. تنجم تكمّل تتفرّج.');
  }
  return true;
}

function handleAuthInput(event) {
  if (!event.target.closest('#auth-form')) return false;
  const field = event.target.name;
  if (field === 'phone' || field === 'name') authFields[field] = event.target.value;
  if (['phone', 'name', 'password'].includes(field)) setAuthFieldError(field, '');
  const error = document.getElementById('auth-submit-error');
  if (error) { error.hidden = true; error.textContent = ''; }
  return true;
}

function handleAuthSubmit(event) {
  if (event.target.id !== 'auth-form') return false;
  event.preventDefault();
  if (authUI.busy) return true;
  const form = event.target, signup = authUI.mode === 'signup';
  const name = signup ? form.elements.name.value.trim() : '';
  const phone = normalizeAuthPhone(form.elements.phone.value);
  const errors = {};
  if (signup && (name.length < 2 || name.length > 28)) errors.name = 'اكتب اسم بين حرفين و28 حرف.';
  if (!phone) errors.phone = 'اكتب نومرو تونسي فيه 8 أرقام.';
  if (!form.elements.password.value) errors.password = 'اكتب كلمة السر باش تكمّل.';
  else if (signup && form.elements.password.value.length < 8) errors.password = 'اختار كلمة سر فيها 8 حروف ولا أكثر.';
  for (const field of ['name', 'phone', 'password']) setAuthFieldError(field, errors[field]);
  if (Object.keys(errors).length) {
    document.getElementById(`auth-${Object.keys(errors)[0]}`)?.focus();
    return true;
  }
  if (demo.offline) {
    const error = document.getElementById('auth-submit-error');
    error.hidden = false; error.textContent = 'الاتصال مقطوع. جرّب مرّة أخرى كي يرجع.';
    return true;
  }
  form.elements.phone.value = phone;
  authFields.phone = phone;
  clearAuthSensitiveInput();
  setAuthBusy(true);
  const token = ++authSubmitToken, destination = authSafeRoute(authContext.returnRoute);
  authSubmitTimer = setTimeout(() => {
    if (token !== authSubmitToken || !['auth/login', 'auth/signup'].includes(route())) return;
    authSubmitTimer = null;
    authSignedIn = true;
    try { sessionStorage.setItem(AUTH_SESSION_STORE, 'true'); } catch { /* The demo session remains in memory. */ }
    if (signup) {
      state.profile.nickname = name;
      for (const record of [...state.requests, ...state.offers]) if (record.owner === 'me') { record.nickname = name; record.initials = name.slice(0, 2).toUpperCase(); }
      save();
    }
    authUI.busy = false;
    navigate(destination, { replace: true });
    toast('دخلت لنسخة التجربة. تنجم تكمّل من وين وقفت.');
  }, 350);
  return true;
}
