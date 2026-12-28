// Personal NetEase Cloud Music API backend (Vercel serverless function).
//
// Wraps a small whitelist of @neteasecloudmusicapienhanced/api modules.
// The clock frontend POSTs JSON: { action, params, cookie }
// and gets JSON back:             { ok, status, body, cookie? }
//
// - The NetEase login cookie lives on the user's phone; the client sends it
//   with each request and this function only passes it through. Nothing is
//   stored or logged here.
// - If env API_TOKEN is set, requests must carry header `x-api-token`.
// - Modules are required statically (not via the package's dynamic loader)
//   so Vercel's file tracing bundles exactly what is whitelisted.

const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')

// The package's request util reads <tmpdir>/anonymous_token at load time;
// its main.js normally creates that file first. We bypass main.js (dynamic
// module loading does not bundle reliably on Vercel), so create it here.
// Vercel's /tmp is writable per instance.
const anonymousTokenPath = path.join(os.tmpdir(), 'anonymous_token')
if (!fs.existsSync(anonymousTokenPath)) {
  fs.writeFileSync(anonymousTokenPath, '', 'utf8')
}

const PKG = '@neteasecloudmusicapienhanced/api'
const request = require(`${PKG}/util/request`)
const { cookieToJson, generateRandomChineseIP } = require(`${PKG}/util/index`)
const registerAnonimous = require(`${PKG}/module/register_anonimous`)
const registerNeapikey = require(`${PKG}/module/register_neapikey`)
const { getXeapiPublicKey } = require(`${PKG}/util/xeapiKey`)
const { loadNeapiKey } = require(`${PKG}/util/neapiKey`)

// The package's standalone server runs generateConfig() at startup: it
// registers an anonymous session and fetches the xeapi/neapi keys that
// song_url_v1 and friends need, caching them as files in the tmp dir.
// Serverless has no startup hook, so do the same lazily, once per instance,
// before the first real action. Each step is best-effort like upstream.
let initPromise = null
let anonymousTokenValue = ''
function ensureInit() {
  if (!initPromise) {
    initPromise = (async () => {
      global.cnIp = generateRandomChineseIP()
      try {
        const res = await registerAnonimous({}, request)
        const cookieObj = cookieToJson((res.body && res.body.cookie) || '')
        if (cookieObj.MUSIC_A) {
          anonymousTokenValue = cookieObj.MUSIC_A
          fs.writeFileSync(anonymousTokenPath, cookieObj.MUSIC_A, 'utf8')
        }
      } catch (err) {
        console.error('init_step_failed', 'register_anonimous', err && err.name)
      }
      try {
        let current = {}
        try {
          current = JSON.parse(
            fs.readFileSync(path.join(os.tmpdir(), 'xeapi_public_key'), 'utf8'),
          )
        } catch (_) {}
        const publicKey = await getXeapiPublicKey(current, global.deviceId)
        fs.writeFileSync(
          path.join(os.tmpdir(), 'xeapi_public_key'),
          JSON.stringify(publicKey),
          'utf8',
        )
      } catch (err) {
        console.error('init_step_failed', 'xeapi_key', err && err.name)
      }
      try {
        const current = loadNeapiKey()
        await registerNeapikey(
          {
            version: current ? current.version : 0,
            behavior: current ? 'update' : 'open',
          },
          null,
        )
      } catch (err) {
        console.error('init_step_failed', 'neapi_key', err && err.name)
      }
    })()
  }
  return initPromise
}

// action -> { module, params: allowed param names, required: [...] }
const ACTIONS = {
  captcha_sent: {
    mod: require(`${PKG}/module/captcha_sent`),
    params: ['phone', 'ctcode'],
    required: ['phone'],
  },
  login_cellphone: {
    mod: require(`${PKG}/module/login_cellphone`),
    params: ['phone', 'countrycode', 'captcha'],
    required: ['phone', 'captcha'],
  },
  login_qr_key: {
    mod: require(`${PKG}/module/login_qr_key`),
    params: [],
    required: [],
  },
  login_qr_create: {
    mod: require(`${PKG}/module/login_qr_create`),
    params: ['key', 'qrimg', 'platform'],
    required: ['key'],
  },
  login_qr_check: {
    mod: require(`${PKG}/module/login_qr_check`),
    params: ['key'],
    required: ['key'],
  },
  login_status: {
    mod: require(`${PKG}/module/login_status`),
    params: [],
    required: [],
  },
  user_account: {
    mod: require(`${PKG}/module/user_account`),
    params: [],
    required: [],
  },
  user_playlist: {
    mod: require(`${PKG}/module/user_playlist`),
    params: ['uid', 'limit', 'offset'],
    required: ['uid'],
  },
  playlist_detail: {
    mod: require(`${PKG}/module/playlist_detail`),
    params: ['id', 's'],
    required: ['id'],
  },
  playlist_track_all: {
    mod: require(`${PKG}/module/playlist_track_all`),
    params: ['id', 'limit', 'offset', 's'],
    required: ['id'],
  },
  cloudsearch: {
    mod: require(`${PKG}/module/cloudsearch`),
    params: ['keywords', 'type', 'limit', 'offset'],
    required: ['keywords'],
  },
  song_url_v1: {
    mod: require(`${PKG}/module/song_url_v1`),
    params: ['id', 'level', 'realIP', 'randomCNIP'],
    required: ['id'],
  },
  lyric: {
    mod: require(`${PKG}/module/lyric`),
    params: ['id'],
    required: ['id'],
  },
  like: {
    mod: require(`${PKG}/module/like`),
    params: ['id', 'like'],
    required: ['id'],
  },
  likelist: {
    mod: require(`${PKG}/module/likelist`),
    params: ['uid'],
    required: ['uid'],
  },
}

const ALLOWED_ORIGINS = new Set(['https://aj679568-dotcom.github.io'])
const LOCALHOST_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/
const MAX_BODY_BYTES = 64 * 1024
const MAX_COOKIE_CHARS = 16 * 1024

function applyCors(req, res) {
  const origin = req.headers && req.headers.origin
  if (origin && (ALLOWED_ORIGINS.has(origin) || LOCALHOST_RE.test(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'content-type, x-api-token')
    res.setHeader('Access-Control-Max-Age', '86400')
    return true
  }
  return false
}

function sendJson(res, status, obj) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(obj))
}

function tokenOk(req) {
  const expected = process.env.API_TOKEN
  if (!expected) return true // not configured; README says to set it
  const given = (req.headers && req.headers['x-api-token']) || ''
  const a = crypto.createHash('sha256').update(String(given)).digest()
  const b = crypto.createHash('sha256').update(String(expected)).digest()
  return crypto.timingSafeEqual(a, b)
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    // Vercel may pre-parse JSON bodies.
    if (typeof req.body === 'object') return req.body
    if (typeof req.body === 'string') {
      if (req.body.length > MAX_BODY_BYTES) throw httpError(413, 'body_too_large')
      return JSON.parse(req.body || '{}')
    }
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw httpError(413, 'body_too_large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? JSON.parse(text) : {}
}

function httpError(status, code) {
  const err = new Error(code)
  err.status = status
  err.code = code
  return err
}

// The phone owns a persistent client identity. Serverless instances each
// have their own random WNMCID / empty cached anonymous token / undefined
// global.deviceId, so without this, captcha_sent and login_cellphone can
// reach NetEase as different devices and the (correct) captcha is rejected
// intermittently. Inject the phone's identity into the cookie object, which
// util/request prefers over its per-instance globals.
const LOGIN_ACTIONS = new Set([
  'captcha_sent',
  'login_cellphone',
  'login_qr_key',
  'login_qr_create',
  'login_qr_check',
])
function sanitizeIdentity(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = {}
  if (typeof raw.deviceId === 'string' && /^[0-9a-f]{52}$/.test(raw.deviceId))
    id.deviceId = raw.deviceId
  if (typeof raw.nuid === 'string' && /^[0-9a-f]{32}$/.test(raw.nuid))
    id.nuid = raw.nuid
  if (
    typeof raw.wnmcid === 'string' &&
    /^[a-z]{6}\.\d{10,}\.01\.0$/.test(raw.wnmcid)
  )
    id.wnmcid = raw.wnmcid
  if (Number.isFinite(raw.nnidAt) && raw.nnidAt > 0) id.nnidAt = raw.nnidAt
  if (
    typeof raw.musicA === 'string' &&
    raw.musicA.length >= 8 &&
    raw.musicA.length <= 512 &&
    /^[A-Za-z0-9_\-+/=.]+$/.test(raw.musicA)
  )
    id.musicA = raw.musicA
  return id.deviceId ? id : null
}
function applyIdentity(query, identity, action) {
  if (!identity) return query
  const cookie =
    query.cookie && typeof query.cookie === 'object' ? { ...query.cookie } : {}
  cookie.deviceId = identity.deviceId
  if (identity.nuid) {
    cookie._ntes_nuid = identity.nuid
    cookie._ntes_nnid = `${identity.nuid},${identity.nnidAt || 1700000000000}`
  }
  if (identity.wnmcid) cookie.WNMCID = identity.wnmcid
  // One consistent client profile for every request (matches osMap.pc).
  cookie.os = cookie.os || 'pc'
  cookie.appver = cookie.appver || '3.1.17.204416'
  cookie.osver =
    cookie.osver || 'Microsoft-Windows-10-Professional-build-19045-64bit'
  cookie.channel = cookie.channel || 'netease'
  if (!cookie.MUSIC_U) {
    // Prefer the anonymous token the phone captured at captcha time so the
    // login request presents the same MUSIC_A; fall back to this
    // instance's token (request.js cached the token file as '' at load).
    const musicA = identity.musicA || anonymousTokenValue
    if (musicA) cookie.MUSIC_A = musicA
  }
  query.cookie = cookie
  if (LOGIN_ACTIONS.has(action)) {
    // Never randomize IP identity on login actions.
    delete query.realIP
    delete query.randomCNIP
  }
  return query
}

module.exports = async (req, res) => {
  applyCors(req, res)

  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    res.end()
    return
  }

  if (req.method === 'GET') {
    // Public health check; reveals nothing.
    sendJson(res, 200, { ok: true, service: 'netease-api' })
    return
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
    return
  }

  if (!tokenOk(req)) {
    sendJson(res, 401, { ok: false, error: 'unauthorized' })
    return
  }

  let payload
  try {
    payload = await readBody(req)
  } catch (err) {
    const status = err && err.status === 413 ? 413 : 400
    sendJson(res, status, {
      ok: false,
      error: status === 413 ? 'body_too_large' : 'invalid_json',
    })
    return
  }

  const action = payload && payload.action
  const spec = typeof action === 'string' ? ACTIONS[action] : undefined
  if (!spec) {
    sendJson(res, 400, { ok: false, error: 'unknown_action' })
    return
  }

  const rawParams =
    payload.params && typeof payload.params === 'object' && !Array.isArray(payload.params)
      ? payload.params
      : {}
  const query = {}
  for (const name of spec.params) {
    const value = rawParams[name]
    if (value !== undefined && value !== null && value !== '') {
      if (typeof value === 'object') {
        sendJson(res, 400, { ok: false, error: 'invalid_params' })
        return
      }
      query[name] = value
    }
  }
  for (const name of spec.required) {
    if (query[name] === undefined) {
      sendJson(res, 400, { ok: false, error: `missing_param:${name}` })
      return
    }
  }

  const cookie = payload.cookie
  if (cookie !== undefined && cookie !== null && cookie !== '') {
    if (typeof cookie !== 'string' || cookie.length > MAX_COOKIE_CHARS) {
      sendJson(res, 400, { ok: false, error: 'invalid_cookie' })
      return
    }
    query.cookie = cookieToJson(cookie)
  }

  const identity = sanitizeIdentity(payload.identity)

  if (action === 'song_url_v1') {
    if (!query.level) query.level = 'exhigh'
    // Deployed overseas, NetEase may refuse playback URLs for foreign IPs.
    // Default to a random Chinese IP in X-Real-IP unless the client opts out
    // or supplies its own realIP.
    if (query.realIP === undefined && query.randomCNIP === undefined) {
      query.randomCNIP = true
    }
  }

  try {
    await ensureInit()
    applyIdentity(query, identity, action)
    const result = await spec.mod(query, request)
    const status = (result && result.status) || 200
    const body = (result && result.body) || {}
    const out = { ok: status < 400, status, body }
    const outCookie =
      (result && typeof result.cookie === 'string' && result.cookie) ||
      (body && typeof body.cookie === 'string' && body.cookie) ||
      ''
    if (outCookie) out.cookie = outCookie
    if (
      (action === 'captcha_sent' || action === 'login_qr_key') &&
      anonymousTokenValue &&
      !(identity && identity.musicA)
    )
      out.anon = anonymousTokenValue
    sendJson(res, 200, out)
  } catch (err) {
    // Upstream modules sometimes throw { status, body }. Pass the body
    // through (it is NetEase's own error payload), never a stack trace.
    if (err && typeof err.status === 'number' && err.body) {
      sendJson(res, 200, { ok: false, status: err.status, body: err.body })
      return
    }
    console.error('upstream_error', action, err && err.name)
    sendJson(res, 502, { ok: false, error: 'upstream_error' })
  }
}

module.exports._test = { sanitizeIdentity, applyIdentity }
