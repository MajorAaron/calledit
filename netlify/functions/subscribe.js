// Calledit /api/subscribe — capture email to Turso `subscribers` table.
// No npm deps — uses fetch + Turso HTTP API.

const TURSO_URL = process.env.TURSO_DB_URL;
const TURSO_TOKEN = process.env.TURSO_DB_TOKEN;
const IDEA_SLUG = process.env.IDEA_SLUG || 'calledit';

const tursoHttp = TURSO_URL ? TURSO_URL.replace('libsql://', 'https://') : '';

async function tursoExec(sql, args) {
  const stmt = args ? { sql, args } : { sql };
  const resp = await fetch(`${tursoHttp}/v2/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TURSO_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        { type: 'execute', stmt },
        { type: 'close' },
      ],
    }),
  });
  if (!resp.ok) throw new Error(`Turso ${resp.status}`);
  const data = await resp.json();
  const r = data.results?.[0];
  if (r?.type === 'error') throw new Error(r.error?.message || 'Turso error');
  return r.response.result;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  const email = (body.email || '').trim().toLowerCase();
  const source = (body.source || 'landing').trim().slice(0, 50);
  const ideaSlug = (body.idea_slug || IDEA_SLUG).trim().slice(0, 50);

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Valid email required.' }) };
  }
  if (!TURSO_URL || !TURSO_TOKEN) {
    return { statusCode: 503, body: JSON.stringify({ error: 'Database unavailable.' }) };
  }

  try {
    await tursoExec(
      `INSERT OR IGNORE INTO subscribers (email, idea_slug, source, created_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP)`,
      [
        { type: 'text', value: email },
        { type: 'text', value: ideaSlug },
        { type: 'text', value: source },
      ]
    );
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Could not save: ' + err.message.slice(0, 120) }),
    };
  }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ok: true }),
  };
};
