/* ---------- Scroll progress bar ---------- */
window.addEventListener('scroll', () => {
  const h = document.documentElement;
  const pct = h.scrollTop / (h.scrollHeight - h.clientHeight) * 100;
  const bar = document.getElementById('progressBar');
  if (bar) bar.style.width = pct + '%';
});

/* ---------- Dark Mode ---------- */
(function initTheme() {
  let saved;
  try { saved = localStorage.getItem('egiu_theme'); } catch {}
  if (saved === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
})();

function toggleTheme() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'light' : 'dark');
  try { localStorage.setItem('egiu_theme', isDark ? 'light' : 'dark'); } catch {}
  const btn = document.getElementById('themeBtn');
  if (btn) btn.textContent = isDark ? '🌙' : '☀️';
}

/* Set initial icon */
document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('themeBtn');
  if (btn) {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    btn.textContent = isDark ? '☀️' : '🌙';
    btn.addEventListener('click', toggleTheme);
  }
});

/* ---------- Smart answer normalisation ---------- */
const CONTRACTIONS = [
  [/\b(that|what|who|where|when|why|here)'s\b/g, '$1 is'], [/\bshan't\b/g,'shall not'],
  [/\bi'm\b/g,'i am'],[/\byou're\b/g,'you are'],[/\bwe're\b/g,'we are'],
  [/\bthey're\b/g,'they are'],[/\bhe's\b/g,'he is'],[/\bshe's\b/g,'she is'],
  [/\bit's\b/g,'it is'],[/\bthere's\b/g,'there is'],[/\blet's\b/g,'let us'],
  [/\bisn't\b/g,'is not'],[/\baren't\b/g,'are not'],[/\bwasn't\b/g,'was not'],
  [/\bweren't\b/g,'were not'],[/\bdon't\b/g,'do not'],[/\bdoesn't\b/g,'does not'],
  [/\bdidn't\b/g,'did not'],[/\bhaven't\b/g,'have not'],[/\bhasn't\b/g,'has not'],
  [/\bhadn't\b/g,'had not'],[/\bcan't\b/g,'can not'],[/\bcannot\b/g,'can not'],
  [/\bwon't\b/g,'will not'],[/\bwouldn't\b/g,'would not'],[/\bshouldn't\b/g,'should not'],
  [/\bmustn't\b/g,'must not'],[/\bneedn't\b/g,'need not'],[/\bmightn't\b/g,'might not'],
  [/\b'd\b/g,' would'],[/\b'll\b/g,' will'],[/\b've\b/g,' have'],[/\b're\b/g,' are'],
];
function normalize(str) {
  if (!str) return '';
  let s = str.toString().toLowerCase();
  s = s.replace(/[\u2018\u2019\u02BC]/g, "'");
  CONTRACTIONS.forEach(([re, rep]) => { s = s.replace(re, rep); });
  s = s.replace(/[.,!?;:"()\[\]{}\u2013\u2014]/g, ' ');
  s = s.replace(/'/g, '');
  return s.replace(/\s+/g, ' ').trim();
}


// Each answer and passed exercise has a stable field name within its unit.
const exercises = [...document.querySelectorAll('.exercise')];
const practice = exercises.map((ex, index) => {
  const fields = [...ex.querySelectorAll('input[data-answer], select[data-answer]')]
    .filter(field => !field.readOnly && !field.disabled);
  const key = 'ex' + (index + 1);
  let row = ex.querySelector('[onclick^="checkExercise"]')?.parentElement;
  if (!row) {
    row = document.createElement('div');
    row.className = 'btn-row';
    ex.append(row);
  }
  function button(label, handler, existing) {
    const btn = existing || document.createElement('button');
    btn.type = 'button';
    if (!existing) {
      btn.className = 'btn murphy-practice-button';
      row.append(btn);
    }
    btn.textContent = label;
    btn.onclick = handler;
    return btn;
  }
  let feedback = ex.querySelector('.feedback');
  if (!feedback) {
    feedback = document.createElement('div');
    feedback.className = 'feedback';
    ex.append(feedback);
  }
  feedback.setAttribute('role', 'status');
  let passed = false;
  let checked = false;
  function save(patch) {
    window.dispatchEvent(new CustomEvent('murphy-edit', {detail: patch}));
  }
  function fieldKey(i) { return key + 'answer' + (i + 1); }
  function announce(message, good = false) {
    feedback.classList.remove('good', 'bad');
    feedback.classList.add('show', good ? 'good' : 'bad');
    feedback.textContent = message;
  }
  function clearFeedback() {
    feedback.classList.remove('show');
    retry.hidden = true;
    checked = false;
  }
  function grade() {
    let correct = 0;
    fields.forEach(field => {
      const answer = normalize(field.value);
      const ok = Boolean(answer) && field.dataset.answer.split('|').some(a => normalize(a) === answer);
      field.classList.toggle('correct', ok);
      field.classList.toggle('wrong', !ok);
      if (ok) correct++;
    });
    const perfect = fields.length > 0 && correct === fields.length;
    announce(perfect ? 'All ' + correct + ' correct.' : correct + ' of ' + fields.length + ' correct.', perfect);
    retry.hidden = perfect;
    checked = true;
    return perfect;
  }
  button('Check answers', () => {
    const perfect = grade();
    const patch = {[key + 'checked']: true};
    if (perfect) patch[key + 'passed'] = true;
    save(patch);
  }, ex.querySelector('[onclick^="checkExercise"]'));
  const answerKey = document.createElement('p');
  answerKey.className = 'murphy-answer-key';
  answerKey.hidden = true;
  answerKey.textContent = fields.map((field, i) => (i + 1) + '. ' + field.dataset.answer.split('|')[0]).join('   ·   ');
  row.after(answerKey);
  const reveal = button('Show answers', () => {
    answerKey.hidden = !answerKey.hidden;
    reveal.textContent = answerKey.hidden ? 'Show answers' : 'Hide answers';
    reveal.setAttribute('aria-expanded', String(!answerKey.hidden));
  }, ex.querySelector('[onclick^="showAnswers"]'));
  function clear(onlyMissed) {
    const patch = {[key + 'checked']: false};
    const targets = fields.filter(field => !onlyMissed || field.classList.contains('wrong'));
    for (const field of targets) {
      field.value = '';
      field.classList.remove('wrong', 'correct');
      patch[fieldKey(fields.indexOf(field))] = '';
    }
    answerKey.hidden = true;
    reveal.textContent = 'Show answers';
    reveal.setAttribute('aria-expanded', 'false');
    clearFeedback();
    save(patch);
    targets[0]?.focus();
  }
  button('Reset exercise', () => clear(false), ex.querySelector('[onclick^="resetExercise"]'));
  const retry = button('Retry missed answers', () => clear(true));
  retry.hidden = true;
  button('Hint', () => {
    const field = fields.find(f => !f.value.trim() || f.classList.contains('wrong'));
    if (!field) { announce('Check your answers to find a question to practise.', true); return; }
    const words = field.dataset.answer.split('|')[0].trim().split(/\s+/);
    announce('Answer ' + (fields.indexOf(field) + 1) + ' starts with “' + words[0][0] + '” and has ' + words.length + (words.length === 1 ? ' word.' : ' words.'), true);
    field.focus();
  });
  fields.forEach((field, i) => {
    if (!field.getAttribute('aria-label') && !field.labels?.length) field.setAttribute('aria-label', 'Exercise ' + (index + 1) + ', answer ' + (i + 1));
    field.addEventListener(field.tagName === 'SELECT' ? 'change' : 'input', () => {
      field.classList.remove('correct', 'wrong');
      save({[fieldKey(i)]: field.value, [key + 'checked']: false});
    });
  });
  ex.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      row.querySelector('button')?.click();
    }
  });
  return {
    continueHere() {
      if (passed) return false;
      const target = fields.find(field => !field.value.trim() || field.classList.contains('wrong')) || fields[0];
      target?.focus();
      return Boolean(target);
    },
    apply(data) {
      let changed = false;
      fields.forEach((field, i) => {
        const value = data[fieldKey(i)] ?? '';
        if (field.value !== value) {
          field.value = value;
          field.classList.remove('correct', 'wrong');
          changed = true;
        }
      });
      if (data[key + 'checked'] && (!checked || changed)) grade();
      else if (!data[key + 'checked'] && checked) clearFeedback();
      passed = Boolean(data[key + 'passed']);
      return passed;
    }
  };
});

window.applyMurphyUnit = data => {
  const count = practice.filter(ex => ex.apply(data)).length;
  const complete = count > 0 && count === practice.length;
  document.getElementById('completionBanner')?.classList.toggle('show', complete);
  return {count, total: practice.length, complete};
};
window.continueMurphyPractice = () => practice.some(ex => ex.continueHere());

// Some editions use a custom disclosure instead of a native details element.
document.querySelectorAll('.reveal-head').forEach(head => {
  const panel = head.nextElementSibling;
  if (!panel) return;
  panel.hidden = true;
  head.removeAttribute('onclick');
  head.tabIndex = 0;
  head.setAttribute('role', 'button');
  head.setAttribute('aria-expanded', 'false');
  head.onclick = () => {
    panel.hidden = !panel.hidden;
    head.setAttribute('aria-expanded', String(!panel.hidden));
  };
  head.onkeydown = e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); head.click(); }
  };
});
