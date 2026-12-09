'use strict';

/* The prototype drafts locally. Live mode sends typed and suggested requests through the API. */

const AI_TOPICS = [
  { words: ['عجلة', 'كريك', 'بيسكلا', 'بيسكليت', 'سلسلة', 'ميكانيك', 'كرهبة', 'طوموبيل'], category: 'transport', title: 'معاونة في التصليح' },
  { words: ['دم', 'تبرع', 'تبرّع', 'دوا', 'صيدلية', 'طبيب', 'كرسي', 'مستشفى'], category: 'medical', title: 'معاونة صحّية' },
  { words: ['قضية', 'خبز', 'ماء', 'عطار', 'عطّار', 'مارشي', 'دوّار'], category: 'essentials', title: 'قضية صغيرة للدار' },
  { words: ['باور', 'بانك', 'بطارية', 'كهربا', 'شاحن', 'ضو', 'غاز'], category: 'energy', title: 'حاجة باش نكمّل نهار' }
];

const AI_SUGGESTIONS = [
  {
    id: 'tire',
    label: 'عجلة مفرغة',
    draft: { category: 'transport', title: 'معاونة باش نبدّل عجلة مفرغة', description: 'عندي عجلة احتياطية أما ما نعرفش نبدّلها. نستحق شكون عندو كريك ولا يعرف يبدّل عجلة، قرابة نص ساعة.', urgency: 'urgent' },
    reply: 'فهمت. حضّرتلك طلب في «نقل» بالعنوان «معاونة باش نبدّل عجلة مفرغة». زيد الحومة و بلاصة التلاقي، و من بعد تثبّت و تنشر.'
  },
  {
    id: 'groceries',
    label: 'قضية لجار كبير',
    draft: { category: 'essentials', title: 'قضية صغيرة لجارنا الكبير', description: 'نلوّجو على شكون ينجم يجيب قضية صغيرة لجارنا الكبير في العمر. الطريق تاخو قرابة عشر دقايق مشي، و كل شي حاضر عند عطّار الحومة.', urgency: 'today' },
    reply: 'حاجة صغيرة أما تعمل فرق كبير. حضّرتلك طلب في «ضروريات» بالعنوان «قضية صغيرة لجارنا الكبير». تنجم تبدّل أي كلمة قبل ما تنشر.'
  },
  {
    id: 'power',
    label: 'باور بانك',
    draft: { category: 'energy', title: 'باور بانك لساعتين', description: 'بطارية تليفوني باش توفّى و نستنّى في مكالمة مهمّة. فمّا شكون يسلّفني باور بانك لساعتين؟ عندي كابل الشحن متاعي.', urgency: 'urgent' },
    reply: 'حضّرتلك طلب في «طاقة» بالعنوان «باور بانك لساعتين». ما تنساش تكتب وقتاش ترجّعو، باش اللي يعاونك يعرف.'
  },
  {
    id: 'clinic',
    label: 'نقل للطبيب',
    draft: { category: 'transport', title: 'نقل لموعد طبي', description: 'عندي موعد في الطبيب اليوم و ما عنديش كيفاش نوصل. نستحق شكون ينجم يوصّلني و يرجّعني، و نتفاهمو على الوقت.', urgency: 'urgent' },
    reply: 'حضّرتلك طلب في «نقل» بالعنوان «نقل لموعد طبي». تقدر تزيد الولاية ولا الحومة، و الوقت اللي يواتيك.'
  }
];

const AI_TALK_SAMPLE = 'السلام، نستحق شكون يعاونّي نبدّل عجلة مفرغة في وسط تونس، اليوم كان تنجم.';
let aiPendingDraft = null;

function aiDraftFromText(text) {
  const topic = AI_TOPICS.find(item => item.words.some(word => text.includes(word)));
  const category = topic ? topic.category : 'essentials';
  const title = topic ? topic.title : 'معاونة في الحومة';
  return {
    draft: { category, title, description: text, urgency: /اليوم|توا|ضروري|مستعجل|دغيا/.test(text) ? 'urgent' : 'today' },
    reply: `فهمت. حضّرتلك طلب في خانة «${CATEGORIES[category].label}» بالعنوان «${title}». من بعد تنجم تزيد الحومة و بلاصة التلاقي، و تثبّت قبل ما تنشر.`
  };
}

function aiAddMessage(role, text) {
  const list = document.getElementById('ai-messages');
  if (!list) return;
  const row = document.createElement('div');
  row.className = `ai-msg ${role}`;
  row.innerHTML = `<span class="ai-msg-avatar" aria-hidden="true">${role === 'bot' ? icon('sparkles') : esc(state.profile.nickname.slice(0, 1).toUpperCase())}</span><div class="ai-bubble" dir="auto"></div>`;
  row.querySelector('.ai-bubble').textContent = text;
  list.append(row);
  list.scrollTop = list.scrollHeight;
}

function aiEnableApply() {
  const button = document.querySelector('[data-ai="apply"]');
  if (button) button.disabled = false;
}

function aiSetMode(mode) {
  document.querySelectorAll('[data-ai-mode]').forEach(tab => {
    const on = tab.dataset.aiMode === mode;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', String(on));
  });
  document.querySelectorAll('[data-ai-panel]').forEach(panel => { panel.hidden = panel.dataset.aiPanel !== mode; });
  if (mode === 'type') document.getElementById('ai-input')?.focus({ preventScroll: true });
}

function aiTalk(button) {
  if (button.dataset.listening) return;
  button.dataset.listening = 'true';
  button.classList.add('listening');
  button.querySelector('span').textContent = 'نسمعو فيك…';
  setTimeout(() => {
    button.classList.remove('listening');
    delete button.dataset.listening;
    button.querySelector('span').textContent = 'اضغط و احكي';
    aiAddMessage('user', AI_TALK_SAMPLE);
    const found = aiDraftFromText(AI_TALK_SAMPLE);
    aiPendingDraft = found.draft;
    aiEnableApply();
    setTimeout(() => aiAddMessage('bot', found.reply), 320);
  }, 1300);
}

function aiSend() {
  const input = document.getElementById('ai-input');
  if (!input) return;
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  input.value = '';
  aiAddMessage('user', text);
  const found = aiDraftFromText(text);
  aiPendingDraft = found.draft;
  aiEnableApply();
  setTimeout(() => aiAddMessage('bot', found.reply), 450);
}

function aiApplyDraft() {
  if (!aiPendingDraft) return;
  draft = { ...newDraft(), ...aiPendingDraft };
  aiPendingDraft = null;
  draftStep = 1;
  closeModal();
  renderCreate();
  toast('عبّيتلك الطلب. ثبّت التفاصيل و كمّل.');
}

function openAssistant() {
  aiPendingDraft = null;
  openModal('مساعد فزعة', `<div class="ai-chat">
    <div class="ai-intro">
      <span class="ai-emblem">${icon('sparkles')}</span>
      <div><div class="ai-intro-title"><strong>مساعد فزعة</strong><span class="ai-beta">بيتا</span></div><p>قولّي شنوة تستحق بالدارجة، و أنا نكتبلك الطلب. إنت اللي تثبّت و تنشر.</p></div>
    </div>
    <div class="ai-modes" role="tablist" aria-label="طريقة الكلام">
      <button class="ai-mode active" type="button" role="tab" aria-selected="true" data-ai-mode="type">${icon('pencil')}نكتب</button>
      <button class="ai-mode" type="button" role="tab" aria-selected="false" data-ai-mode="talk">${icon('volume-2')}نحكي</button>
    </div>
    <div class="ai-messages" id="ai-messages" role="log" aria-live="polite" aria-label="محادثة المساعد"></div>
    <div class="ai-panel" data-ai-panel="type">
      <form id="ai-form" class="ai-composer"><label class="sr-only" for="ai-input">شنوة تستحق؟</label><textarea id="ai-input" rows="2" maxlength="240" placeholder="مثال: نستحق شكون يعاونّي نبدّل عجلة مفرغة اليوم في وسط تونس…"></textarea><button class="ai-send" type="submit" aria-label="ابعث للمساعد">${icon('send')}</button></form>
      <div class="ai-suggestions"><span class="ai-suggestions-label">ولا اختار مثال:</span>${AI_SUGGESTIONS.map(item => `<button type="button" class="ai-chip" data-ai-suggest="${item.id}">${item.label}</button>`).join('')}</div>
    </div>
    <div class="ai-panel" data-ai-panel="talk" hidden>
      <button type="button" class="ai-mic" data-ai="listen">${icon('volume-2')}<span>اضغط و احكي</span></button>
      <p class="field-hint">${icon('info')}${window.FAZ3A_CONFIG?.live ? 'احكي طلبك، و المساعد يحضّرلك مسوّدة.' : 'تجربة: نسمعو جملة مثال و نعبّيوها ليك.'}</p>
    </div>
    <p class="ai-disclaimer">${icon('lock')}${window.FAZ3A_CONFIG?.live ? 'كلامك يتبعث لمزوّد الذكاء الاصطناعي باش يحضّر المسوّدة. إنت اللي تثبّت و تنشر.' : 'المساعد ما ينشرش الطلب وحدو، و ما يبعثش معلوماتك لأي جهة.'}</p>
  </div>`, `<button class="btn secondary" data-action="close-modal">نرجع</button><button class="btn primary" data-ai="apply" disabled>${icon('check')}عبّي الطلب بيا</button>`, 'ai-sheet');
  aiAddMessage('bot', 'أهلا! أنا مساعد فزعة. قلّي شنوة صار و شنوة تستحق، و أنا نجهّزلك الطلب في ثواني.');
}

document.addEventListener('click', event => {
  const trigger = event.target.closest('[data-ai-mode], [data-ai-suggest], [data-ai]');
  if (!trigger) return;
  if (trigger.dataset.aiMode) { aiSetMode(trigger.dataset.aiMode); return; }
  if (trigger.dataset.aiSuggest) {
    const item = AI_SUGGESTIONS.find(entry => entry.id === trigger.dataset.aiSuggest);
    if (!item) return;
    if (window.FAZ3A_CONFIG?.live) { aiSend(item.draft.description); return; }
    aiAddMessage('user', item.label);
    aiPendingDraft = { ...item.draft };
    aiEnableApply();
    setTimeout(() => aiAddMessage('bot', item.reply), 380);
    return;
  }
  if (trigger.dataset.ai === 'listen') aiTalk(trigger);
  else if (trigger.dataset.ai === 'apply') aiApplyDraft();
});

document.addEventListener('submit', event => {
  if (event.target.id !== 'ai-form') return;
  event.preventDefault();
  aiSend();
});
