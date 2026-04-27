// Calledit /api/analyze — score a prediction's specificity with Gemini
// Saves the scored prediction to Turso. No npm deps — uses fetch + HTTP API.

const TURSO_URL = process.env.TURSO_DB_URL;
const TURSO_TOKEN = process.env.TURSO_DB_TOKEN;
const GEMINI_KEY = process.env.GEMINI_API_KEY;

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

async function scoreWithGemini(prediction, category) {
  const prompt = `You are a strict prediction-specificity judge for an app called "Calledit". A user submitted this prediction:

Prediction: "${prediction}"
Category: ${category}

Score how SPECIFIC and FALSIFIABLE this prediction is on a 0-100 scale. A prediction scores high when it has:
- A clear, measurable outcome (numbers, names, thresholds)
- A specific deadline or resolution date
- Unambiguous wording (no weasel phrases like "soon", "probably", "kind of")
- A concrete subject (named entity, not vague group)

Score low for vagueness, hedging, weasel words ("might", "could", "potentially"), undefined timelines, subjective outcomes.

Return ONLY valid JSON in this exact shape (no markdown, no commentary):
{
  "specificity_score": <integer 0-100>,
  "tier": "<one of: Weasel | Soft | Solid | Sharp | Receipts>",
  "strengths": [<2-3 short strings, each under 90 chars, naming what's concrete>],
  "weaknesses": [<2-3 short strings, each under 90 chars, naming weasel words or gaps>],
  "sharper_version": "<the same prediction rewritten to be tightly specific and falsifiable, under 200 chars>"
}

Be HONEST. If the prediction is bad, score it low. If "weaknesses" is empty (truly nothing to fix), return [].`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_KEY}`;
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 500,
      responseMimeType: 'application/json',
    },
  };

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const errTxt = await resp.text();
    throw new Error(`Gemini ${resp.status}: ${errTxt.slice(0, 200)}`);
  }
  const data = await resp.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty Gemini response');
  // Parse JSON (responseMimeType should make it clean, but strip any fences just in case)
  const cleaned = text.replace(/```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  return parsed;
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

  const prediction = (body.prediction || '').trim();
  const category = (body.category || 'other').trim().toLowerCase();
  const resolutionDate = (body.resolution_date || '').trim() || null;
  const confidence = Math.max(1, Math.min(5, parseInt(body.confidence, 10) || 3));
  const sessionId = (body.session_id || '').trim().slice(0, 64) || null;

  if (!prediction || prediction.length < 8) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: 'Prediction too short (min 8 chars).' }),
    };
  }
  if (prediction.length > 500) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: 'Prediction too long (max 500 chars).' }),
    };
  }
  if (!GEMINI_KEY) {
    return {
      statusCode: 503,
      body: JSON.stringify({ error: 'AI scoring unavailable.' }),
    };
  }

  // Score with Gemini
  let scored;
  try {
    scored = await scoreWithGemini(prediction, category);
  } catch (err) {
    return {
      statusCode: 502,
      body: JSON.stringify({ error: 'Gemini scoring failed: ' + err.message.slice(0, 120) }),
    };
  }

  const score = Math.max(0, Math.min(100, parseInt(scored.specificity_score, 10) || 0));
  const strengths = Array.isArray(scored.strengths) ? scored.strengths.slice(0, 3) : [];
  const weaknesses = Array.isArray(scored.weaknesses) ? scored.weaknesses.slice(0, 3) : [];
  const sharperVersion = (scored.sharper_version || '').slice(0, 300);
  const feedbackJson = JSON.stringify({ strengths, weaknesses, tier: scored.tier });

  // Save to Turso
  if (TURSO_URL && TURSO_TOKEN) {
    try {
      const ipHash = (event.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 64) || null;
      await tursoExec(
        `INSERT INTO calledit_predictions
         (prediction, category, resolution_date, confidence, specificity_score, specificity_feedback, sharper_version, session_id, ip_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          { type: 'text', value: prediction },
          { type: 'text', value: category },
          resolutionDate ? { type: 'text', value: resolutionDate } : { type: 'null', value: null },
          { type: 'integer', value: String(confidence) },
          { type: 'integer', value: String(score) },
          { type: 'text', value: feedbackJson },
          { type: 'text', value: sharperVersion },
          sessionId ? { type: 'text', value: sessionId } : { type: 'null', value: null },
          ipHash ? { type: 'text', value: ipHash } : { type: 'null', value: null },
        ]
      );
    } catch (err) {
      // Non-fatal — return the score even if save fails
      console.error('Turso insert failed:', err.message);
    }
  }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      specificity_score: score,
      tier: scored.tier || null,
      strengths,
      weaknesses,
      sharper_version: sharperVersion,
    }),
  };
};
