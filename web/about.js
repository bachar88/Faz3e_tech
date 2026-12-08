'use strict';

/* Frontend-only About page. */

const ABOUT_TEAM = [
  { initials: 'HK', name: 'Hamed Khalifa' },
  { initials: 'AM', name: 'Ahmed Yassine Mehrez' },
  { initials: 'AE', name: 'Ahmed Elbehi' },
  { initials: 'AA', name: 'Aziz Abbassi' },
  { initials: 'BH', name: 'Bachar Hmissi' }
];

const ABOUT_VALUES = [
  { icon: 'shield-check', title: 'الخصوصية قبل كل شي', text: 'اسم مستعار، بلاصة بالتقريب، و نقطة تلاقي تتشارك كان بعد ما تتأكّد المعاونة.' },
  { icon: 'message-circle', title: 'كلام الناس، بلغة الناس', text: 'الواجهة بالدارجة التونسية، باش كل واحد ينجم يستعملها من غير شرح.' },
  { icon: 'hand-helping', title: 'معاونة بلا فلوس', text: 'فزعة ماهياش منصة بيع. واحد يعاون واحد، و اللي تعطيه هو وقتك و حاجتك.' }
];

function renderAbout() {
  app.innerHTML = `${demo.offline ? offlineNotice() : ''}<section class="page-view about-view">
    <div class="about-hero">
      <span class="about-emblem">${icon('hand-helping')}</span>
      <span class="eyebrow">شكون أحنا</span>
      <h1>حكايتنا باختصار.</h1>
      <p class="about-lead">فزعة بدات من سؤال بسيط: علاش المعاونة ماهياش مجمّعة في بلاصة وحدة، الناس فيها تعرض و تلقى الفزعة بسهولة و بلا وسيط؟</p>
      <div class="about-tags"><span class="about-tag">${icon('building-2')}INSAT</span><span class="about-tag">${icon('zap')}هاكاثون ENISO</span><span class="about-tag">${icon('hand-helping')}مع بعضنا تونس خير</span></div>
    </div>
    <div class="content-grid">
      <div class="main-column">
        <div class="panel">
          <div class="section-title"><h2>شكون أحنا</h2></div>
          <p>خمسة طلبة مهندسين من INSAT. جاتنا الفكرة من المعاونة اللي شفناها بين الناس، و حبّينا نخلّيوها أسهل.</p>
          <ul class="team-list about-team">${ABOUT_TEAM.map(member => `<li class="team-member"><span class="team-avatar" dir="ltr">${member.initials}</span><span class="team-copy"><strong dir="ltr">${member.name}</strong><small>طالب مهندس · INSAT</small></span></li>`).join('')}</ul>
        </div>
        <div class="panel">
          <div class="section-title"><h2>علاش نعملو في هذا</h2><p>الهاكاثون كان البداية.</p></div>
          <p>شاركنا بفزعة في هاكاثون INNOVATE FOR SOCIETY V8 في ENISO. المعاونة في تونس موجودة أصلا، أما الربط ضعيف و برشا ناس تحشم تطلب. فزعة تحلّ الباب هذا: طلب واضح، بلغة بسيطة، و بلاصة وحدة.</p>
        </div>
        <div class="panel">
          <div class="section-title"><h2>شنوة نؤمنو بيه</h2><p>ثلاثة حوايج ما نتنازلو عليهم.</p></div>
          <div class="about-values">${ABOUT_VALUES.map(value => `<div class="about-value"><span class="about-value-icon">${icon(value.icon)}</span><div><h3>${value.title}</h3><p>${value.text}</p></div></div>`).join('')}</div>
        </div>
        <div class="panel about-note">
          <span class="about-note-icon">${icon('info')}</span>
          <div><h2>وين نوصلو من هنا</h2><p>النسخة هاذي تجريبية: الطلبات و الناس أمثلة، و التغييرات تبقى في المتصفّح. الهدف نراجعو التجربة قبل ما نكمّلو.</p></div>
        </div>
      </div>
      <aside class="side-column">
        <div class="panel about-event">
          <span class="privacy-emblem">${icon('zap')}</span>
          <h2>INNOVATE FOR SOCIETY V8</h2>
          <p>هنا بدات فزعة، في ENISO. فكرة، فريق، و وقت قصير باش نوريو اللي المعاونة تنجم تولّي أسهل.</p>
          <span class="about-stamp" dir="ltr">ENISO</span>
        </div>
        <div class="panel">
          <h2 class="panel-heading">تحب تجرّب؟</h2>
          <p>ابدا من الطلبات اللي بحذاك، ولا اطلب معاونة إنت.</p>
          <a class="btn primary full" href="#nearby">${icon('map')}شوف الطلبات</a>
          <a class="btn secondary full" href="#request/new">${icon('plus')}نستحق معاونة</a>
        </div>
      </aside>
    </div>
  </section>`;
}
