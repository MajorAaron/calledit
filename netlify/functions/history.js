// Calledit /api/history — list recent public predictions for the live feed.
// Returns last N predictions, newest first. No PII (session_id, ip_hash stripped).

const TURSO_URL = process.env.TURSO_DB_URL;
const TURSO_TOKEN = process.env.TURSO_DB_TOKEN;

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

function rowsToObjects(result) {
  const cols = result.cols.map((c) => c.name);
  return result.rows.map((row) => {
    const obj = {};
    cols.forEach((name, i) => {
      const cell = row[i];
      if (!cell || cell.type === 'null') obj[name] = null;
      else if (cell.type === 'integer') obj[name] = parseInt(cell.value, 10);
      else if (cell.type === 'float') obj[name] = parseFloat(cell.value);
      else obj[name] = cell.value;
    });
    return obj;
  });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const params = event.queryStringParameters || {};
  const limit = Math.max(1, Math.min(50, parseInt(params.limit, 10) || 12));

  if (!TURSO_URL || !TURSO_TOKEN) {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ predictions: [] }),
    };
  }

  try {
    const result = await tursoExec(
      `SELECT id, prediction, category, resolution_date, confidence, specificity_score, created_at
       FROM calledit_predictions
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [{ type: 'integer', value: String(limit) }]
    );
    const predictions = rowsToObjects(result);
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=15',
      },
      body: JSON.stringify({ predictions }),
    };
  } catch (err) {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ predictions: [], error: err.message.slice(0, 120) }),
    };
  }
};
