// Basic abuse protection for the public email endpoints (order / reservation /
// service confirmations). They have to stay callable from the browser without a
// login, so they cannot be locked down completely - this only raises the bar:
//
// 1. Origin check: browsers always send an Origin header on POST, and the site
//    only ever calls these endpoints from its own pages (relative fetch('/api/..')).
//    Requests from other websites, or from scripts that omit Origin, are refused.
//    A determined attacker can forge Origin from a script, hence step 2.
// 2. Per-IP rate limit: a small in-memory counter. Serverless instances are
//    short-lived and not shared, so this is best-effort, but it stops a single
//    client from firing hundreds of emails through one warm instance.

const ALLOWED_HOSTS = new Set(['cocoviquez.com', 'www.cocoviquez.com', 'localhost', '127.0.0.1']);

function isAllowedOrigin(origin) {
  if (!origin) return false;
  try {
    const { hostname } = new URL(origin);
    if (ALLOWED_HOSTS.has(hostname)) return true;
    // Vercel preview / production URLs of this project, e.g. coco-viquez-restaurant-xxxx.vercel.app
    return hostname.endsWith('.vercel.app') && (hostname.startsWith('coco-viquez') || hostname.startsWith('cocoviquez'));
  } catch {
    return false;
  }
}

const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PER_WINDOW = 8; // a real customer sends 1-3 per visit
const hits = new Map();

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim();
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear(); // keep memory bounded
  return recent.length > MAX_PER_WINDOW;
}

// Returns true when the request may continue; otherwise it has already sent the
// error response and the handler must return.
export function guardPublicEmail(req, res) {
  if (!isAllowedOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden' });
    return false;
  }
  if (rateLimited(clientIp(req))) {
    res.status(429).json({ error: 'Too many requests, please try again later' });
    return false;
  }
  return true;
}
