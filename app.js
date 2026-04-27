/* ================================================================
   Calledit — Tool client logic (Sharpen)
   ================================================================ */

const $ = (id) => document.getElementById(id);

// Session ID (anonymous, persists in localStorage)
const SESSION_KEY = 'calledit_session';
const sessionId = (() => {
  let s = localStorage.getItem(SESSION_KEY);
  if (!s) {
    s = 'sess_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    localStorage.setItem(SESSION_KEY, s);
  }
  return s;
})();

// Confidence labels
const CONF_LABELS = {
  1: 'Wild guess',
  2: 'Gut feeling',
  3: 'Decent hunch',
  4: 'Pretty sure',
  5: 'Lock it in'
};

let currentConfidence = 3;
let lastResult = null;

// ----- Confidence stars -----
$('confStars').addEventListener('click', (e) => {
  const btn = e.target.closest('.star');
  if (!btn) return;
  currentConfidence = parseInt(btn.dataset.conf, 10);
  document.querySelectorAll('.star').forEach((s) => {
    s.classList.toggle('active', parseInt(s.dataset.conf, 10) <= currentConfidence);
  });
  $('confLabel').textContent = CONF_LABELS[currentConfidence];
});

// ----- Char count -----
$('predictionInput').addEventListener('input', (e) => {
  $('charCount').textContent = e.target.value.length;
});

// ----- Set default resolution date (90 days out) -----
(function setDefaultDate() {
  const d = new Date();
  d.setDate(d.getDate() + 90);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  $('resolutionDate').value = `${yyyy}-${mm}-${dd}`;
  // Set min to tomorrow
  const today = new Date();
  today.setDate(today.getDate() + 1);
  $('resolutionDate').min = today.toISOString().split('T')[0];
})();

// ----- Examples -----
document.querySelectorAll('.example-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('predictionInput').value = btn.dataset.text;
    $('charCount').textContent = btn.dataset.text.length;
    $('categorySelect').value = btn.dataset.cat;
    $('predictionInput').focus();
    $('predictionInput').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
});

// ----- Tier helper -----
function getTier(score) {
  if (score >= 92) return { label: 'Receipts 🧾', cls: 'feed-tier-receipts', tier: 'Receipts' };
  if (score >= 80) return { label: 'Sharp 🎯', cls: 'feed-tier-sharp', tier: 'Sharp' };
  if (score >= 60) return { label: 'Solid ✓', cls: 'feed-tier-solid', tier: 'Solid' };
  if (score >= 40) return { label: 'Soft 🌫', cls: 'feed-tier-soft', tier: 'Soft' };
  return { label: 'Weasel 🐍', cls: 'feed-tier-weasel', tier: 'Weasel' };
}

function getXP(score, confidence) {
  // Higher specificity x confidence = more XP. Min 5, max 100.
  return Math.max(5, Math.round((score / 100) * 60 + confidence * 8));
}

function relativeTime(iso) {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diff = Math.max(0, (now - then) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  if (diff < 86400 * 7) return Math.floor(diff / 86400) + 'd ago';
  return new Date(iso).toLocaleDateString();
}

// ----- Score button -----
$('scoreBtn').addEventListener('click', async () => {
  const text = $('predictionInput').value.trim();
  if (!text) {
    $('predictionInput').focus();
    return;
  }
  if (text.length < 8) {
    alert('Make your prediction at least a sentence — too short to score.');
    return;
  }

  const btn = $('scoreBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Sharpening...';

  try {
    const resp = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prediction: text,
        category: $('categorySelect').value,
        resolution_date: $('resolutionDate').value,
        confidence: currentConfidence,
        session_id: sessionId,
      }),
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to score prediction');
    }

    const data = await resp.json();
    lastResult = data;
    renderResult(data);
    refreshFeed();
  } catch (err) {
    console.error(err);
    alert('Could not score that one — ' + err.message + '. Try again in a moment.');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<span class="btn-emoji">⚡</span> Score this prediction';
  }
});

// ----- Render result -----
function renderResult(data) {
  const score = Math.max(0, Math.min(100, parseInt(data.specificity_score, 10) || 0));
  const tier = getTier(score);
  const xp = getXP(score, currentConfidence);

  $('bigScore').textContent = score;
  $('scoreLabel').textContent = tier.label;
  // Animate bar fill
  setTimeout(() => { $('scoreBarFill').style.width = score + '%'; }, 80);

  // Highlight active tier pill
  document.querySelectorAll('.tier-pill').forEach((p) => {
    const min = parseInt(p.dataset.min, 10);
    p.classList.toggle('active', score >= min && score < (min === 92 ? 101 : (min === 0 ? 40 : (min === 40 ? 60 : (min === 60 ? 80 : 92)))));
  });

  // Lists
  const strengthsList = $('strengthsList');
  const weaknessesList = $('weaknessesList');
  strengthsList.innerHTML = '';
  weaknessesList.innerHTML = '';

  (data.strengths || []).forEach((s) => {
    const li = document.createElement('li');
    li.className = 'good';
    li.textContent = s;
    strengthsList.appendChild(li);
  });
  if (!strengthsList.children.length) {
    const li = document.createElement('li');
    li.textContent = 'Nothing concrete to lock in yet — see the sharper version below.';
    strengthsList.appendChild(li);
  }

  (data.weaknesses || []).forEach((w) => {
    const li = document.createElement('li');
    li.className = 'weak';
    li.textContent = w;
    weaknessesList.appendChild(li);
  });
  if (!weaknessesList.children.length) {
    const li = document.createElement('li');
    li.className = 'good';
    li.textContent = 'No weasel words detected. Solid call.';
    weaknessesList.appendChild(li);
  }

  $('sharperVersion').textContent = data.sharper_version || $('predictionInput').value;
  $('xpAwarded').textContent = xp;

  $('resultSection').classList.remove('hidden');
  setTimeout(() => {
    $('resultSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 100);
}

// ----- Use sharper version -----
$('useSharperBtn').addEventListener('click', () => {
  if (lastResult && lastResult.sharper_version) {
    $('predictionInput').value = lastResult.sharper_version;
    $('charCount').textContent = lastResult.sharper_version.length;
    $('predictionInput').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('predictionInput').focus();
  }
});

// ----- Copy share text -----
$('copyShareBtn').addEventListener('click', async () => {
  if (!lastResult) return;
  const text = `🎯 Calledit Specificity Score: ${lastResult.specificity_score}/100\n\n"${lastResult.sharper_version || $('predictionInput').value}"\n\nScore your own prediction → calledit.majorsolutions.studio/tool.html`;
  try {
    await navigator.clipboard.writeText(text);
    const btn = $('copyShareBtn');
    const orig = btn.textContent;
    btn.textContent = '✓ Copied!';
    setTimeout(() => { btn.textContent = orig; }, 1800);
  } catch {
    alert('Copy failed — your browser blocked the clipboard.');
  }
});

// ----- Email form -----
$('emailForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('emailInput').value.trim();
  const status = $('formStatus');
  if (!email) return;

  status.className = 'form-status';
  status.textContent = 'Saving...';

  try {
    const resp = await fetch('/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, idea_slug: 'calledit', source: 'tool' }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || 'Failed');
    }
    status.className = 'form-status success';
    status.textContent = '✓ Locked in. We\'ll ping you when this resolves.';
    $('emailInput').value = '';
  } catch (err) {
    status.className = 'form-status error';
    status.textContent = 'Could not save email — ' + err.message;
  }
});

// ----- Live feed -----
async function refreshFeed() {
  try {
    const resp = await fetch('/api/history?limit=12');
    if (!resp.ok) throw new Error('feed-fail');
    const data = await resp.json();
    renderFeed(data.predictions || []);
  } catch (err) {
    $('feedEmpty').textContent = 'Feed offline — be the first to score!';
  }
}

function renderFeed(items) {
  const list = $('feedList');
  if (!items.length) {
    list.innerHTML = '<div class="feed-empty">Be the first to sharpen a prediction!</div>';
    return;
  }
  list.innerHTML = '';
  items.forEach((it) => {
    const tier = getTier(it.specificity_score);
    const div = document.createElement('div');
    div.className = 'feed-item';
    div.innerHTML = `
      <div class="feed-score">
        <div class="feed-score-num">${it.specificity_score}</div>
        <div class="feed-score-label">/100</div>
      </div>
      <div class="feed-body">
        <div class="feed-pred">${escapeHtml(it.prediction)}</div>
        <div class="feed-meta">
          <span class="feed-cat-tag">${escapeHtml(it.category || 'other')}</span>
          <span class="feed-time">${relativeTime(it.created_at)}</span>
        </div>
      </div>
      <span class="feed-tier ${tier.cls}">${tier.tier}</span>
    `;
    list.appendChild(div);
  });
}

function escapeHtml(s) {
  if (!s) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Initial feed load
refreshFeed();
