// Calledit landing page — waitlist form handler
const form = document.getElementById('waitlistForm');
const status = document.getElementById('waitlistStatus');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('waitlistEmail').value.trim();
  if (!email) return;

  status.className = 'form-status';
  status.textContent = 'Saving...';

  try {
    const resp = await fetch('/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, idea_slug: 'calledit', source: 'landing' }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || 'Failed');
    }
    status.className = 'form-status success';
    status.textContent = '✓ You\'re on the list. Beta invite incoming.';
    document.getElementById('waitlistEmail').value = '';
    setTimeout(() => {
      window.location.href = '/tool.html';
    }, 1400);
  } catch (err) {
    status.className = 'form-status error';
    status.textContent = 'Could not save — ' + err.message;
  }
});

// Smooth scroll for nav anchors
document.querySelectorAll('a[href^="#"]').forEach((a) => {
  a.addEventListener('click', (e) => {
    const target = document.querySelector(a.getAttribute('href'));
    if (target) {
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
});
