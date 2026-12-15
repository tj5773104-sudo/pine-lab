import { createHash, timingSafeEqual } from 'node:crypto';
import { generateText } from 'ai';
import { checkBotId } from 'botid/server';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// Cheap coding model on Vercel AI Gateway. OIDC on Vercel when AI_GATEWAY_API_KEY is unset.
const MODEL = 'anthropic/claude-haiku-5.5';
const OPENAI_MODEL = 'gpt-5-mini';
const MAX_DESCRIPTION = 500;
const MAX_OUTPUT_TOKENS = 1200;
const IP_LIMIT = 10;
const GLOBAL_LIMIT = 300;

const SYSTEM = `You write one Pine Script v6 indicator for the PineTS engine running in a browser.
Return only the script. No markdown fences, no explanation.
The script must start with //@version=6 and call indicator(). Use strategy() only if the user explicitly asks for a strategy.
PineTS limits you must respect:
- Do not call request.security, request.security_lower_tf, or any other request.* function. Other timeframes are not available.
- Do not use import. There are no TradingView libraries.
- Prefer plot, plotshape, plotchar, hline, bgcolor, fill, and ta.* / math.* / input.int / input.float / input.bool.
- Do not use tables, polylines, or user-defined types.
- Use overlay=true for plots on the price candles and overlay=false for oscillators such as RSI.
- Keep the script short, under about 80 lines.
- Every plot needs a title string.`;

let ipLimit;
let globalLimit;

function redisConfigured() {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

function limiters() {
  if (!redisConfigured()) return null;
  if (!ipLimit) {
    const redis = Redis.fromEnv();
    const common = { redis, timeout: 0, ephemeralCache: false, analytics: false };
    ipLimit = new Ratelimit({
      ...common,
      limiter: Ratelimit.fixedWindow(IP_LIMIT, '1 d'),
      prefix: 'pinelab:ip',
    });
    globalLimit = new Ratelimit({
      ...common,
      limiter: Ratelimit.fixedWindow(GLOBAL_LIMIT, '1 d'),
      prefix: 'pinelab:global',
    });
  }
  return { ipLimit, globalLimit };
}

function evalBypass(provided) {
  const expected = process.env.EVAL_TOKEN;
  if (!expected || !provided) return false;
  const actualHash = createHash('sha256').update(String(provided)).digest();
  const expectedHash = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(actualHash, expectedHash);
}

function header(req, name) {
  const value = req.headers[name];
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return String(value || '').trim();
}

function clientIp(req) {
  const forwarded = header(req, 'x-vercel-forwarded-for') || header(req, 'x-forwarded-for');
  const ip = forwarded.split(',')[0].trim();
  return ip || req.socket?.remoteAddress || 'unknown';
}

async function sharedAllowance(ip) {
  const limits = limiters();
  if (!limits) {
    return { ok: false, status: 503, error: 'The generator is unavailable.' };
  }
  try {
    const [ipResult, globalResult] = await Promise.all([
      limits.ipLimit.limit(ip),
      limits.globalLimit.limit('shared'),
    ]);
    if (!globalResult.success) {
      return {
        ok: false,
        status: 429,
        error: 'The shared generator has reached its daily limit of 300. That resets at 00:00 UTC. Use your own key to skip it.',
      };
    }
    if (!ipResult.success) {
      return {
        ok: false,
        status: 429,
        error: 'This address has used today’s 10 shared generations. That resets at 00:00 UTC. Use your own key to skip it.',
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 503, error: 'The generator is unavailable.' };
  }
}

async function passesBotCheck(req) {
  const verdict = await checkBotId({
    advancedOptions: {
      checkLevel: 'basic',
      headers: req.headers,
    },
  });
  return !verdict.isBot;
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

function safeBase(raw) {
  if (!raw) return 'https://ai-gateway.vercel.sh/v1';
  let url;
  try { url = new URL(String(raw)); } catch { throw new Error('The base URL is not valid.'); }
  if (url.protocol !== 'https:') throw new Error('The base URL has to be https.');
  const path = url.pathname.replace(/\/$/, '');
  return url.origin + path;
}

function modelFor(base) {
  return /api\.openai\.com$/i.test(new URL(base).host) ? OPENAI_MODEL : MODEL;
}

function userPrompt(description, previous, error) {
  let text = 'Write a Pine Script indicator for this request:\n' + description;
  if (previous && error) {
    text += '\n\nThat script failed in PineTS. Return a corrected full script and nothing else.\nError: '
      + String(error).slice(0, 1000)
      + '\n\nScript:\n'
      + String(previous).slice(0, 8000);
  }
  return text;
}

function extractScript(text) {
  const raw = String(text || '');
  const fenced = raw.match(/```(?:pine|pinescript)?\s*([\s\S]*?)```/i);
  let body = fenced ? fenced[1] : raw;
  const at = body.search(/\/\/@version=\d+/);
  if (at > 0) body = body.slice(at);
  return body.trim();
}

function publicError(err, key) {
  let message = err && err.message ? String(err.message) : 'The generator failed.';
  if (key) message = message.split(key).join('[key]');
  return message.slice(0, 300);
}

async function completeWithGateway(prompt) {
  const { text } = await generateText({
    model: MODEL,
    system: SYSTEM,
    prompt,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    temperature: 0.2,
  });
  return text;
}

async function completeWithKey(key, baseUrl, prompt) {
  const base = safeBase(baseUrl);
  const response = await fetch(base + '/chat/completions', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: modelFor(base),
      temperature: 0.2,
      max_tokens: MAX_OUTPUT_TOKENS,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: prompt },
      ],
    }),
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error('The key endpoint returned HTTP ' + response.status + '. ' + raw.slice(0, 180));
  }
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('The key endpoint did not return JSON.'); }
  const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error('The key endpoint returned no script text.');
  return text;
}

export const maxDuration = 15;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'POST only.' });
    return;
  }
  const userKey = header(req, 'x-user-key');
  try {
    const body = readBody(req);
    const description = String(body.description || '').trim();
    if (!description) {
      res.status(400).json({ error: 'Describe the indicator in a sentence.' });
      return;
    }
    if (description.length > MAX_DESCRIPTION) {
      res.status(400).json({ error: 'Keep the description to 500 characters.' });
      return;
    }
    const bypass = evalBypass(header(req, 'x-eval-token'));
    if (!userKey && !bypass) {
      try {
        if (!await passesBotCheck(req)) {
          res.status(403).json({ error: 'The generator could not confirm this browser. Reload the page and try again.' });
          return;
        }
      } catch {
        res.status(503).json({ error: 'The generator is unavailable.' });
        return;
      }
      const allowance = await sharedAllowance(clientIp(req));
      if (!allowance.ok) {
        res.status(allowance.status).json({ error: allowance.error });
        return;
      }
    }
    const prompt = userPrompt(description, body.previous, body.error);
    const text = userKey
      ? await completeWithKey(userKey, body.baseUrl, prompt)
      : await completeWithGateway(prompt);
    const script = extractScript(text);
    if (!script.includes('//@version=')) {
      res.status(502).json({ error: 'The model did not return a Pine script.' });
      return;
    }
    res.status(200).json({ script });
  } catch (err) {
    res.status(502).json({ error: publicError(err, userKey) });
  }
}
