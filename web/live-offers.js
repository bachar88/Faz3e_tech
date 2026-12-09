'use strict';

// Adapt the established offer screens to the persistent API in live mode.
if (window.FAZ3A_CONFIG?.live) {
  const publicOffers = new Map();
  const activityOffers = new Map();
  let publicLoadedAt = 0;
  let publicPlace = '';
  let activityLoadedAt = 0;
  let publicLoading = null;
  let activityLoading = null;

  async function offerCall(method, path, body) {
    let response;
    try { response = await fetch(`/api/offers${path}`, {
      method, credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(method === 'GET' ? {} : { 'X-Faz3a': '1', 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    }); } catch { throw new Error('الاتصال مقطوع. عاود كي يرجع.'); }
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error?.message || ({
      request_taken: 'المعاونة هاذي تحجزت. شوف معاونة أخرى.',
      already_rated: 'التقييم هذا تحفّظ قبل.',
      not_allowed: 'الخطوة هاذي ما عادش ممكنة توا.'
    })[result?.error?.code] || 'صار مشكل. عاود جرّب.');
    return result;
  }

  function recordFromOffer(view, historical = false) {
    const x = view.exchange;
    const owner = view.mine ? 'me' : 'neighbor';
    const status = x?.status === 'completed' ? 'completed'
      : x?.status === 'reserved' ? 'reserved'
      : ['declined', 'withdrawn', 'cancelled'].includes(x?.status) ? x.status
      : view.status === 'available' && Date.parse(view.expires_at) <= Date.now() ? 'expired'
      : view.status;
    const name = view.owner_nickname || 'جار';
    return {
      id: historical && x ? x.id : view.id, sourceOfferId: view.id,
      exchangeId: x?.id || null, archived: historical,
      kind: view.kind, category: view.category, title: view.title, description: view.description,
      area: view.area_label, coordinates: [view.private_lat ?? view.lat, view.private_lon ?? view.lon], meeting: view.meeting || '',
      condition: view.condition, availability: view.availability, photo: view.photo,
      expiresAt: Date.parse(view.expires_at), createdAt: Date.parse(view.created_at), updatedAt: Date.parse(x?.updated_at || view.updated_at),
      owner, nickname: name, initials: name.slice(0, 2).toUpperCase(), official: false, status,
      interest: x ? { id: x.id, actor: x.mine ? 'me' : 'neighbor', nickname: x.recipient_nickname, note: x.note, status: x.status === 'reserved' ? 'accepted' : x.status } : null,
      completionRequested: Boolean(x?.completion_requested), rating: x?.my_rating || 0,
      messages: (x?.messages || []).map(message => ({ id: String(message.id), from: message.sender_id === view.owner_id ? (view.mine ? 'me' : 'them') : (x.mine ? 'me' : 'them'), text: message.body, time: new Date(message.created_at).toLocaleTimeString('ar-TN', { hour: '2-digit', minute: '2-digit' }), delivery: 'sent', read: true })),
      draftMessage: '', confirmedCounted: true
    };
  }

  function rebuildOfferState() {
    const current = new Map(publicOffers);
    const history = [];
    for (const view of activityOffers.values()) {
      if (view.status !== 'available') current.delete(view.id);
      const x = view.exchange;
      const closed = x && ['completed', 'declined', 'withdrawn', 'cancelled'].includes(x.status);
      if (closed) history.push(recordFromOffer(view, true));
      else current.set(view.id, recordFromOffer(view));
      if (view.mine && view.status === 'available' && closed && !current.has(view.id)) current.set(view.id, recordFromOffer({ ...view, exchange: null }));
    }
    state.offers = [...current.values()];
    state.offerHistory = history;
    updateNavigation();
  }

  async function loadPublic(force = false) {
    if (publicLoading) return publicLoading;
    const [lat, lon] = AREAS[ui.area] || CENTER;
    const place = `${lat},${lon},${ui.radius}`;
    if (!force && place === publicPlace && Date.now() - publicLoadedAt < 12000) return;
    publicLoading = offerCall('GET', `?lat=${lat}&lon=${lon}&radius_km=${ui.radius}`).then(list => {
      publicOffers.clear();
      for (const view of list) publicOffers.set(view.id, recordFromOffer(view));
      publicPlace = place;
      publicLoadedAt = Date.now();
      offerBrowse.state = 'normal';
      rebuildOfferState();
      if (route() === 'nearby/offers') renderOfferResults();
    }).catch(error => {
      offerBrowse.state = 'error';
      if (route() === 'nearby/offers') renderOfferResults();
      throw error;
    }).finally(() => { publicLoading = null; });
    return publicLoading;
  }

  async function loadActivity(force = false) {
    if (!isSignedIn()) { activityOffers.clear(); rebuildOfferState(); return; }
    if (activityLoading) return activityLoading;
    if (!force && Date.now() - activityLoadedAt < 8000) return;
    activityLoading = offerCall('GET', '/activity').then(list => {
      activityOffers.clear();
      for (const view of list) activityOffers.set(view.exchange?.id || view.id, view);
      activityLoadedAt = Date.now();
      rebuildOfferState();
      if (route() === 'activity') renderActivityBase();
    }).finally(() => { activityLoading = null; });
    return activityLoading;
  }

  async function loadDetail(id, exchange = false) {
    try {
      const view = await offerCall('GET', exchange ? `/exchanges/${id}` : `/${id}`);
      if (view.exchange) activityOffers.set(view.exchange.id, view);
      else if (view.mine) activityOffers.set(view.id, view);
      if (view.status === 'available' && Date.parse(view.expires_at) > Date.now()) publicOffers.set(view.id, recordFromOffer(view));
      else publicOffers.delete(view.id);
      rebuildOfferState();
      return view;
    } catch (error) { toast(error.message); return null; }
  }

  const renderOffersBase = renderOffers;
  renderOffers = function liveRenderOffers() {
    if (!publicLoadedAt) offerBrowse.state = 'loading';
    renderOffersBase();
    loadPublic().catch(() => {});
    loadActivity().catch(() => {});
  };

  const renderActivityBase = renderActivity;
  renderActivity = function liveRenderOfferActivity() {
    renderActivityBase();
    loadActivity().catch(() => {});
  };

  const renderOfferDetailBase = renderOfferDetail;
  renderOfferDetail = function liveRenderOfferDetail(id) {
    if (!findOffer(id)) { app.innerHTML = `<section class="page-view"><div class="panel empty-state" role="status">${icon('loader-circle')}نحمّلو المعاونة…</div></section>`; loadDetail(id).then(view => { if (view && route() === `offer/${id}`) renderOfferDetailBase(id); }); return; }
    renderOfferDetailBase(id);
    if (!activityOffers.has(id) && !publicOffers.has(id)) loadDetail(id).then(view => { if (view && route() === `offer/${id}`) renderOfferDetailBase(id); });
  };

  const renderOfferActiveBase = renderOfferActive;
  offerFlowDemoControls = () => '';
  renderOfferActive = function liveRenderOfferActive(id) {
    const archived = state.offerHistory.find(item => item.sourceOfferId === id);
    if (!findOffer(id) && archived) { navigate(`offer/active/${archived.id}`, { replace: true }); return; }
    if (!findOffer(id)) { app.innerHTML = `<section class="page-view"><div class="panel empty-state" role="status">${icon('loader-circle')}نحمّلو المعاونة…</div></section>`; loadDetail(id, !publicOffers.has(id) && !activityOffers.has(id)).then(view => { if (view && route() === `offer/active/${id}`) renderOfferActiveBase(id); }); return; }
    renderOfferActiveBase(id);
  };

  const renderOfferCreateBase = renderOfferCreate;
  renderOfferCreate = function liveRenderOfferCreate(id) {
    if (id && !findOffer(id)) { app.innerHTML = `<section class="page-view"><div class="panel empty-state" role="status">${icon('loader-circle')}نحمّلو العرض…</div></section>`; loadDetail(id).then(view => { if (view && route() === `offer/edit/${id}`) renderOfferCreate(id); }); return; }
    renderOfferCreateBase(id);
    const expiry = document.getElementById('offer-expires');
    if (expiry) expiry.max = offerFormDateValue(Date.now() + 30 * 86400000);
  };

  const offerFormErrorsBase = offerFormErrors;
  offerFormErrors = function liveOfferFormErrors(step) {
    const errors = offerFormErrorsBase(step);
    if (step === 2 && offerFormDraft.expiresAt > Date.now() + 30 * 86400000) errors.expiresAt = 'اختار وقت في الشهر الجاي.';
    return errors;
  };

  advanceOfferForm = async function liveAdvanceOfferForm() {
    if (offerFormUI.submitting || offerFormUI.photoBusy) return;
    for (const step of offerFormStep === 3 ? [1, 2] : [offerFormStep]) {
      const errors = offerFormErrors(step);
      if (Object.keys(errors).length) { offerFormStep = step; offerFormUI.errors = errors; renderOfferCreate(); focusOfferFormError(); return; }
    }
    offerFormUI.errors = {};
    if (offerFormStep < 3) { offerFormStep++; persistOfferFormDraft(); renderOfferCreate(); focusOfferFormHeading(); return; }
    persistOfferFormDraft();
    if (!requireAuth('publish-offer', route())) return;
    const value = structuredClone(offerFormDraft);
    const context = { ...offerFormContext };
    const [lat, lon] = value.coordinates;
    offerFormUI.submitting = true; offerFormUI.publishError = ''; renderOfferCreate();
    try {
      const view = await offerCall(context.editId ? 'PATCH' : 'POST', context.editId ? `/${context.editId}` : '', {
        kind: value.kind, category: value.category, title: value.title.trim(), description: value.description.trim(),
        area_label: value.area, lat, lon, meeting: value.meeting.trim(), condition: value.condition,
        availability: value.kind === 'time' ? value.availability.trim() : '', photo: value.kind === 'give' ? value.photo : '',
        expires_at: new Date(value.expiresAt).toISOString()
      });
      activityOffers.set(view.id, view);
      if (view.status === 'available') publicOffers.set(view.id, recordFromOffer(view));
      rebuildOfferState();
      delete offerDraftSlots[context.key]; writeOfferDraftSlots();
      offerFormContext = { key: null, editId: null }; offerFormDraft = freshOfferFormDraft(); offerFormStep = 1;
      offerFormUI.submitting = false;
      navigate(`offer/active/${view.id}`);
      toast(context.editId ? 'تغييرات العرض تحفّظت.' : 'المعاونة تنشرت. تلقاها زادة في نشاطي.');
    } catch (error) {
      offerFormUI.submitting = false; offerFormUI.publishError = error.message;
      if (offerFormRouteMatches(context)) renderOfferCreate(); else toast(error.message);
    }
  };

  async function changeOffer(offer, action, body) {
    try {
    const path = ['close', 'renew'].includes(action) ? `/${offer.sourceOfferId}/${action}` : `/exchanges/${offer.exchangeId}/actions/${action}`;
      const view = await offerCall('POST', path, body || {});
      await loadActivity(true);
      await loadDetail(view.id);
      if (['decline', 'withdraw', 'cancel', 'complete'].includes(action)) navigate(`offer/active/${offer.exchangeId}`);
      else if (route().startsWith('offer/')) render();
      toast('التغيير تحفّظ.');
    } catch (error) { toast(error.message); }
  }

  handleOfferFlowClick = function liveOfferAction(target) {
    const action = target.dataset.offerAction;
    if (!action) return false;
    const offer = findOffer(target.dataset.offerId);
    if (!offer) return true;
    if (action === 'interest') { offerFlowInterest(offer); return true; }
    if (action === 'rating') {
      offerFlowRating = Number(target.dataset.offerRating);
      modalRoot.querySelectorAll('[data-offer-rating]').forEach(el => { const chosen = Number(el.dataset.offerRating); el.classList.toggle('selected', chosen <= offerFlowRating); el.setAttribute('aria-pressed', String(chosen === offerFlowRating)); });
      return true;
    }
    if (action === 'rate') { showOfferRating(offer); return true; }
    if (action === 'skip-rating') { closeModal(); return true; }
    if (action === 'save-rating') {
      if (offerFlowRating < 1 || offerFlowRating > 5) { document.getElementById('offer-rating-error').textContent = 'اختار عدد النجوم.'; return true; }
      offerCall('POST', `/exchanges/${offer.exchangeId}/rating`, { stars: offerFlowRating, comment: document.getElementById('offer-rating-comment')?.value.trim() || null }).then(() => { closeModal(); return loadActivity(true); }).then(() => { render(); toast('التقييم تحفّظ.'); }).catch(error => toast(error.message));
      return true;
    }
    if (action === 'meeting') { showOfferMeeting(offer); return true; }
    if (action === 'open-chat') { document.getElementById('offer-message-input')?.focus(); return true; }
    if (action === 'quick-message') { sendLiveOfferMessage(offer, target.dataset.offerText); return true; }
    const transitions = { accept: 'accept', decline: 'decline', handover: 'handover', complete: 'complete', 'withdraw-interest': 'withdraw', 'cancel-arrangement': 'cancel', 'close-offer': 'close', renew: 'renew' };
    if (transitions[action]) { changeOffer(offer, transitions[action]); return true; }
    return true;
  };

  async function sendLiveOfferMessage(offer, text) {
    const body = String(text || '').trim();
    if (!body || !offer.exchangeId) return;
    try {
      await offerCall('POST', `/exchanges/${offer.exchangeId}/messages`, { body });
      await loadDetail(offer.sourceOfferId);
      if (route() === `offer/active/${offer.id}`) renderOfferActive(offer.id);
    } catch (error) { toast(error.message); }
  }

  handleOfferFlowSubmit = function liveOfferSubmit(event) {
    if (event.target.id === 'offer-interest-form') {
      event.preventDefault();
      const offer = findOffer(event.target.dataset.offerId);
      if (!offer) return true;
      offerCall('POST', `/${offer.sourceOfferId}/interest`, { note: String(new FormData(event.target).get('note') || '').trim() }).then(async view => {
        closeModal(); activityOffers.set(view.exchange.id, view); rebuildOfferState(); await loadActivity(true);
        navigate(`offer/active/${view.id}`); toast('طلبك وصل. تستنّى في التأكيد.');
      }).catch(error => { const label = document.getElementById('offer-interest-error'); if (label) label.textContent = error.message; });
      return true;
    }
    if (event.target.id === 'offer-message-form') {
      event.preventDefault();
      const offer = findOffer(event.target.dataset.offerId);
      if (offer) sendLiveOfferMessage(offer, new FormData(event.target).get('message'));
      return true;
    }
    return false;
  };

  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    const current = route();
    if (current === 'nearby/offers') loadPublic(true).catch(() => {});
    if (current === 'activity' || current.startsWith('offer/')) loadActivity(true).then(() => {
      if (current.startsWith('offer/active/') && route() === current) renderOfferActive(current.slice(13));
    }).catch(() => {});
    if (current === 'profile' && isSignedIn()) fetch('/api/me', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(me => {
      if (!me) return;
      if (state.profile.ratingCount !== me.rating_count || state.profile.rating !== me.rating) {
        state.profile.ratingCount = me.rating_count; state.profile.rating = me.rating; state.profile.confirmed = me.confirmed_helps; state.profile.trustLevel = me.trust_level;
        if (route() === 'profile') renderProfile();
      }
    }).catch(() => {});
  }, 10000);
}
