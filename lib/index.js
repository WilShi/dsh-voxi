// src/settings.ts
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
var SUPPORTED_PROTOCOLS = ["openai", "xiaomi-chat-audio", "elevenlabs", "minimax", "local-sensevoice", "local-paraformer", "local-vits", "local-melo"];
function isLocalProtocol(protocol) {
  return protocol === "local-sensevoice" || protocol === "local-paraformer" || protocol === "local-vits" || protocol === "local-melo";
}
var SettingsError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "SettingsError";
  }
};
var MAX_PROVIDERS = 20;
var MAX_STR = 500;
var MAX_KEY = 8192;
var MAX_EXTRA_BODY_BYTES = 4096;
function defaultBehavior() {
  return {
    mode: "continuous",
    autoSend: true,
    silenceMs: 1e3,
    minSpeechMs: 450,
    maxUtteranceMs: 3e4,
    partialPreview: false,
    vadSensitivity: "normal",
    interruptMode: "steer",
    bargeInMode: "auto",
    readAloud: "voice",
    wakeWord: "",
    voiceCommands: true,
    language: "zh"
  };
}
function defaultSettings() {
  return { version: 1, providers: [], sttProviderId: "", ttsProviderId: "", behavior: defaultBehavior() };
}
function settingsFilePath(home = process.env.DSH_HOME || join(homedir(), ".dsh")) {
  const primary = join(home, "voxi", "settings.json");
  const legacy = join(home, "cloud-voice", "settings.json");
  return !existsSync(primary) && existsSync(legacy) ? legacy : primary;
}
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function optString(v, max = MAX_STR) {
  if (v === void 0 || v === null) return void 0;
  if (typeof v !== "string") throw new SettingsError("expected a string");
  const s = v.trim();
  if (s.length > max) throw new SettingsError(`string exceeds ${max} characters`);
  return s;
}
function oneOf(v, allowed, field) {
  if (typeof v !== "string" || !allowed.includes(v)) {
    throw new SettingsError(`${field} must be one of: ${allowed.join(", ")}`);
  }
  return v;
}
function checkBaseUrl(v) {
  if (typeof v !== "string" || !v.trim()) throw new SettingsError("baseUrl is required");
  const s = v.trim().replace(/\/+$/, "");
  if (s.length > MAX_STR) throw new SettingsError("baseUrl is too long");
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new SettingsError("baseUrl must be a valid http(s) URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new SettingsError("baseUrl must use http or https");
  if (u.username || u.password) throw new SettingsError("baseUrl must not contain credentials");
  return s;
}
function checkPath(v) {
  if (v === void 0 || v === null || v === "") return void 0;
  if (typeof v !== "string") throw new SettingsError("path must be a string");
  const s = v.trim();
  if (!s.startsWith("/") || s.startsWith("//") || s.length > 200 || /[\s\\]/.test(s)) {
    throw new SettingsError("path must start with a single / and contain no whitespace");
  }
  return s;
}
function checkKey(v, field) {
  if (v === void 0 || v === null) return void 0;
  if (typeof v !== "string") throw new SettingsError(`${field} must be a string`);
  const s = v.trim();
  if (!s) return void 0;
  if (s.length > MAX_KEY) throw new SettingsError(`${field} exceeds ${MAX_KEY} characters`);
  if (/[\r\n]/.test(s)) throw new SettingsError(`${field} must not contain newlines`);
  return s;
}
function checkHeaderName(v, fallback) {
  if (v === void 0 || v === null || v === "") return fallback;
  if (typeof v !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(v)) throw new SettingsError("apiKeyHeader is invalid");
  return v;
}
function checkStringMap(v, field, maxEntries, maxVal) {
  if (v === void 0 || v === null) return void 0;
  if (!isRecord(v)) throw new SettingsError(`${field} must be an object of strings`);
  const entries = Object.entries(v);
  if (entries.length > maxEntries) throw new SettingsError(`${field} has too many entries`);
  const out = {};
  for (const [k, val] of entries) {
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(k)) throw new SettingsError(`${field} has an invalid key: ${k.slice(0, 40)}`);
    if (typeof val !== "string" || val.length > maxVal) throw new SettingsError(`${field}.${k} must be a string up to ${maxVal} characters`);
    out[k] = val;
  }
  return out;
}
function checkTimeout(v) {
  if (v === void 0 || v === null || v === "") return void 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1e3 || n > 3e5) throw new SettingsError("timeoutMs must be between 1000 and 300000");
  return Math.round(n);
}
function checkExtraBody(raw, path) {
  if (raw === void 0 || raw === null) return void 0;
  if (!isRecord(raw)) throw new SettingsError(`${path}.extraBody must be a JSON object`);
  const json = JSON.stringify(raw);
  if (Buffer.byteLength(json) > MAX_EXTRA_BODY_BYTES) throw new SettingsError(`${path}.extraBody is too large`);
  return JSON.parse(json);
}
function parseStt(raw, path, prev, clear = false, local = false) {
  if (!isRecord(raw)) throw new SettingsError(`${path} must be an object`);
  const baseUrl = local ? typeof raw.baseUrl === "string" ? raw.baseUrl.trim() : "" : checkBaseUrl(raw.baseUrl);
  const model = optString(raw.model, 200) || (local ? "local" : "");
  if (!model) throw new SettingsError(`${path}.model is required`);
  let apiKey = checkKey(raw.apiKey, `${path}.apiKey`);
  if (apiKey === void 0) {
    if (clear) apiKey = void 0;
    else if (prev?.apiKey) apiKey = prev.apiKey;
  }
  const out = {
    baseUrl,
    model,
    modelDir: raw.modelDir === void 0 ? prev?.modelDir : optString(raw.modelDir, 500) || void 0,
    path: checkPath(raw.path),
    apiKey,
    apiKeyHeader: checkHeaderName(raw.apiKeyHeader, "Authorization"),
    apiKeyPrefix: typeof raw.apiKeyPrefix === "string" ? raw.apiKeyPrefix.slice(0, 40) : "Bearer ",
    language: optString(raw.language, 32) || void 0,
    languageField: raw.languageField === "" ? "" : optString(raw.languageField, 32) ?? prev?.languageField,
    prompt: optString(raw.prompt, 1e3) || void 0,
    extraForm: checkStringMap(raw.extraForm, `${path}.extraForm`, 20, 2e3),
    extraBody: checkExtraBody(raw.extraBody, path) ?? prev?.extraBody,
    timeoutMs: checkTimeout(raw.timeoutMs)
  };
  return stripUndefined(out);
}
function parseTts(raw, path, prev, clear = false, local = false) {
  if (!isRecord(raw)) throw new SettingsError(`${path} must be an object`);
  const baseUrl = local ? typeof raw.baseUrl === "string" ? raw.baseUrl.trim() : "" : checkBaseUrl(raw.baseUrl);
  const model = optString(raw.model, 200) || (local ? "local" : "");
  if (!model) throw new SettingsError(`${path}.model is required`);
  let apiKey = checkKey(raw.apiKey, `${path}.apiKey`);
  if (apiKey === void 0) {
    if (clear) apiKey = void 0;
    else if (prev?.apiKey) apiKey = prev.apiKey;
  }
  let responseFormat;
  if (raw.responseFormat !== void 0 && raw.responseFormat !== null && raw.responseFormat !== "") {
    responseFormat = oneOf(raw.responseFormat, ["mp3", "wav", "opus", "aac", "flac"], `${path}.responseFormat`);
  }
  let speed;
  if (raw.speed !== void 0 && raw.speed !== null && raw.speed !== "") {
    const n = Number(raw.speed);
    if (!Number.isFinite(n) || n < 0.25 || n > 4) throw new SettingsError(`${path}.speed must be between 0.25 and 4`);
    speed = n;
  }
  const extraBody = checkExtraBody(raw.extraBody, path);
  const out = {
    baseUrl,
    model,
    modelDir: raw.modelDir === void 0 ? prev?.modelDir : optString(raw.modelDir, 500) || void 0,
    path: checkPath(raw.path),
    apiKey,
    apiKeyHeader: checkHeaderName(raw.apiKeyHeader, "Authorization"),
    apiKeyPrefix: typeof raw.apiKeyPrefix === "string" ? raw.apiKeyPrefix.slice(0, 40) : "Bearer ",
    voice: optString(raw.voice, 200) || void 0,
    responseFormat,
    speed,
    instructions: optString(raw.instructions, 1e3) || void 0,
    extraBody,
    timeoutMs: checkTimeout(raw.timeoutMs)
  };
  return stripUndefined(out);
}
function stripUndefined(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== void 0) out[k] = v;
  return out;
}
function parseProvider(raw, idx, prev, clear = /* @__PURE__ */ new Set()) {
  const path = `providers[${idx}]`;
  if (!isRecord(raw)) throw new SettingsError(`${path} must be an object`);
  const id = optString(raw.id, 40);
  if (!id || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)) throw new SettingsError(`${path}.id must be lowercase letters, digits, - or _ (max 32)`);
  const name2 = optString(raw.name, 80) || id;
  const protocol = oneOf(raw.protocol, SUPPORTED_PROTOCOLS, `${path}.protocol`);
  const local = isLocalProtocol(protocol);
  const stt = raw.stt === null || raw.stt === void 0 ? null : parseStt(raw.stt, `${path}.stt`, prev?.stt, clear.has(`${id}:stt`), local);
  const tts = raw.tts === null || raw.tts === void 0 ? null : parseTts(raw.tts, `${path}.tts`, prev?.tts, clear.has(`${id}:tts`), local);
  if (!stt && !tts) throw new SettingsError(`${path} needs at least one of stt or tts`);
  return { id, name: name2, protocol, stt, tts };
}
function parseBehavior(current, patch) {
  if (!isRecord(patch)) throw new SettingsError("behavior must be an object");
  const next = { ...current };
  const allowed = new Set(Object.keys(current));
  for (const k of Object.keys(patch)) if (!allowed.has(k)) throw new SettingsError(`unknown behavior setting: ${k}`);
  if ("mode" in patch) next.mode = oneOf(patch.mode, ["continuous"], "behavior.mode");
  for (const k of ["autoSend", "partialPreview", "voiceCommands"]) {
    if (k in patch) {
      if (typeof patch[k] !== "boolean") throw new SettingsError(`behavior.${k} must be a boolean`);
      next[k] = patch[k];
    }
  }
  const intRange = (k, min, max) => {
    if (!(k in patch)) return;
    const n = Number(patch[k]);
    if (!Number.isFinite(n) || n < min || n > max) throw new SettingsError(`behavior.${k} must be between ${min} and ${max}`);
    next[k] = Math.round(n);
  };
  intRange("silenceMs", 300, 5e3);
  intRange("minSpeechMs", 80, 2e3);
  intRange("maxUtteranceMs", 5e3, 12e4);
  if ("vadSensitivity" in patch) next.vadSensitivity = oneOf(patch.vadSensitivity, ["low", "normal", "high"], "behavior.vadSensitivity");
  if ("interruptMode" in patch) next.interruptMode = oneOf(patch.interruptMode, ["steer", "cancel", "queue"], "behavior.interruptMode");
  if ("bargeInMode" in patch) next.bargeInMode = oneOf(patch.bargeInMode, ["auto", "manual", "off"], "behavior.bargeInMode");
  if ("readAloud" in patch) next.readAloud = oneOf(patch.readAloud, ["voice", "off"], "behavior.readAloud");
  if ("wakeWord" in patch) {
    const w = optString(patch.wakeWord, 40) ?? "";
    next.wakeWord = w;
  }
  if ("language" in patch) {
    const lang = optString(patch.language, 20) || "zh";
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(lang) && lang !== "auto") throw new SettingsError("behavior.language is invalid");
    next.language = lang;
  }
  return next;
}
function mergeSettings(current, patch) {
  if (!isRecord(patch)) throw new SettingsError("body must be a JSON object");
  const allowed = /* @__PURE__ */ new Set(["providers", "sttProviderId", "ttsProviderId", "behavior", "clearKeys"]);
  for (const k of Object.keys(patch)) if (!allowed.has(k)) throw new SettingsError(`unknown setting: ${k}`);
  const clear = /* @__PURE__ */ new Set();
  if (patch.clearKeys !== void 0) {
    if (!Array.isArray(patch.clearKeys) || patch.clearKeys.length > 40) throw new SettingsError("clearKeys must be an array");
    for (const item of patch.clearKeys) {
      if (!isRecord(item) || typeof item.providerId !== "string" || item.kind !== "stt" && item.kind !== "tts") {
        throw new SettingsError("clearKeys entries need providerId and kind (stt|tts)");
      }
      clear.add(`${item.providerId}:${item.kind}`);
    }
  }
  let providers = current.providers;
  if (patch.providers !== void 0) {
    if (!Array.isArray(patch.providers)) throw new SettingsError("providers must be an array");
    if (patch.providers.length > MAX_PROVIDERS) throw new SettingsError(`at most ${MAX_PROVIDERS} providers are allowed`);
    const seen = /* @__PURE__ */ new Set();
    const prevById = new Map(current.providers.map((p) => [p.id, p]));
    providers = patch.providers.map((raw, i) => {
      const rawId = isRecord(raw) && typeof raw.id === "string" ? raw.id.trim() : "";
      const parsed = parseProvider(raw, i, prevById.get(rawId), clear);
      if (seen.has(parsed.id)) throw new SettingsError(`duplicate provider id: ${parsed.id}`);
      seen.add(parsed.id);
      return parsed;
    });
  }
  if (clear.size > 0) {
    providers = providers.map((p) => {
      let sttCfg = p.stt;
      let ttsCfg = p.tts;
      if (sttCfg && clear.has(`${p.id}:stt`)) {
        const { apiKey: _drop, ...rest } = sttCfg;
        sttCfg = rest;
      }
      if (ttsCfg && clear.has(`${p.id}:tts`)) {
        const { apiKey: _drop, ...rest } = ttsCfg;
        ttsCfg = rest;
      }
      return { ...p, stt: sttCfg, tts: ttsCfg };
    });
  }
  const byId = new Map(providers.map((p) => [p.id, p]));
  let sttProviderId = current.sttProviderId;
  if (patch.sttProviderId !== void 0) {
    if (typeof patch.sttProviderId !== "string") throw new SettingsError("sttProviderId must be a string");
    sttProviderId = patch.sttProviderId.trim();
  }
  if (sttProviderId && !byId.get(sttProviderId)?.stt) {
    if (patch.sttProviderId !== void 0 || patch.providers !== void 0) {
      throw new SettingsError("sttProviderId must reference a provider with STT configured");
    }
    sttProviderId = "";
  }
  let ttsProviderId = current.ttsProviderId;
  if (patch.ttsProviderId !== void 0) {
    if (typeof patch.ttsProviderId !== "string") throw new SettingsError("ttsProviderId must be a string");
    ttsProviderId = patch.ttsProviderId.trim();
  }
  if (ttsProviderId && !byId.get(ttsProviderId)?.tts) {
    if (patch.ttsProviderId !== void 0 || patch.providers !== void 0) {
      throw new SettingsError("ttsProviderId must reference a provider with TTS configured");
    }
    ttsProviderId = "";
  }
  const behavior = patch.behavior === void 0 ? current.behavior : parseBehavior(current.behavior, patch.behavior);
  return { version: 1, providers, sttProviderId, ttsProviderId, behavior };
}
function publicSettings(settings) {
  return {
    version: settings.version,
    providers: settings.providers.map((p) => ({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      stt: p.stt ? { ...stripKeys(p.stt), hasKey: Boolean(p.stt.apiKey) } : null,
      tts: p.tts ? { ...stripKeys(p.tts), hasKey: Boolean(p.tts.apiKey) } : null
    })),
    sttProviderId: settings.sttProviderId,
    ttsProviderId: settings.ttsProviderId,
    behavior: settings.behavior
  };
}
function stripKeys(cfg) {
  const { apiKey: _apiKey, ...rest } = cfg;
  return rest;
}
function loadSettings(path = settingsFilePath()) {
  if (!existsSync(path)) return { settings: defaultSettings() };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return { settings: defaultSettings(), warning: "settings.json is not valid JSON; using defaults" };
  }
  if (!isRecord(parsed)) return { settings: defaultSettings(), warning: "settings.json must contain an object; using defaults" };
  try {
    const merged = mergeSettings(defaultSettings(), { providers: parsed.providers, sttProviderId: parsed.sttProviderId, ttsProviderId: parsed.ttsProviderId, behavior: parsed.behavior });
    const withSecrets = mergeSecretsFromDisk(merged, parsed);
    return { settings: withSecrets };
  } catch (e) {
    return { settings: defaultSettings(), warning: `settings.json is invalid: ${e.message}` };
  }
}
function mergeSecretsFromDisk(next, raw) {
  const rawProviders = Array.isArray(raw.providers) ? raw.providers : [];
  const byId = /* @__PURE__ */ new Map();
  for (const rp of rawProviders) if (isRecord(rp) && typeof rp.id === "string") byId.set(rp.id, rp);
  for (const p of next.providers) {
    const rp = byId.get(p.id);
    if (!rp) continue;
    if (p.stt && isRecord(rp.stt) && typeof rp.stt.apiKey === "string" && rp.stt.apiKey.trim()) p.stt.apiKey = rp.stt.apiKey.trim();
    if (p.tts && isRecord(rp.tts) && typeof rp.tts.apiKey === "string" && rp.tts.apiKey.trim()) p.tts.apiKey = rp.tts.apiKey.trim();
  }
  return next;
}
function saveSettings(settings, path = settingsFilePath()) {
  mkdirSync(dirname(path), { recursive: true, mode: 448 });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n", { mode: 384 });
  chmodSync(tmp, 384);
  renameSync(tmp, path);
  chmodSync(path, 384);
}
function resolveProvider(settings, kind, providerId) {
  const id = providerId || (kind === "stt" ? settings.sttProviderId : settings.ttsProviderId);
  if (!id) return null;
  const p = settings.providers.find((x) => x.id === id);
  if (!p) return null;
  if (kind === "stt" && !p.stt) return null;
  if (kind === "tts" && !p.tts) return null;
  return p;
}

// src/providers.ts
var ProviderRequestError = class extends Error {
  status;
  code;
  constructor(message, status, code) {
    super(message);
    this.name = "ProviderRequestError";
    this.status = status;
    this.code = code;
  }
};
function isRecord2(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function joinEndpoint(baseUrl, path, fallback) {
  const base = baseUrl.replace(/\/+$/, "");
  const suffix = path || fallback;
  return `${base}${suffix.startsWith("/") ? suffix : `/${suffix}`}`;
}
function authHeaders(cfg) {
  const out = {};
  if (cfg.apiKey) {
    const header = cfg.apiKeyHeader || "Authorization";
    const prefix = cfg.apiKeyPrefix ?? "Bearer ";
    out[header] = `${prefix}${cfg.apiKey}`;
  }
  return out;
}
function sanitizeProviderError(input, max = 400, secret) {
  let text = typeof input === "string" ? input : input instanceof Error ? input.message : String(input ?? "unknown error");
  if (typeof secret === "string" && secret.length >= 4) text = text.split(secret).join("***");
  text = text.replace(/sk-[A-Za-z0-9_-]{6,}/g, "sk-***");
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, "Bearer ***");
  text = text.replace(/\b(xi-api-key|api-key|x-api-key|authorization|x-authorization)\b(\s*[:=]\s*|\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1$2***");
  text = text.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}\u2026` : text;
}
function timeoutMs(cfg, fallback) {
  return typeof cfg.timeoutMs === "number" && cfg.timeoutMs >= 1e3 ? cfg.timeoutMs : fallback;
}
function classifyFetchError(e) {
  if (e instanceof ProviderRequestError) return e;
  const name2 = e?.name;
  if (name2 === "TimeoutError" || name2 === "AbortError") return new ProviderRequestError("\u8BF7\u6C42\u8BED\u97F3\u670D\u52A1\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216\u7A0D\u540E\u91CD\u8BD5", void 0, "timeout");
  return new ProviderRequestError(`\u65E0\u6CD5\u8FDE\u63A5\u8BED\u97F3\u670D\u52A1\uFF1A${sanitizeProviderError(e, 200)}`, void 0, "network");
}
async function readErrorBody(res, secret) {
  let raw = "";
  try {
    raw = (await res.text()).slice(0, 2e3);
  } catch {
    return "";
  }
  try {
    const msg = extractUpstreamMessage(JSON.parse(raw));
    if (msg) return sanitizeProviderError(msg, 400, secret);
  } catch {
  }
  return sanitizeProviderError(raw, 400, secret);
}
function extractUpstreamMessage(parsed) {
  if (typeof parsed === "string") return parsed || void 0;
  if (!parsed || typeof parsed !== "object") return void 0;
  const r = parsed;
  const err = r.error;
  if (typeof err === "string" && err) return err;
  if (err && typeof err === "object") {
    const e = err;
    if (typeof e.message === "string") return e.message;
    if (typeof e.code === "string") return e.code;
  }
  if (typeof r.message === "string" && r.message) return r.message;
  if (typeof r.msg === "string" && r.msg) return r.msg;
  const base = r.base_resp;
  if (isRecord2(base) && typeof base.status_msg === "string" && base.status_msg) return base.status_msg;
  return void 0;
}
function upstreamHttpError(status, detail) {
  const suffix = detail ? `\uFF1A${detail}` : "";
  if (status === 401 || status === 403) return new ProviderRequestError(`\u8BED\u97F3\u670D\u52A1\u8BA4\u8BC1\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 API Key \u4E0E\u6743\u9650${suffix}`, status, "auth");
  if (status === 404) return new ProviderRequestError(`\u8BED\u97F3\u670D\u52A1\u63A5\u53E3\u4E0D\u5B58\u5728\uFF0C\u8BF7\u68C0\u67E5 Base URL \u4E0E\u6A21\u578B${suffix}`, status, "not_found");
  if (status === 429) return new ProviderRequestError(`\u8BED\u97F3\u670D\u52A1\u9650\u6D41\u6216\u4F59\u989D\u4E0D\u8DB3\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5${suffix}`, status, "rate_limited");
  return new ProviderRequestError(`\u8BED\u97F3\u670D\u52A1\u8FD4\u56DE HTTP ${status}${suffix}`, status, "upstream");
}
async function fetchChecked(url, init, cfg, fallbackTimeout = 9e4, signal) {
  let res;
  const timeout = AbortSignal.timeout(timeoutMs(cfg, fallbackTimeout));
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
  try {
    res = await fetch(url, { ...init, signal: combined });
  } catch (e) {
    if (signal?.aborted) throw new ProviderRequestError("\u8BF7\u6C42\u5DF2\u53D6\u6D88", void 0, "aborted");
    throw classifyFetchError(e);
  }
  if (!res.ok) throw upstreamHttpError(res.status, await readErrorBody(res, cfg.apiKey));
  return res;
}
async function readJson(res) {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch {
    throw new ProviderRequestError("\u8BED\u97F3\u670D\u52A1\u8FD4\u56DE\u4E86\u975E JSON \u54CD\u5E94", res.status, "bad_response");
  }
}
function extractSttText(parsed) {
  if (typeof parsed === "string") return parsed.trim();
  if (!isRecord2(parsed)) return "";
  if (typeof parsed.text === "string") return parsed.text.trim();
  if (isRecord2(parsed.data) && typeof parsed.data.text === "string") return parsed.data.text.trim();
  if (isRecord2(parsed.result) && typeof parsed.result.text === "string") return parsed.result.text.trim();
  const choices = parsed.choices;
  if (Array.isArray(choices)) {
    const msg = choices[0]?.message;
    if (isRecord2(msg)) {
      if (typeof msg.content === "string") return msg.content.trim();
      if (Array.isArray(msg.content)) return msg.content.map((p) => typeof p === "string" ? p : typeof p?.text === "string" ? p.text : "").join("").trim();
    }
  }
  if (Array.isArray(parsed.segments)) return parsed.segments.map((s) => typeof s?.text === "string" ? s.text : "").join("").trim();
  return "";
}
function mimeForFormat(format) {
  switch (format) {
    case "wav":
      return "audio/wav";
    case "opus":
      return "audio/ogg";
    case "aac":
      return "audio/aac";
    case "flac":
      return "audio/flac";
    default:
      return "audio/mpeg";
  }
}
function audioResultFromResponse(res, format, secret) {
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("application/json") || contentType.includes("text/html")) {
    return (async () => {
      const raw = await res.text();
      let detail = raw.slice(0, 300);
      try {
        const msg = extractUpstreamMessage(JSON.parse(raw));
        if (msg) detail = msg;
      } catch {
      }
      throw new ProviderRequestError(`\u8BED\u97F3\u5408\u6210\u670D\u52A1\u672A\u8FD4\u56DE\u97F3\u9891\uFF1A${sanitizeProviderError(detail, 240, secret)}`, res.status, "bad_response");
    })();
  }
  return (async () => {
    const audio = Buffer.from(await res.arrayBuffer());
    if (!audio.length) throw new ProviderRequestError("\u8BED\u97F3\u5408\u6210\u670D\u52A1\u8FD4\u56DE\u4E86\u7A7A\u97F3\u9891", void 0, "empty_result");
    const mime = contentType.includes("audio/") ? contentType.split(";")[0].trim() : mimeForFormat(format);
    return { audio, mime };
  })();
}
async function openAiStt(cfg, audio, opts) {
  const url = joinEndpoint(cfg.baseUrl, cfg.path, "/audio/transcriptions");
  const form = new FormData();
  const mime = opts.mime || "audio/wav";
  form.append("file", new Blob([new Uint8Array(audio)], { type: mime }), opts.filename || "speech.wav");
  form.append("model", cfg.model);
  const language = opts.language || cfg.language || "";
  const languageField = cfg.languageField === void 0 ? "language" : cfg.languageField;
  if (languageField && language && language !== "auto") form.append(languageField, language);
  const prompt = opts.prompt || cfg.prompt || "";
  if (prompt) form.append("prompt", prompt);
  for (const [k, v] of Object.entries(cfg.extraForm || {})) form.append(k, v);
  for (const [k, v] of Object.entries(cfg.extraBody || {})) {
    if (v === void 0 || v === null) continue;
    form.append(k, typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  const res = await fetchChecked(url, { method: "POST", headers: authHeaders(cfg), body: form }, cfg, 9e4);
  const raw = await res.text();
  let parsed = raw;
  try {
    parsed = JSON.parse(raw);
  } catch {
  }
  const text = extractSttText(parsed);
  if (!text) throw new ProviderRequestError("\u8BED\u97F3\u8BC6\u522B\u670D\u52A1\u8FD4\u56DE\u4E86\u7A7A\u7ED3\u679C", void 0, "empty_result");
  return text;
}
async function openAiTts(cfg, input, opts) {
  const url = joinEndpoint(cfg.baseUrl, cfg.path, "/audio/speech");
  const format = opts.responseFormat || cfg.responseFormat || "mp3";
  const voice = opts.voice ?? cfg.voice;
  const speed = opts.speed ?? cfg.speed;
  const body = { ...cfg.extraBody || {} };
  body.model = cfg.model;
  body.input = input;
  if (voice) body.voice = voice;
  body.response_format = format;
  if (typeof speed === "number" && Number.isFinite(speed)) body.speed = speed;
  if (cfg.instructions) body.instructions = cfg.instructions;
  const res = await fetchChecked(url, { method: "POST", headers: { "content-type": "application/json", ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 9e4, opts.signal);
  return audioResultFromResponse(res, format, cfg.apiKey);
}
async function xiaomiStt(cfg, audio, opts) {
  const url = joinEndpoint(cfg.baseUrl, cfg.path || "/chat/completions", "/chat/completions");
  const mime = opts.mime || "audio/wav";
  const body = {
    ...cfg.extraBody || {},
    model: cfg.model,
    messages: [{
      role: "user",
      content: [{ type: "input_audio", input_audio: { data: `data:${mime};base64,${audio.toString("base64")}` } }]
    }],
    stream: false
  };
  const language = opts.language || cfg.language || "";
  if (!body.asr_options && language && language !== "auto") body.asr_options = { language };
  const res = await fetchChecked(url, { method: "POST", headers: { "content-type": "application/json", ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 9e4);
  const parsed = await readJson(res);
  const text = extractSttText(parsed);
  if (!text) throw new ProviderRequestError("\u8BED\u97F3\u8BC6\u522B\u670D\u52A1\u8FD4\u56DE\u4E86\u7A7A\u7ED3\u679C", void 0, "empty_result");
  return text;
}
async function xiaomiTts(cfg, input, opts) {
  const url = joinEndpoint(cfg.baseUrl, cfg.path || "/chat/completions", "/chat/completions");
  const format = (opts.responseFormat || cfg.responseFormat || "wav") === "mp3" ? "mp3" : "wav";
  const voice = opts.voice || cfg.voice || "mimo_default";
  const messages = [];
  if (cfg.instructions) messages.push({ role: "user", content: cfg.instructions });
  messages.push({ role: "assistant", content: input });
  const extra = cfg.extraBody || {};
  const body = {
    ...extra,
    model: cfg.model,
    messages,
    stream: false,
    audio: { ...isRecord2(extra.audio) ? extra.audio : {}, format, voice }
  };
  const res = await fetchChecked(url, { method: "POST", headers: { "content-type": "application/json", ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 9e4, opts.signal);
  const parsed = await readJson(res);
  const data = parsed?.choices?.[0]?.message?.audio?.data;
  if (typeof data !== "string" || !data) throw new ProviderRequestError("\u8BED\u97F3\u5408\u6210\u670D\u52A1\u672A\u8FD4\u56DE\u97F3\u9891", res.status, "bad_response");
  const audio = Buffer.from(data, "base64");
  if (!audio.length) throw new ProviderRequestError("\u8BED\u97F3\u5408\u6210\u670D\u52A1\u8FD4\u56DE\u4E86\u7A7A\u97F3\u9891", void 0, "empty_result");
  return { audio, mime: mimeForFormat(format) };
}
async function elevenStt(cfg, audio, opts) {
  const url = joinEndpoint(cfg.baseUrl, cfg.path || "/v1/speech-to-text", "/v1/speech-to-text");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: opts.mime || "audio/wav" }), opts.filename || "speech.wav");
  form.append("model_id", cfg.model);
  const language = opts.language || cfg.language || "";
  const languageField = cfg.languageField === void 0 ? "language_code" : cfg.languageField;
  if (languageField && language && language !== "auto") form.append(languageField, language);
  for (const [k, v] of Object.entries(cfg.extraForm || {})) form.append(k, v);
  const res = await fetchChecked(url, { method: "POST", headers: authHeaders(cfg), body: form }, cfg, 9e4);
  const parsed = await readJson(res);
  const text = extractSttText(parsed);
  if (!text) throw new ProviderRequestError("\u8BED\u97F3\u8BC6\u522B\u670D\u52A1\u8FD4\u56DE\u4E86\u7A7A\u7ED3\u679C", void 0, "empty_result");
  return text;
}
async function elevenTts(cfg, input, opts) {
  const voice = opts.voice || cfg.voice;
  if (!voice) throw new ProviderRequestError("\u672A\u914D\u7F6E ElevenLabs Voice ID\uFF08\u586B\u5728 TTS \u7684 voice \u5B57\u6BB5\uFF09", void 0, "not_configured");
  const rawPath = cfg.path || "/v1/text-to-speech/{voice_id}/stream";
  const path = rawPath.includes("{voice_id}") ? rawPath.split("{voice_id}").join(encodeURIComponent(voice)) : `${rawPath.replace(/\/+$/, "")}/${encodeURIComponent(voice)}`;
  const format = opts.responseFormat || cfg.responseFormat || "mp3";
  const extra = { ...cfg.extraBody || {} };
  const outputFormat = typeof extra.output_format === "string" && extra.output_format ? extra.output_format : format === "wav" ? "wav_44100" : format === "opus" ? "opus_44100" : format === "flac" ? "flac" : "mp3_44100_128";
  delete extra.output_format;
  const u = new URL(joinEndpoint(cfg.baseUrl, path, path));
  u.searchParams.set("output_format", outputFormat);
  const body = { ...extra, text: input, model_id: cfg.model };
  if (typeof cfg.speed === "number" && Number.isFinite(cfg.speed)) {
    body.voice_settings = { ...isRecord2(extra.voice_settings) ? extra.voice_settings : {}, speed: cfg.speed };
  }
  const res = await fetchChecked(u.toString(), { method: "POST", headers: { "content-type": "application/json", ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 9e4, opts.signal);
  const mimeFormat = outputFormat.startsWith("wav") ? "wav" : outputFormat.startsWith("opus") ? "opus" : outputFormat.startsWith("flac") ? "flac" : "mp3";
  return audioResultFromResponse(res, mimeFormat, cfg.apiKey);
}
async function minimaxStt(cfg, audio, opts) {
  const url = joinEndpoint(cfg.baseUrl, cfg.path || "/v1/speech_to_text", "/v1/speech_to_text");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: opts.mime || "audio/wav" }), opts.filename || "speech.wav");
  form.append("model", cfg.model);
  form.append("response_format", "json");
  for (const [k, v] of Object.entries(cfg.extraForm || {})) form.append(k, v);
  const headers = { ...authHeaders(cfg) };
  const language = opts.language || cfg.language || "";
  const languageField = cfg.languageField === void 0 ? "language" : cfg.languageField;
  if (languageField && language && language !== "auto") headers[languageField] = language;
  const res = await fetchChecked(url, { method: "POST", headers, body: form }, cfg, 9e4);
  const parsed = await readJson(res);
  const text = extractSttText(parsed);
  if (!text) throw new ProviderRequestError("\u8BED\u97F3\u8BC6\u522B\u670D\u52A1\u8FD4\u56DE\u4E86\u7A7A\u7ED3\u679C", void 0, "empty_result");
  return text;
}
async function minimaxTts(cfg, input, opts) {
  const voice = opts.voice || cfg.voice;
  if (!voice) throw new ProviderRequestError("\u672A\u914D\u7F6E MiniMax \u97F3\u8272\uFF08voice\uFF09", void 0, "not_configured");
  const url = joinEndpoint(cfg.baseUrl, cfg.path || "/v1/t2a_v2", "/v1/t2a_v2");
  const format = opts.responseFormat || cfg.responseFormat || "mp3";
  const extra = { ...cfg.extraBody || {} };
  const audioSetting = { format, sample_rate: 32e3, bitrate: 128e3, channel: 1, ...isRecord2(extra.audio_setting) ? extra.audio_setting : {} };
  audioSetting.format = format;
  const voiceSetting = { ...isRecord2(extra.voice_setting) ? extra.voice_setting : {}, voice_id: voice };
  if (typeof cfg.speed === "number" && Number.isFinite(cfg.speed)) voiceSetting.speed = cfg.speed;
  delete extra.audio_setting;
  delete extra.voice_setting;
  const body = {
    ...extra,
    model: cfg.model,
    text: input,
    stream: false,
    output_format: "hex",
    voice_setting: voiceSetting,
    audio_setting: audioSetting
  };
  const res = await fetchChecked(url, { method: "POST", headers: { "content-type": "application/json", ...authHeaders(cfg) }, body: JSON.stringify(body) }, cfg, 9e4, opts.signal);
  const parsed = await readJson(res);
  const hex = parsed?.data?.audio;
  if (typeof hex !== "string" || !hex.trim()) {
    const msg = extractUpstreamMessage(parsed);
    throw new ProviderRequestError(`\u8BED\u97F3\u5408\u6210\u670D\u52A1\u672A\u8FD4\u56DE\u97F3\u9891${msg ? `\uFF1A${sanitizeProviderError(msg, 200, cfg.apiKey)}` : ""}`, res.status, "bad_response");
  }
  const clean = hex.replace(/\s+/g, "");
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) throw new ProviderRequestError("\u8BED\u97F3\u5408\u6210\u670D\u52A1\u8FD4\u56DE\u4E86\u65E0\u6CD5\u89E3\u7801\u7684\u97F3\u9891", res.status, "bad_response");
  const audio = Buffer.from(clean, "hex");
  if (!audio.length) throw new ProviderRequestError("\u8BED\u97F3\u5408\u6210\u670D\u52A1\u8FD4\u56DE\u4E86\u7A7A\u97F3\u9891", void 0, "empty_result");
  return { audio, mime: mimeForFormat(format) };
}
function sttConfig(provider) {
  const cfg = provider.stt;
  if (!cfg) throw new ProviderRequestError(`\u670D\u52A1\u5546 ${provider.id} \u672A\u914D\u7F6E STT`, void 0, "not_configured");
  return cfg;
}
function ttsConfig(provider) {
  const cfg = provider.tts;
  if (!cfg) throw new ProviderRequestError(`\u670D\u52A1\u5546 ${provider.id} \u672A\u914D\u7F6E TTS`, void 0, "not_configured");
  return cfg;
}
async function callStt(provider, audio, opts = {}) {
  const cfg = sttConfig(provider);
  if (!audio.length) throw new ProviderRequestError("\u97F3\u9891\u4E3A\u7A7A", void 0, "bad_audio");
  switch (provider.protocol) {
    case "openai":
      return openAiStt(cfg, audio, opts);
    case "xiaomi-chat-audio":
      return xiaomiStt(cfg, audio, opts);
    case "elevenlabs":
      return elevenStt(cfg, audio, opts);
    case "minimax":
      return minimaxStt(cfg, audio, opts);
    default:
      throw new ProviderRequestError(`\u6682\u4E0D\u652F\u6301\u670D\u52A1\u5546\u534F\u8BAE\uFF1A${String(provider.protocol)}`, void 0, "unsupported_protocol");
  }
}
async function callTts(provider, input, opts = {}) {
  const cfg = ttsConfig(provider);
  const text = String(input ?? "").trim();
  if (!text) throw new ProviderRequestError("\u6717\u8BFB\u6587\u672C\u4E3A\u7A7A", void 0, "empty_text");
  switch (provider.protocol) {
    case "openai":
      return openAiTts(cfg, text, opts);
    case "xiaomi-chat-audio":
      return xiaomiTts(cfg, text, opts);
    case "elevenlabs":
      return elevenTts(cfg, text, opts);
    case "minimax":
      return minimaxTts(cfg, text, opts);
    default:
      throw new ProviderRequestError(`\u6682\u4E0D\u652F\u6301\u670D\u52A1\u5546\u534F\u8BAE\uFF1A${String(provider.protocol)}`, void 0, "unsupported_protocol");
  }
}
function describeProviderError(e) {
  if (e instanceof ProviderRequestError) return sanitizeProviderError(e.message, 300);
  return sanitizeProviderError(e, 300);
}

// src/segmenter.ts
var HARD_MAX = 180;
function cleanForSpeech(raw) {
  let s = raw.replace(/\r\n?/g, "\n");
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/`([^`]+)`/g, "$1");
  s = s.replace(/https?:\/\/\S+/g, "\u94FE\u63A5");
  s = s.replace(/[*_~]{1,3}/g, "");
  s = s.replace(/^\s{0,3}(#{1,6}|>|[-+*])\s+/gm, "");
  s = s.replace(/^\s*\d+[.)、]\s+/gm, "");
  s = s.replace(/[ \t]+/g, " ").replace(/\n+/g, " ").trim();
  return s;
}
var SentenceSegmenter = class {
  buffer = "";
  inFence = false;
  fenceMarker = "";
  feed(delta) {
    if (!delta) return [];
    const out = [];
    const text = String(delta).replace(/\r\n?/g, "\n");
    let pending = "";
    for (const line of text.split(/(?<=\n)/)) {
      const trimmed = line.trimStart();
      const fence = /^(`{3,}|~{3,})/.exec(trimmed);
      if (fence) {
        const marker = fence[1][0];
        if (!this.inFence) {
          this.inFence = true;
          this.fenceMarker = marker;
          pending += line;
        } else if (marker === this.fenceMarker) {
          this.inFence = false;
          this.fenceMarker = "";
        }
        continue;
      }
      if (this.inFence) continue;
      pending += line;
    }
    if (!pending) return out;
    this.buffer += pending;
    out.push(...this.drain(false));
    return out;
  }
  flush() {
    const out = this.drain(true);
    if (this.inFence) {
      this.inFence = false;
      this.fenceMarker = "";
    }
    return out;
  }
  drain(flush) {
    const out = [];
    let guard = 0;
    while (guard++ < 200) {
      const buf = this.buffer;
      if (!buf) break;
      let cut = -1;
      let cutLen = 1;
      for (let i = 0; i < buf.length; i++) {
        const ch = buf[i];
        if (ch === "\u3002" || ch === "\uFF01" || ch === "\uFF1F" || ch === "\uFF1B" || ch === "!" || ch === "?") {
          cut = i;
          cutLen = 1;
          while (cut + cutLen < buf.length && "\u201D\u2019\u300D\u300F\uFF09)\u3011]".includes(buf[cut + cutLen])) cutLen++;
          break;
        }
        if (ch === "\n") {
          cut = i;
          cutLen = 1;
          break;
        }
        if (ch === "." && (i + 1 >= buf.length || /\s/.test(buf[i + 1]))) {
          cut = i;
          cutLen = 1;
          break;
        }
      }
      if (cut < 0) {
        const m = /[.!](?=\s|$)/.exec(buf);
        if (m) {
          cut = m.index;
          cutLen = 1;
        }
      }
      if (cut < 0) {
        if (buf.length > HARD_MAX) {
          const window = buf.slice(0, HARD_MAX);
          const soft = Math.max(window.lastIndexOf("\uFF0C"), window.lastIndexOf(","), window.lastIndexOf(" "), window.lastIndexOf("\u3001"));
          cut = soft > 40 ? soft : HARD_MAX - 1;
          cutLen = 1;
        } else break;
      }
      const piece = buf.slice(0, cut + cutLen);
      this.buffer = buf.slice(cut + cutLen);
      this.emitPiece(piece, out);
    }
    if (flush && this.buffer.trim()) {
      this.emitPiece(this.buffer, out);
      this.buffer = "";
    }
    return out;
  }
  emitPiece(raw, out) {
    if (/^\s*\|.*\|\s*$/.test(raw) || /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(raw)) return;
    const cleaned = cleanForSpeech(raw);
    if (cleaned && /[\p{L}\p{N}]/u.test(cleaned)) out.push(cleaned);
  }
};

// src/presets.ts
var bearer = { apiKeyHeader: "Authorization", apiKeyPrefix: "Bearer " };
var PRESETS = [
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai",
    description: "OpenAI Audio API. Note: OpenAI announced the gpt-4o-mini-tts speech model will be retired on 2027-01-06; change the model or use another provider when that happens.",
    docsUrl: "https://platform.openai.com/docs/guides/speech-to-text",
    stt: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-transcribe", language: "zh", ...bearer },
    tts: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-tts", voice: "alloy", responseFormat: "mp3", ...bearer }
  },
  {
    id: "siliconflow",
    name: "SiliconFlow \u7845\u57FA\u6D41\u52A8",
    protocol: "openai",
    description: "\u7845\u57FA\u6D41\u52A8\uFF1ASenseVoice \u8BED\u97F3\u8BC6\u522B + CosyVoice2 \u8BED\u97F3\u5408\u6210\u3002",
    docsUrl: "https://docs.siliconflow.cn/",
    stt: { baseUrl: "https://api.siliconflow.cn/v1", model: "FunAudioLLM/SenseVoiceSmall", language: "", languageField: "", ...bearer },
    tts: { baseUrl: "https://api.siliconflow.cn/v1", model: "FunAudioLLM/CosyVoice2-0.5B", voice: "FunAudioLLM/CosyVoice2-0.5B:alex", responseFormat: "mp3", ...bearer }
  },
  {
    id: "groq",
    name: "Groq",
    protocol: "openai",
    description: "Groq\uFF1AWhisper \u8BED\u97F3\u8BC6\u522B + Orpheus \u8BED\u97F3\u5408\u6210\uFF08TTS \u76EE\u524D\u4EC5\u82F1\u8BED/\u963F\u62C9\u4F2F\u8BED\uFF0C\u4EC5 WAV\uFF0C\u5355\u6B21\u8F93\u5165 \u2264 200 \u5B57\u7B26\uFF09\u3002",
    docsUrl: "https://console.groq.com/docs/speech-to-text",
    stt: { baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo", language: "zh", ...bearer },
    tts: { baseUrl: "https://api.groq.com/openai/v1", model: "canopylabs/orpheus-v1-english", voice: "autumn", responseFormat: "wav", ...bearer }
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai",
    description: "OpenRouter\uFF1A\u540C\u4E00 Key \u53EF\u8DEF\u7531\u591A\u5BB6 STT \u4E0E TTS \u6A21\u578B\uFF08\u793A\u4F8B\uFF1AElevenLabs Scribe / Eleven v4\uFF09\u3002",
    docsUrl: "https://openrouter.ai/docs/guides/overview/multimodal/tts",
    stt: { baseUrl: "https://openrouter.ai/api/v1", model: "elevenlabs/scribe-v3", language: "zh", ...bearer },
    tts: { baseUrl: "https://openrouter.ai/api/v1", model: "elevenlabs/eleven-v4", voice: "george", responseFormat: "mp3", ...bearer }
  },
  {
    id: "fish-audio",
    name: "Fish Audio",
    protocol: "openai",
    description: "Fish Audio \u7684 OpenAI \u517C\u5BB9\u5C42\uFF08/compat/v1\uFF09\u3002TTS \u9ED8\u8BA4\u97F3\u8272\u9700\u628A voice \u7559\u7A7A\uFF1B\u672C\u9884\u8BBE\u663E\u5F0F\u8BF7\u6C42 mp3\u3002",
    docsUrl: "https://docs.fish.audio/developer-guide/compat/migrate-from-openai",
    stt: { baseUrl: "https://api.fish.audio/compat/v1", model: "fish-audio/transcribe-2-pro", language: "zh", ...bearer },
    tts: { baseUrl: "https://api.fish.audio/compat/v1", model: "fish-audio/s3-pro", voice: "", responseFormat: "mp3", extraBody: { voice: "" }, ...bearer }
  },
  {
    id: "xiaomi-mimo",
    name: "\u5C0F\u7C73 MiMo",
    protocol: "xiaomi-chat-audio",
    description: "\u5C0F\u7C73 MiMo \u8BED\u97F3\uFF1AASR \u6A21\u578B mimo-v2.5-asr\uFF0CTTS \u6A21\u578B mimo-v2.5-tts\uFF08\u8D70 /chat/completions \u97F3\u9891\u6269\u5C55\u534F\u8BAE\uFF09\u3002",
    docsUrl: "https://mimo.mi.com/docs/en-US/api/audio/tts-post.md",
    stt: { baseUrl: "https://api.xiaomimimo.com/v1", path: "/chat/completions", model: "mimo-v2.5-asr", language: "zh", apiKeyHeader: "api-key", apiKeyPrefix: "" },
    tts: { baseUrl: "https://api.xiaomimimo.com/v1", path: "/chat/completions", model: "mimo-v2.5-tts", voice: "Chloe", responseFormat: "wav", apiKeyHeader: "api-key", apiKeyPrefix: "" }
  },
  {
    id: "minimax",
    name: "MiniMax",
    protocol: "minimax",
    description: "MiniMax \u8BED\u97F3\uFF1A/v1/speech_to_text \u8BC6\u522B + /v1/t2a_v2 \u5408\u6210\uFF08\u8F93\u51FA hex \u7F16\u7801\u97F3\u9891\uFF09\u3002\u56FD\u9645\u7AD9\u9ED8\u8BA4 api.minimax.io\uFF0C\u56FD\u5185\u7AD9\u53EF\u628A Base URL \u6539\u4E3A https://api.minimax.cn\u3002",
    docsUrl: "https://platform.minimax.io/docs/api-reference/speech-to-text",
    stt: { baseUrl: "https://api.minimax.io", path: "/v1/speech_to_text", model: "asr-1.0", language: "zh", languageField: "language", ...bearer },
    tts: { baseUrl: "https://api.minimax.io", path: "/v1/t2a_v2", model: "speech-2.8-hd", voice: "Chinese (Mandarin)_Lyrical_Voice", responseFormat: "mp3", ...bearer, extraBody: { language_boost: "Chinese" } }
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    protocol: "elevenlabs",
    description: "ElevenLabs\uFF1AScribe \u8BED\u97F3\u8BC6\u522B + Eleven \u8BED\u97F3\u5408\u6210\uFF1BTTS \u7684 voice \u586B Voice ID\u3002",
    docsUrl: "https://elevenlabs.io/docs/api-reference/text-to-speech/convert",
    stt: { baseUrl: "https://api.elevenlabs.io", path: "/v1/speech-to-text", model: "scribe_v3", language: "zh", languageField: "language_code", apiKeyHeader: "xi-api-key", apiKeyPrefix: "" },
    tts: { baseUrl: "https://api.elevenlabs.io", path: "/v1/text-to-speech/{voice_id}/stream", model: "eleven_v4", voice: "JBFqnCBsd6RMkjVDRZzb", responseFormat: "mp3", apiKeyHeader: "xi-api-key", apiKeyPrefix: "" }
  },
  {
    id: "local-paraformer",
    name: "\u672C\u5730 Paraformer \u8F7B\u91CF\u8BC6\u522B\uFF08\u5185\u7F6E\uFF09",
    protocol: "local-paraformer",
    description: "\u63D2\u4EF6\u5185\u7F6E\u8F7B\u91CF\u4E2D\u6587\u8BC6\u522B\uFF1AParaformer-zh-small int8\uFF08\u7EA6 78 MB\uFF09\uFF0C\u4F53\u79EF\u5C0F\u3001\u542F\u52A8\u5FEB\u3002\u9996\u6B21\u4F7F\u7528\u9700\u5728\u8BBE\u7F6E\u9875\u70B9\u51FB\u4E0B\u8F7D\uFF1B\u4E5F\u53EF\u586B\u5199\u81EA\u5DF1\u7684\u6A21\u578B\u76EE\u5F55\u6216\u6539\u7528\u4E91\u7AEF/\u672C\u5730\u670D\u52A1\u3002",
    stt: { baseUrl: "", model: "paraformer-zh-small", language: "zh" }
  },
  {
    id: "local-sensevoice",
    name: "\u672C\u5730 SenseVoice \u9AD8\u7CBE\u5EA6\u8BC6\u522B\uFF08\u5185\u7F6E\uFF09",
    protocol: "local-sensevoice",
    description: "\u63D2\u4EF6\u5185\u7F6E\u9AD8\u7CBE\u5EA6\u8BC6\u522B\uFF1ASenseVoiceSmall int8\uFF08\u7EA6 239 MB\uFF0C\u652F\u6301\u4E2D/\u82F1/\u65E5/\u97E9/\u7CA4\u8BED\u5E76\u81EA\u52A8\u6DFB\u52A0\u6807\u70B9\uFF09\u3002\u9996\u6B21\u4F7F\u7528\u9700\u70B9\u51FB\u4E0B\u8F7D\uFF1B\u8FFD\u6C42\u66F4\u5C0F\u4F53\u79EF\u53EF\u9009 Paraformer \u8F7B\u91CF\u8BC6\u522B\u3002",
    stt: { baseUrl: "", model: "sensevoice-small", language: "zh" }
  },
  {
    id: "local-melo",
    name: "\u672C\u5730 MeloTTS \u4E2D\u82F1\u6717\u8BFB\uFF08\u8F7B\u91CF\uFF09",
    protocol: "local-melo",
    description: "\u63D2\u4EF6\u5185\u7F6E\u8F7B\u91CF\u5408\u6210\uFF1AMeloTTS \u4E2D\u82F1\u53CC\u8BED int8\uFF08\u7EA6 61 MB\uFF0C\u9ED8\u8BA4\u5973\u58F0\uFF0CMIT \u8BB8\u53EF\uFF09\u3002\u9996\u6B21\u4F7F\u7528\u9700\u70B9\u51FB\u4E0B\u8F7D\uFF1B\u4E5F\u53EF\u4EE5\u586B\u5199\u81EA\u5DF1\u7684\u6A21\u578B\u76EE\u5F55\u6216\u8FDE\u63A5\u672C\u5730 TTS \u670D\u52A1\u3002",
    tts: { baseUrl: "", model: "melo-tts-zh_en", voice: "default", responseFormat: "wav", speed: 1 }
  },
  {
    id: "local-vits",
    name: "\u672C\u5730 VITS \u4E2D\u6587\u6717\u8BFB\uFF08\u591A\u97F3\u8272\uFF09",
    protocol: "local-vits",
    description: "\u63D2\u4EF6\u5185\u7F6E\u672C\u5730\u5408\u6210\uFF1AVITS \u4E2D\u6587\u6A21\u578B vits-zh-ll\uFF08\u7EA6 116 MB\uFF0C\u542B 5 \u4E2A\u8BF4\u8BDD\u4EBA\uFF09\u3002\u9996\u6B21\u4F7F\u7528\u9700\u70B9\u51FB\u4E0B\u8F7D\uFF1B\u4E5F\u53EF\u4EE5\u586B\u5199\u81EA\u5DF1\u7684 VITS \u6A21\u578B\u76EE\u5F55\u6216\u8FDE\u63A5\u672C\u5730 TTS \u670D\u52A1\u3002",
    tts: { baseUrl: "", model: "vits-zh-ll", voice: "suyingxue", responseFormat: "wav", speed: 1 }
  },
  {
    id: "local-whisper-server",
    name: "\u672C\u5730 Whisper \u670D\u52A1\uFF08OpenAI \u517C\u5BB9\uFF09",
    protocol: "openai",
    description: "\u8FDE\u63A5\u672C\u673A\u8FD0\u884C\u7684 OpenAI \u517C\u5BB9\u8BED\u97F3\u8BC6\u522B\u670D\u52A1\uFF0C\u4F8B\u5982 whisper.cpp\u3001faster-whisper \u6216 LocalAI\u3002\u628A Base URL \u6539\u6210\u4F60\u7684\u672C\u5730\u670D\u52A1\u5730\u5740\u5373\u53EF\u3002",
    stt: { baseUrl: "http://127.0.0.1:8000/v1", model: "whisper-1", language: "zh" }
  },
  {
    id: "local-kokoro-server",
    name: "\u672C\u5730 Kokoro \u670D\u52A1\uFF08OpenAI \u517C\u5BB9\uFF09",
    protocol: "openai",
    description: "\u8FDE\u63A5\u672C\u673A\u8FD0\u884C\u7684 OpenAI \u517C\u5BB9\u8BED\u97F3\u5408\u6210\u670D\u52A1\uFF0C\u4F8B\u5982 Kokoro-FastAPI \u6216 LocalAI\uFF08\u9ED8\u8BA4 http://127.0.0.1:8880/v1\uFF09\u3002\u63D2\u4EF6\u4E0D\u4EE3\u7BA1\u8BE5\u670D\u52A1\uFF0C\u8BF7\u5148\u81EA\u884C\u542F\u52A8\u3002",
    tts: { baseUrl: "http://127.0.0.1:8880/v1", model: "kokoro", voice: "zf_xiaobei", responseFormat: "mp3" }
  }
];

// src/local.ts
import { createHash } from "node:crypto";
import { createReadStream, existsSync as existsSync2, readdirSync, renameSync as renameSync2, statSync, unlinkSync } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { delimiter, dirname as dirname2, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, fork } from "node:child_process";
var cachedWorkerRuntime = null;
function probeNodeRuntime(candidate) {
  if (!existsSync2(candidate)) return null;
  try {
    const out = execFileSync(candidate, ["-p", "JSON.stringify({ node: process.versions.node, electron: process.versions.electron || null })"], {
      encoding: "utf8",
      timeout: 2500,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "" }
    }).trim();
    const info = JSON.parse(out);
    if (info.electron || typeof info.node !== "string") return null;
    const major = Number(info.node.split(".")[0]);
    return Number.isFinite(major) && major >= 22 ? info.node : null;
  } catch {
    return null;
  }
}
function resolveWorkerRuntime() {
  if (cachedWorkerRuntime) return cachedWorkerRuntime;
  if (!process.versions.electron) {
    cachedWorkerRuntime = { execPath: process.execPath, source: "node", version: process.versions.node };
    return cachedWorkerRuntime;
  }
  const candidates = [];
  if (process.env.DSH_VOXI_NODE) candidates.push(process.env.DSH_VOXI_NODE);
  const nodeNames = process.platform === "win32" ? ["node.exe"] : ["node"];
  for (const dir of (process.env.PATH || "").split(delimiter)) {
    if (!dir) continue;
    for (const name2 of nodeNames) candidates.push(join2(dir, name2));
  }
  if (process.platform === "win32") {
    for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA ? join2(process.env.LOCALAPPDATA, "Programs") : void 0]) {
      if (base) candidates.push(join2(base, "nodejs", "node.exe"));
    }
    if (process.env.NVM_SYMLINK) candidates.push(join2(process.env.NVM_SYMLINK, "node.exe"));
  } else {
    candidates.push("/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node");
    const home = homedir2();
    candidates.push(join2(home, ".local/bin/node"), join2(home, ".volta/bin/node"), join2(home, ".asdf/shims/node"), join2(home, ".fnm/aliases/default/bin/node"));
    const nvmRoot = join2(home, ".nvm/versions/node");
    try {
      const versions = readdirSync(nvmRoot).filter((v) => /^v\d+\./.test(v)).sort((a, b) => {
        const pa = a.slice(1).split(".").map(Number);
        const pb = b.slice(1).split(".").map(Number);
        const pref = (v) => v[0] === 22 ? 0 : v[0] > 22 ? 1 : 2;
        return pref(pa) - pref(pb) || pb[0] - pa[0] || (pb[1] || 0) - (pa[1] || 0) || (pb[2] || 0) - (pa[2] || 0);
      });
      for (const v of versions) candidates.push(join2(nvmRoot, v, "bin", "node"));
    } catch {
    }
    const fnmRoot = join2(home, ".local/share/fnm/node-versions");
    try {
      for (const v of readdirSync(fnmRoot)) candidates.push(join2(fnmRoot, v, "installation/bin/node"));
    } catch {
    }
  }
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    const version = probeNodeRuntime(candidate);
    if (version) {
      cachedWorkerRuntime = { execPath: candidate, source: "system-node", version };
      return cachedWorkerRuntime;
    }
  }
  cachedWorkerRuntime = { execPath: process.execPath, source: "electron-fallback", version: process.versions.node };
  return cachedWorkerRuntime;
}
var VITS_VOICES = [
  { id: "suyingxue", label: "\u7D20\u6620\u96EA", sid: 0 },
  { id: "gunian", label: "\u987E\u5FF5", sid: 1 },
  { id: "fushiyu", label: "\u5085\u65AF\u9047", sid: 2 },
  { id: "bingjiao", label: "\u51B0\u5A07", sid: 3 },
  { id: "bazong", label: "\u9738\u603B", sid: 4 }
];
var VITS_FILES = [
  { name: "model.onnx", size: 121100803, sha256: "6c349bdd73dc928234dd7bc86929748bba32cd5264d32d915bf7b7aa0595965b" },
  { name: "lexicon.txt", size: 376868, sha256: "b3a82f16b286c424953dea3686039e7ab465fa8e15d87ef8abd0ec69175beb21" },
  { name: "tokens.txt", size: 331, sha256: "34b035b9aeb070df6188b022f29c00e0e142c7ade9f25611ced65db5e9cc8402" },
  { name: "G_multisperaker_latest.json", size: 2352, sha256: "f31e4bf23827c3528fdf090fd7b6fb8e63333709b80670d40fa864f1fa9fadf3" },
  { name: "date.fst", size: 59154, sha256: "eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718" },
  { name: "phone.fst", size: 88630, sha256: "1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7" },
  { name: "number.fst", size: 64482, sha256: "743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd" }
];
var SENSEVOICE_FILES = [
  { name: "model.int8.onnx", size: 239233841, sha256: "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51" },
  { name: "tokens.txt", size: 315894, sha256: "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc" }
];
var PARAFORMER_FILES = [
  { name: "model.int8.onnx", size: 81828675, sha256: "3ef6c19369b912f7caf3cef8e545c5ccd1a33d9d7ec792a46668dc41c4b229ec" },
  { name: "tokens.txt", size: 75352, sha256: "4b2d964e18b9cf139b473003b6698fb2ed9a2a5ec55b93daa677b28f578897aa" }
];
var MELO_FILES = [
  { name: "model.int8.onnx", size: 53517430, sha256: "f085f5079e05f039b800aeb542f5253c26a303211b0c6465d0d9387977855a63" },
  { name: "lexicon.txt", size: 6837671, sha256: "7236884b02435ac5d10cf69b4be40a61b45aa676b5300f0e412f185748fee528" },
  { name: "tokens.txt", size: 655, sha256: "d18664a7e12bd7ea1022ddaf951e534e136815016c5a809d6b64156bffb4369d" },
  { name: "date.fst", size: 59154, sha256: "eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718" },
  { name: "phone.fst", size: 88630, sha256: "1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7" },
  { name: "number.fst", size: 64482, sha256: "743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd" }
];
function sumBytes(files) {
  return files.reduce((n, f) => n + f.size, 0);
}
var LOCAL_MODEL_SPECS = {
  sensevoice: {
    id: "sensevoice",
    label: "SenseVoiceSmall \u672C\u5730\u8BC6\u522B",
    description: "\u963F\u91CC\u8FBE\u6469\u9662 SenseVoiceSmall\uFF08int8 ONNX\uFF09\u79BB\u7EBF\u8BED\u97F3\u8BC6\u522B\uFF0C\u652F\u6301\u4E2D\u6587\u3001\u82F1\u6587\u3001\u65E5\u8BED\u3001\u97E9\u8BED\u3001\u7CA4\u8BED\u3002",
    repo: "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
    revision: "2365baeacb507f821a0c8120fcee3d484dba7a07",
    files: SENSEVOICE_FILES,
    bytes: sumBytes(SENSEVOICE_FILES)
  },
  paraformer: {
    id: "paraformer",
    label: "Paraformer-zh-small \u8F7B\u91CF\u672C\u5730\u8BC6\u522B",
    description: "\u8F7B\u91CF\u4E2D\u6587\u79BB\u7EBF\u8BED\u97F3\u8BC6\u522B\uFF08Paraformer-zh-small int8 ONNX\uFF0C\u7EA6 78 MB\uFF09\uFF0C\u4F53\u79EF\u5C0F\u3001\u542F\u52A8\u5FEB\uFF0C\u9002\u5408\u65E5\u5E38\u8BED\u97F3\u6307\u4EE4\u3002",
    repo: "csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09",
    revision: "63ddc3cd0f2810b68289a7b3876e62ef5d53d6df",
    files: PARAFORMER_FILES,
    bytes: sumBytes(PARAFORMER_FILES)
  },
  vits: {
    id: "vits",
    label: "VITS \u4E2D\u6587\u6717\u8BFB",
    description: "sherpa-onnx VITS \u4E2D\u6587\u8BED\u97F3\u5408\u6210\u6A21\u578B\uFF08vits-zh-ll\uFF0C\u7EA6 116 MB\uFF0C5 \u4E2A\u8BF4\u8BDD\u4EBA\uFF09\uFF0C\u591A\u97F3\u8272\u79BB\u7EBF\u53EF\u7528\u3002",
    repo: "csukuangfj/sherpa-onnx-vits-zh-ll",
    revision: "7ddf37bcacf05ed56afee360d96835be633a5265",
    files: VITS_FILES,
    bytes: sumBytes(VITS_FILES)
  },
  melo: {
    id: "melo",
    label: "MeloTTS \u4E2D\u82F1\u6717\u8BFB\uFF08\u8F7B\u91CF\uFF09",
    description: "MeloTTS \u4E2D\u82F1\u53CC\u8BED\u79BB\u7EBF\u8BED\u97F3\u5408\u6210\uFF08int8 ONNX\uFF0C\u7EA6 61 MB\uFF0C\u9ED8\u8BA4\u5973\u58F0\uFF09\uFF0C\u4E0A\u6E38 MIT \u8BB8\u53EF\uFF0C\u4F53\u79EF\u66F4\u5C0F\u3002",
    repo: "csukuangfj/vits-melo-tts-zh_en",
    revision: "a0d5c6a264c0ef92d70d8661d8cc502d79627cd6",
    files: MELO_FILES,
    bytes: sumBytes(MELO_FILES)
  }
};
function localModelsRoot() {
  const env = process.env.DSH_VOXI_MODELS || process.env.DSH_CLOUD_VOICE_MODELS;
  if (env) return env;
  const home = process.env.DSH_HOME || join2(homedir2(), ".dsh");
  const primary = join2(home, "voxi", "models");
  const legacy = join2(home, "cloud-voice", "models");
  return !existsSync2(primary) && existsSync2(legacy) ? legacy : primary;
}
function vitsSpeakerSid(voice) {
  const raw = String(voice ?? "").trim().toLowerCase();
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return VITS_VOICES.some((v) => v.sid === n) ? n : 0;
  }
  const hit = VITS_VOICES.find((v) => v.id === raw || v.label === String(voice ?? "").trim());
  return hit ? hit.sid : 0;
}
async function sha256File(path) {
  return await new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}
function abortError() {
  const e = new Error("\u8BF7\u6C42\u5DF2\u53D6\u6D88");
  e.name = "AbortError";
  return e;
}
var EngineWorker = class {
  child = null;
  ready = null;
  seq = 0;
  pending = /* @__PURE__ */ new Map();
  engine;
  workerScript;
  paths;
  runtimeExecPath;
  constructor(engine, workerScript, paths, runtimeExecPath = process.execPath) {
    this.engine = engine;
    this.workerScript = workerScript;
    this.paths = paths;
    this.runtimeExecPath = runtimeExecPath;
  }
  failAll(error) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
  }
  ensure() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      let child;
      try {
        child = fork(this.workerScript, [], { serialization: "json", stdio: ["ignore", "ignore", "ignore", "ipc"], execPath: this.runtimeExecPath });
      } catch (e) {
        this.ready = null;
        reject(e);
        return;
      }
      this.child = child;
      const initId = ++this.seq;
      const timer = setTimeout(() => {
        this.failAll(new Error("\u672C\u5730\u8BED\u97F3\u5F15\u64CE\u52A0\u8F7D\u8D85\u65F6"));
        try {
          child.kill();
        } catch {
        }
      }, 12e4);
      this.pending.set(initId, {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
        timer
      });
      child.on("message", (msg) => this.onMessage(msg));
      child.on("error", (e) => {
        if (this.child === child) {
          this.child = null;
          this.ready = null;
        }
        this.failAll(e instanceof Error ? e : new Error(String(e)));
      });
      child.on("exit", () => {
        if (this.child === child) {
          this.child = null;
          this.ready = null;
        }
        this.failAll(new Error("\u672C\u5730\u8BED\u97F3\u5F15\u64CE\u8FDB\u7A0B\u5DF2\u9000\u51FA"));
      });
      try {
        child.send({ id: initId, type: "init", engine: this.engine, paths: this.paths });
      } catch (e) {
        this.failAll(e);
      }
    });
    return this.ready;
  }
  onMessage(msg) {
    if (!msg || typeof msg.id !== "number") return;
    const pending = this.pending.get(msg.id);
    if (!pending) return;
    this.pending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.ok) pending.resolve(msg);
    else pending.reject(new Error(String(msg.error || "\u672C\u5730\u8BED\u97F3\u5F15\u64CE\u51FA\u9519")));
  }
  async request(payload, timeoutMs2, signal) {
    try {
      await this.ensure();
    } catch (e) {
      this.kill();
      throw e;
    }
    if (signal?.aborted) throw abortError();
    const child = this.child;
    if (!child) throw new Error("\u672C\u5730\u8BED\u97F3\u5F15\u64CE\u672A\u542F\u52A8");
    const id = ++this.seq;
    return await new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      const timer = setTimeout(() => {
        this.pending.delete(id);
        cleanup();
        try {
          child.kill();
        } catch {
        }
        reject(new Error("\u672C\u5730\u8BED\u97F3\u5F15\u64CE\u5904\u7406\u8D85\u65F6"));
      }, timeoutMs2);
      const onAbort = () => {
        if (!this.pending.delete(id)) return;
        cleanup();
        try {
          child.kill();
        } catch {
        }
        reject(abortError());
      };
      this.pending.set(id, {
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
        timer
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        child.send({ ...payload, id });
      } catch (e) {
        this.pending.delete(id);
        cleanup();
        reject(e);
      }
    });
  }
  kill() {
    const child = this.child;
    this.child = null;
    this.ready = null;
    this.failAll(new Error("\u672C\u5730\u8BED\u97F3\u5F15\u64CE\u5DF2\u5173\u95ED"));
    try {
      child?.kill();
    } catch {
    }
  }
};
var LocalSpeech = class {
  root;
  workerScript;
  workerExecPath;
  broadcast;
  fetchImpl;
  configuredMirrors;
  jobs = /* @__PURE__ */ new Map();
  workers = /* @__PURE__ */ new Map();
  statuses;
  lastEmit = /* @__PURE__ */ new Map();
  constructor(opts = {}) {
    this.root = opts.modelRoot || localModelsRoot();
    this.workerScript = opts.workerPath || join2(dirname2(fileURLToPath(import.meta.url)), "local-worker.cjs");
    this.workerExecPath = opts.workerExecPath || resolveWorkerRuntime().execPath;
    this.broadcast = opts.broadcast;
    this.fetchImpl = opts.fetchImpl || fetch;
    this.configuredMirrors = opts.mirrors;
    const make = (spec) => ({
      engine: spec.id,
      label: spec.label,
      description: spec.description,
      installed: false,
      phase: "idle",
      completedBytes: 0,
      totalBytes: spec.bytes
    });
    this.statuses = Object.fromEntries(
      Object.keys(LOCAL_MODEL_SPECS).map((id) => [id, make(LOCAL_MODEL_SPECS[id])])
    );
    for (const id of Object.keys(this.statuses)) {
      if (this.isInstalled(id)) Object.assign(this.statuses[id], { installed: true, phase: "ready", completedBytes: this.statuses[id].totalBytes });
    }
  }
  isInstalled(id) {
    const dir = join2(this.root, id);
    try {
      return LOCAL_MODEL_SPECS[id].files.every((f) => {
        const p = join2(dir, f.name);
        return existsSync2(p) && statSync(p).size === f.size;
      });
    } catch {
      return false;
    }
  }
  modelStatus(id) {
    const current = this.statuses[id];
    if (!this.jobs.has(id)) {
      const installed = this.isInstalled(id);
      if (installed) return { ...current, installed: true, phase: "ready", error: void 0, file: void 0, completedBytes: current.totalBytes };
      if (current.phase === "ready") return { ...current, installed: false, phase: "idle", completedBytes: 0, file: void 0 };
    }
    return { ...current };
  }
  modelStatuses() {
    return Object.keys(LOCAL_MODEL_SPECS).map((id) => this.modelStatus(id));
  }
  emitModel(id) {
    this.lastEmit.set(id, Date.now());
    try {
      this.broadcast?.("model", this.modelStatus(id));
    } catch {
    }
  }
  updateStatus(id, patch, emit = true) {
    this.statuses[id] = { ...this.statuses[id], ...patch };
    if (emit) this.emitModel(id);
  }
  updateProgress(id, patch) {
    this.statuses[id] = { ...this.statuses[id], ...patch };
    const now = Date.now();
    if (now - (this.lastEmit.get(id) ?? 0) >= 200) this.emitModel(id);
  }
  mirrorList() {
    if (this.configuredMirrors && this.configuredMirrors.length > 0) return this.configuredMirrors.map((m) => m.replace(/\/+$/, ""));
    const env = process.env.DSH_VOXI_MODEL_MIRROR || process.env.DSH_CLOUD_VOICE_MODEL_MIRROR;
    if (env && env.trim()) return env.split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
    return null;
  }
  async pickMirrors(spec, signal) {
    const configured = this.mirrorList();
    if (configured) return configured;
    const bases = ["https://huggingface.co", "https://hf-mirror.com"];
    const probe = async (base) => {
      try {
        const res = await this.fetchImpl(`${base}/${spec.repo}/resolve/${spec.revision}/${spec.files[0].name}`, {
          method: "HEAD",
          redirect: "follow",
          signal: AbortSignal.any([signal, AbortSignal.timeout(4e3)])
        });
        return res.ok ? base : null;
      } catch {
        return null;
      }
    };
    const ok = (await Promise.all(bases.map(probe))).filter((b) => Boolean(b));
    return ok.length > 0 ? ok : bases;
  }
  async downloadFile(spec, file, dest, mirrors, signal, onProgress) {
    const part = `${dest}.part`;
    let lastError = null;
    for (const mirror of mirrors) {
      try {
        if (signal.aborted) throw abortError();
        const url = `${mirror}/${spec.repo}/resolve/${spec.revision}/${file.name}`;
        const res = await this.fetchImpl(url, {
          redirect: "follow",
          headers: { "user-agent": "dsh-voxi" },
          signal: AbortSignal.any([signal, AbortSignal.timeout(15 * 60 * 1e3)])
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        await mkdir(dirname2(part), { recursive: true });
        const fh = await open(part, "w");
        let written = 0;
        let last = 0;
        try {
          for await (const chunk of res.body) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            await fh.write(buf);
            written += buf.length;
            if (file.size && written > file.size) throw new Error("\u4E0B\u8F7D\u5185\u5BB9\u8D85\u8FC7\u9884\u671F\u5927\u5C0F");
            const now = Date.now();
            if (now - last > 180) {
              last = now;
              onProgress(written);
            }
          }
        } finally {
          await fh.close();
        }
        if (file.size && written !== file.size) throw new Error(`\u6587\u4EF6\u5927\u5C0F\u4E0D\u7B26\uFF08${written}/${file.size}\uFF09`);
        renameSync2(part, dest);
        return;
      } catch (e) {
        lastError = e;
        try {
          if (existsSync2(part)) unlinkSync(part);
        } catch {
        }
        if (signal.aborted) throw abortError();
      }
    }
    throw new Error(`\u4E0B\u8F7D ${file.name} \u5931\u8D25\uFF1A${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }
  /** Download and verify the model files for one local engine. Idempotent; safe to call repeatedly. */
  prepare(id) {
    const existing = this.jobs.get(id);
    if (existing) return existing.promise;
    const spec = LOCAL_MODEL_SPECS[id];
    const dir = join2(this.root, id);
    const controller = new AbortController();
    this.updateStatus(id, { installed: false, phase: "checking", file: void 0, completedBytes: 0, error: void 0 });
    const run = async () => {
      try {
        await mkdir(dir, { recursive: true });
        const mirrors = await this.pickMirrors(spec, controller.signal);
        let done = 0;
        for (const file of spec.files) {
          if (controller.signal.aborted) throw abortError();
          const dest = join2(dir, file.name);
          let ok = false;
          if (existsSync2(dest) && statSync(dest).size === file.size) {
            if (!file.sha256 || await sha256File(dest) === file.sha256) ok = true;
          }
          if (!ok) {
            this.updateStatus(id, { phase: "downloading", file: file.name, completedBytes: done });
            await this.downloadFile(spec, file, dest, mirrors, controller.signal, (written) => {
              this.updateProgress(id, { phase: "downloading", file: file.name, completedBytes: done + written });
            });
            if (file.sha256) {
              this.updateStatus(id, { phase: "verifying", file: file.name });
              const hash = await sha256File(dest);
              if (hash !== file.sha256) {
                try {
                  unlinkSync(dest);
                } catch {
                }
                throw new Error(`${file.name} \u6821\u9A8C\u5931\u8D25`);
              }
            }
          }
          done += file.size;
          this.updateStatus(id, { phase: "downloading", file: void 0, completedBytes: done });
        }
        if (!this.isInstalled(id)) throw new Error("\u6A21\u578B\u6587\u4EF6\u4E0D\u5B8C\u6574");
        this.updateStatus(id, { installed: true, phase: "ready", file: void 0, completedBytes: spec.bytes, error: void 0 });
      } catch (e) {
        const aborted = controller.signal.aborted;
        this.updateStatus(id, {
          phase: aborted ? "idle" : "error",
          installed: false,
          file: void 0,
          error: aborted ? void 0 : (e instanceof Error ? e.message : String(e)).slice(0, 300)
        });
      } finally {
        this.jobs.delete(id);
        this.emitModel(id);
      }
    };
    const promise = run();
    this.jobs.set(id, { controller, promise });
    return promise;
  }
  resolveDir(modelDir) {
    const raw = modelDir.trim();
    if (raw === "~") return homedir2();
    if (raw.startsWith("~/")) return join2(homedir2(), raw.slice(2));
    return raw;
  }
  enginePaths(engine, dir) {
    if (engine === "vits" || engine === "melo") {
      const fst = (name2) => {
        const p = join2(dir, name2);
        return existsSync2(p) ? p : "";
      };
      const full2 = join2(dir, "model.onnx");
      const int82 = join2(dir, "model.int8.onnx");
      const model2 = existsSync2(full2) ? full2 : int82;
      return {
        model: model2,
        lexicon: join2(dir, "lexicon.txt"),
        tokens: join2(dir, "tokens.txt"),
        date: fst("date.fst"),
        phone: fst("phone.fst"),
        number: fst("number.fst")
      };
    }
    const int8 = join2(dir, "model.int8.onnx");
    const full = join2(dir, "model.onnx");
    const model = existsSync2(int8) ? int8 : existsSync2(full) ? full : int8;
    return { model, tokens: join2(dir, "tokens.txt") };
  }
  checkCustomDir(engine, modelDir) {
    const dir = this.resolveDir(modelDir);
    const missing = [];
    if (engine === "vits" || engine === "melo") {
      if (!existsSync2(join2(dir, "model.onnx")) && !existsSync2(join2(dir, "model.int8.onnx"))) missing.push("model.onnx \u6216 model.int8.onnx");
      for (const f of ["lexicon.txt", "tokens.txt"]) if (!existsSync2(join2(dir, f))) missing.push(f);
    } else {
      if (!existsSync2(join2(dir, "model.int8.onnx")) && !existsSync2(join2(dir, "model.onnx"))) missing.push("model.int8.onnx");
      if (!existsSync2(join2(dir, "tokens.txt"))) missing.push("tokens.txt");
    }
    if (missing.length) throw new ProviderRequestError(`\u81EA\u5B9A\u4E49\u6A21\u578B\u76EE\u5F55 ${dir} \u7F3A\u5C11\u6587\u4EF6\uFF1A${missing.join("\u3001")}`, 400, "invalid_model_dir");
    return dir;
  }
  assertReady(id, modelDir) {
    if (modelDir && modelDir.trim()) return this.checkCustomDir(id, modelDir);
    if (this.isInstalled(id)) return join2(this.root, id);
    const spec = LOCAL_MODEL_SPECS[id];
    throw new ProviderRequestError(`\u672C\u5730\u6A21\u578B\u300C${spec.label}\u300D\u5C1A\u672A\u51C6\u5907\uFF1A\u8BF7\u5728 \u8BBE\u7F6E \u2192 Voxi \u8BED\u97F3 \u4E2D\u70B9\u51FB\u201C\u4E0B\u8F7D\u5E76\u51C6\u5907\u672C\u5730\u6A21\u578B\u201D\uFF0C\u6216\u586B\u5199\u4F60\u81EA\u5DF1\u7684\u6A21\u578B\u76EE\u5F55`, 400, "model_not_prepared");
  }
  workerFor(id, dir) {
    const key = `${id}:${dir}`;
    const existing = this.workers.get(key);
    if (existing) return existing;
    const worker = new EngineWorker(id === "melo" ? "vits" : id, this.workerScript, this.enginePaths(id, dir), this.workerExecPath);
    this.workers.set(key, worker);
    return worker;
  }
  /** Transcribe one 16 kHz mono PCM WAV utterance with a local ASR model. */
  async transcribe(audio, opts = {}) {
    const engine = opts.engine || "sensevoice";
    const dir = this.assertReady(engine, opts.modelDir);
    const result = await this.workerFor(engine, dir).request({ type: "transcribe", audioBase64: audio.toString("base64") }, 18e4, opts.signal);
    return String(result?.text || "").trim();
  }
  /** Synthesize one sentence with a local VITS-family model (VITS zh-ll or MeloTTS) and return a WAV file. */
  async synthesize(text, opts = {}) {
    const engine = opts.engine || "vits";
    const dir = this.assertReady(engine, opts.modelDir);
    const sid = engine === "melo" ? 0 : vitsSpeakerSid(opts.voice);
    const speed = Math.min(2, Math.max(0.5, Number(opts.speed ?? 1) || 1));
    let result;
    try {
      result = await this.workerFor(engine, dir).request({ type: "synthesize", text, sid, speed }, 18e4, opts.signal);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/external buffers are not allowed/i.test(message) && process.versions.electron && this.workerExecPath === process.execPath) {
        throw new ProviderRequestError("\u672C\u5730\u6717\u8BFB\u5F15\u64CE\u4E0E\u5F53\u524D DSH \u684C\u9762\u7AEF\u5185\u7F6E\u8FD0\u884C\u65F6\uFF08Electron\uFF09\u4E0D\u517C\u5BB9\u3002\u8BF7\u5B89\u88C5 Node.js 22+ \u5E76\u786E\u4FDD\u7EC8\u7AEF\u4E2D `node -v` \u53EF\u7528\uFF0C\u6216\u8BBE\u7F6E\u73AF\u5883\u53D8\u91CF DSH_VOXI_NODE \u6307\u5411 node \u53EF\u6267\u884C\u6587\u4EF6\uFF0C\u7136\u540E\u91CD\u542F DSH\u3002", void 0, "tts_runtime_incompatible");
      }
      throw e;
    }
    const audio = Buffer.from(String(result?.wavBase64 || ""), "base64");
    if (!audio.length) throw new ProviderRequestError("\u672C\u5730\u8BED\u97F3\u5408\u6210\u8FD4\u56DE\u4E86\u7A7A\u97F3\u9891", void 0, "empty_result");
    return { audio, mime: "audio/wav" };
  }
  dispose() {
    for (const job of this.jobs.values()) {
      try {
        job.controller.abort();
      } catch {
      }
    }
    this.jobs.clear();
    for (const worker of this.workers.values()) worker.kill();
    this.workers.clear();
  }
};

// src/index.ts
var name = "dsh-voxi";
var inject = ["webServer"];
var BASE = "/voxi";
var LEGACY_BASE = "/cloud-voice";
var MAX_JSON_BYTES = 256 * 1024;
var MAX_STT_BODY_BYTES = 16 * 1024 * 1024;
var MAX_TTS_PREVIEW_CHARS = 2e3;
var HttpError = class extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
};
function sendJson(res, status, data) {
  if (res.headersSent) {
    try {
      res.end();
    } catch {
    }
    return;
  }
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store"
  });
  res.end(body);
}
function sendAudio(res, audio, mime) {
  res.writeHead(200, {
    "content-type": mime || "audio/mpeg",
    "content-length": String(audio.length),
    "cache-control": "no-store"
  });
  res.end(audio);
}
function sendError(res, e) {
  if (res.headersSent) {
    try {
      res.end();
    } catch {
    }
    return;
  }
  if (e instanceof HttpError) return sendJson(res, e.status, { ok: false, code: e.code, error: e.message });
  if (e instanceof SettingsError) return sendJson(res, 400, { ok: false, code: "invalid_settings", error: e.message });
  if (e instanceof ProviderRequestError) return sendJson(res, e.code === "model_not_prepared" || e.code === "invalid_model_dir" ? 400 : 502, { ok: false, code: e.code || "provider_error", error: describeProviderError(e) });
  console.warn("[dsh-voxi] request failed:", sanitizeProviderError(e));
  sendJson(res, 500, { ok: false, code: "internal", error: "internal error" });
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.host === req.headers.host;
  } catch {
    return false;
  }
}
function assertSameOrigin(req) {
  if (sameOrigin(req)) return;
  throw new HttpError(403, "cross_origin", "cross-origin request denied");
}
function assertPost(req) {
  if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "POST required");
  assertSameOrigin(req);
}
async function readJson2(req, maxBytes = MAX_JSON_BYTES) {
  const declared = Number(req.headers["content-length"] || 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new HttpError(413, "too_large", "request body is too large");
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new HttpError(413, "too_large", "request body is too large");
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "bad_json", "invalid JSON body");
  }
}
function requireRecord(v, what = "JSON body") {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new HttpError(400, "bad_request", `${what} must be a JSON object`);
  return v;
}
function cleanSessionId(v) {
  if (typeof v !== "string") throw new HttpError(400, "bad_session", "sessionId must be a string");
  const s = v.trim();
  if (!s || s.length > 200 || /[\u0000-\u001f\u007f]/.test(s)) throw new HttpError(400, "bad_session", "sessionId is invalid");
  return s;
}
function apply(ctx) {
  let loaded = loadSettings(settingsFilePath());
  let settings = loaded.settings;
  const settingsWarning = loaded.warning ?? null;
  let activeVoiceSession = null;
  let speakEpoch = 0;
  let streamSeq = 0;
  let audioSeq = 0;
  let ttsPumping = false;
  const ttsQueue = [];
  const ttsControllers = /* @__PURE__ */ new Set();
  const sseClients = /* @__PURE__ */ new Set();
  let sseEmptyTimer = null;
  const turnBySession = /* @__PURE__ */ new Map();
  const mutedTurn = /* @__PURE__ */ new Map();
  const mutedStream = /* @__PURE__ */ new Map();
  const currentStreamBySession = /* @__PURE__ */ new Map();
  let lastTtsError = { key: "", at: 0 };
  const broadcast = (event, payload) => {
    const frame = `event: ${event}
data: ${JSON.stringify(payload)}

`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  };
  const localSpeech = new LocalSpeech({ broadcast });
  ctx.effect(() => () => {
    localSpeech.dispose();
  }, "voxi local speech");
  const persist = (next) => {
    saveSettings(next, settingsFilePath());
    settings = next;
  };
  const clearMute = (sessionId) => {
    if (sessionId) {
      mutedTurn.delete(sessionId);
      mutedStream.delete(sessionId);
    } else {
      mutedTurn.clear();
      mutedStream.clear();
    }
  };
  const isSuppressed = (sessionId, streamId, turn) => {
    if (!mutedTurn.has(sessionId) && !mutedStream.has(sessionId)) return false;
    if (mutedTurn.has(sessionId)) {
      const mt = mutedTurn.get(sessionId);
      if (mt !== null && mt !== void 0 && turn !== void 0) {
        if (turn !== mt) {
          mutedTurn.delete(sessionId);
          mutedStream.delete(sessionId);
          return false;
        }
        return true;
      }
      if (mt !== null && mt !== void 0) {
        return false;
      }
    }
    const ms = mutedStream.get(sessionId);
    if (ms === void 0) return false;
    if (streamId !== ms) {
      mutedStream.delete(sessionId);
      if (mutedTurn.get(sessionId) === null) mutedTurn.delete(sessionId);
      return false;
    }
    return true;
  };
  const suppressCurrent = (sessionId) => {
    const turn = turnBySession.get(sessionId);
    if (turn !== void 0) {
      mutedTurn.set(sessionId, turn);
      mutedStream.delete(sessionId);
    } else {
      mutedTurn.set(sessionId, null);
      mutedStream.set(sessionId, currentStreamBySession.get(sessionId) ?? -1);
    }
  };
  const abortTtsRequests = () => {
    for (const c of ttsControllers) {
      try {
        c.abort();
      } catch {
      }
    }
    ttsControllers.clear();
  };
  const deactivate = () => {
    activeVoiceSession = null;
    speakEpoch += 1;
    ttsQueue.length = 0;
    abortTtsRequests();
    clearMute();
    broadcast("mode", { active: null });
  };
  const enqueueSpeech = (sessionId, streamId, text) => {
    if (settings.behavior.readAloud === "off") return;
    const turn = turnBySession.get(sessionId);
    if (isSuppressed(sessionId, streamId, turn)) return;
    if (!/[\p{L}\p{N}]/u.test(text)) return;
    if (ttsQueue.length >= 60) {
      if (ttsQueue.length === 60) broadcast("tts-error", { sessionId, code: "queue_overflow", message: "\u6717\u8BFB\u961F\u5217\u8FC7\u957F\uFF0C\u5DF2\u8DF3\u8FC7\u90E8\u5206\u53E5\u5B50" });
      return;
    }
    ttsQueue.push({ sessionId, streamId, turn, epoch: speakEpoch, text, seq: ++audioSeq });
    void pumpTtsQueue();
  };
  const pumpTtsQueue = async () => {
    if (ttsPumping) return;
    ttsPumping = true;
    try {
      while (ttsQueue.length > 0) {
        const job = ttsQueue.shift();
        if (job.sessionId !== activeVoiceSession) continue;
        if (job.epoch !== speakEpoch) continue;
        if (isSuppressed(job.sessionId, job.streamId, job.turn)) continue;
        const provider = resolveProvider(settings, "tts");
        if (!provider || !provider.tts) {
          broadcast("tts-error", { sessionId: job.sessionId, code: "tts_not_configured", message: "\u5C1A\u672A\u914D\u7F6E TTS \u670D\u52A1\u5546\uFF0C\u8BF7\u5728 \u8BBE\u7F6E \u2192 Voxi \u8BED\u97F3 \u4E2D\u914D\u7F6E" });
          continue;
        }
        const controller = new AbortController();
        ttsControllers.add(controller);
        try {
          const localTtsEngine = provider.protocol === "local-vits" ? "vits" : provider.protocol === "local-melo" ? "melo" : null;
          const result = localTtsEngine ? await localSpeech.synthesize(job.text, { engine: localTtsEngine, voice: provider.tts.voice, speed: provider.tts.speed, modelDir: provider.tts.modelDir, signal: controller.signal }) : await callTts(provider, job.text, { signal: controller.signal });
          if (job.sessionId !== activeVoiceSession || job.epoch !== speakEpoch) continue;
          if (isSuppressed(job.sessionId, job.streamId, job.turn)) continue;
          broadcast("audio", {
            sessionId: job.sessionId,
            streamId: job.streamId,
            turn: job.turn,
            seq: job.seq,
            text: job.text,
            mime: result.mime,
            audio: result.audio.toString("base64"),
            final: true
          });
          lastTtsError = { key: "", at: 0 };
        } catch (e) {
          if (controller.signal.aborted || job.sessionId !== activeVoiceSession || job.epoch !== speakEpoch) continue;
          const message = describeProviderError(e);
          const key = `${job.sessionId}:${message}`;
          const now = Date.now();
          if (lastTtsError.key !== key || now - lastTtsError.at > 8e3) {
            lastTtsError = { key, at: now };
            broadcast("tts-error", { sessionId: job.sessionId, code: e instanceof ProviderRequestError ? e.code || "provider_error" : "tts_error", message });
          }
        } finally {
          ttsControllers.delete(controller);
        }
      }
    } finally {
      ttsPumping = false;
      if (ttsQueue.length > 0) void pumpTtsQueue();
    }
  };
  const tapStream = async function* (sessionId, inner) {
    const streamId = ++streamSeq;
    currentStreamBySession.set(sessionId, streamId);
    const segmenter = new SentenceSegmenter();
    let finishReason = null;
    let failed = false;
    const emit = (sentence) => {
      if (!sentence.trim()) return;
      enqueueSpeech(sessionId, streamId, sentence);
    };
    try {
      for await (const chunk of inner) {
        if (chunk && chunk.type === "text-delta" && typeof chunk.text === "string") {
          for (const sentence of segmenter.feed(chunk.text)) emit(sentence);
        }
        if (chunk && chunk.type === "finish") finishReason = chunk.reason;
        yield chunk;
      }
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      const aborted = Boolean(finishReason && typeof finishReason === "object" && finishReason.kind === "aborted");
      if (!aborted && !failed) for (const sentence of segmenter.flush()) emit(sentence);
      if (currentStreamBySession.get(sessionId) === streamId) currentStreamBySession.delete(sessionId);
    }
  };
  const route = (path, handler) => {
    for (const base of [BASE, LEGACY_BASE]) {
      ctx.effect(() => {
        try {
          return ctx.webServer.register({
            kind: "exact",
            path: `${base}${path}`,
            handler: (req, res) => {
              Promise.resolve().then(() => handler(req, res)).catch((e) => sendError(res, e));
            }
          });
        } catch (e) {
          if (base === BASE) throw e;
          console.warn(`[dsh-voxi] legacy route ${base}${path} was not registered:`, e instanceof Error ? e.message : e);
          return () => {
          };
        }
      });
    }
  };
  route("", (req, res) => {
    sendJson(res, 200, { ok: true, name, version: "0.3.1", active: activeVoiceSession });
  });
  route("/config", (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method_not_allowed", "GET required");
    sendJson(res, 200, {
      ok: true,
      version: "0.3.1",
      active: activeVoiceSession,
      settings: publicSettings(settings),
      presets: PRESETS,
      warning: settingsWarning
    });
  });
  route("/presets", (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method_not_allowed", "GET required");
    sendJson(res, 200, { ok: true, presets: PRESETS });
  });
  route("/settings", async (req, res) => {
    if (req.method === "GET" || req.method === "HEAD") {
      sendJson(res, 200, { ok: true, settings: publicSettings(settings) });
      return;
    }
    assertPost(req);
    const body = requireRecord(await readJson2(req));
    const next = mergeSettings(settings, body);
    persist(next);
    broadcast("settings", { updatedAt: Date.now() });
    sendJson(res, 200, { ok: true, settings: publicSettings(next) });
  });
  route("/toggle", async (req, res) => {
    assertPost(req);
    const body = requireRecord(await readJson2(req));
    const sessionId = cleanSessionId(body.sessionId);
    const on = body.on !== false;
    if (on) {
      if (activeVoiceSession !== sessionId) {
        activeVoiceSession = sessionId;
        speakEpoch += 1;
        ttsQueue.length = 0;
        abortTtsRequests();
        clearMute(sessionId);
        broadcast("mode", { active: sessionId });
      }
    } else if (activeVoiceSession === sessionId) {
      deactivate();
    }
    sendJson(res, 200, { ok: true, active: activeVoiceSession });
  });
  route("/cancel", async (req, res) => {
    assertPost(req);
    const body = requireRecord(await readJson2(req));
    const sessionId = cleanSessionId(body.sessionId);
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 40) : "stop";
    if (activeVoiceSession !== sessionId) {
      sendJson(res, 200, { ok: true, active: activeVoiceSession, ignored: true });
      return;
    }
    speakEpoch += 1;
    ttsQueue.length = 0;
    abortTtsRequests();
    if (reason === "barge-in") {
      const current = currentStreamBySession.get(sessionId);
      mutedTurn.delete(sessionId);
      if (current !== void 0) mutedStream.set(sessionId, current);
      else mutedStream.delete(sessionId);
    } else {
      suppressCurrent(sessionId);
    }
    broadcast("stopped", { sessionId, reason });
    sendJson(res, 200, { ok: true, active: activeVoiceSession });
  });
  route("/stream", (req, res) => {
    if (req.method !== "GET") throw new HttpError(405, "method_not_allowed", "GET required");
    if (sseEmptyTimer) {
      clearTimeout(sseEmptyTimer);
      sseEmptyTimer = null;
    }
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    res.write("retry: 2000\n\n");
    res.write(`event: mode
data: ${JSON.stringify({ active: activeVoiceSession, version: "0.3.1" })}

`);
    sseClients.add(res);
    const cleanup = () => {
      sseClients.delete(res);
      if (sseClients.size === 0 && activeVoiceSession !== null && !sseEmptyTimer) {
        sseEmptyTimer = setTimeout(() => {
          sseEmptyTimer = null;
          if (sseClients.size === 0 && activeVoiceSession !== null) deactivate();
        }, 15e3);
        sseEmptyTimer.unref?.();
      }
    };
    req.on("close", cleanup);
    res.on("close", cleanup);
  });
  route("/stt", async (req, res) => {
    assertPost(req);
    const body = requireRecord(await readJson2(req, MAX_STT_BODY_BYTES));
    const providerId = body.providerId === void 0 || body.providerId === null ? void 0 : String(body.providerId);
    const provider = resolveProvider(settings, "stt", providerId);
    if (!provider || !provider.stt) throw new HttpError(400, "stt_not_configured", "\u5C1A\u672A\u914D\u7F6E STT \u670D\u52A1\u5546\uFF0C\u8BF7\u5728 \u8BBE\u7F6E \u2192 Voxi \u8BED\u97F3 \u4E2D\u914D\u7F6E");
    if (typeof body.audioBase64 !== "string" || !body.audioBase64) throw new HttpError(400, "bad_audio", "audioBase64 is required");
    let audio;
    try {
      audio = Buffer.from(body.audioBase64, "base64");
    } catch {
      throw new HttpError(400, "bad_audio", "audioBase64 is invalid");
    }
    if (audio.length < 44 || audio.length > 12 * 1024 * 1024) throw new HttpError(413, "bad_audio", "audio must be a non-empty recording under 12 MiB");
    const mime = typeof body.mime === "string" ? body.mime.slice(0, 60) : "audio/wav";
    const requestedLanguage = typeof body.language === "string" ? body.language.slice(0, 20) : "";
    const language = requestedLanguage || provider.stt.language || settings.behavior.language;
    const prompt = typeof body.prompt === "string" ? body.prompt.slice(0, 1e3) : void 0;
    const localEngine = provider.protocol === "local-sensevoice" ? "sensevoice" : provider.protocol === "local-paraformer" ? "paraformer" : null;
    const text = localEngine ? await localSpeech.transcribe(audio, { engine: localEngine, modelDir: provider.stt.modelDir }) : await callStt(provider, audio, { language, mime, prompt });
    sendJson(res, 200, { ok: true, text });
  });
  route("/tts", async (req, res) => {
    assertPost(req);
    const body = requireRecord(await readJson2(req, MAX_JSON_BYTES));
    const kind = "tts";
    const providerId = typeof body.providerId === "string" && body.providerId.trim() ? body.providerId.trim() : void 0;
    const provider = resolveProvider(settings, kind, providerId);
    if (!provider || !provider.tts) throw new HttpError(400, "tts_not_configured", "\u5C1A\u672A\u914D\u7F6E TTS \u670D\u52A1\u5546\uFF0C\u8BF7\u5728 \u8BBE\u7F6E \u2192 Voxi \u8BED\u97F3 \u4E2D\u914D\u7F6E");
    if (typeof body.text !== "string" || !body.text.trim()) throw new HttpError(400, "empty_text", "text is required");
    const text = body.text.trim();
    if (text.length > MAX_TTS_PREVIEW_CHARS) throw new HttpError(400, "text_too_long", `text must be <= ${MAX_TTS_PREVIEW_CHARS} characters`);
    const voice = typeof body.voice === "string" && body.voice.trim() ? body.voice.trim().slice(0, 200) : void 0;
    const localTtsEngine = provider.protocol === "local-vits" ? "vits" : provider.protocol === "local-melo" ? "melo" : null;
    const result = localTtsEngine ? await localSpeech.synthesize(text, { engine: localTtsEngine, voice: voice || provider.tts.voice || void 0, speed: provider.tts.speed, modelDir: provider.tts.modelDir }) : await callTts(provider, text, { voice });
    sendAudio(res, result.audio, result.mime);
  });
  route("/models", (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method_not_allowed", "GET required");
    sendJson(res, 200, {
      ok: true,
      models: localSpeech.modelStatuses(),
      voices: VITS_VOICES,
      root: localSpeech.root,
      sizes: { sensevoice: LOCAL_MODEL_SPECS.sensevoice.bytes, vits: LOCAL_MODEL_SPECS.vits.bytes }
    });
  });
  route("/models/prepare", async (req, res) => {
    assertPost(req);
    const body = requireRecord(await readJson2(req));
    const engine = body.engine;
    if (engine !== "sensevoice" && engine !== "paraformer" && engine !== "vits" && engine !== "melo") throw new HttpError(400, "bad_engine", "engine must be sensevoice, paraformer, vits or melo");
    void localSpeech.prepare(engine).catch(() => {
    });
    sendJson(res, 200, { ok: true, model: localSpeech.modelStatus(engine) });
  });
  ctx.on("agent/pre-step", (payload, next) => {
    const sid = payload?.agent?.id;
    if (typeof sid === "string" && typeof payload?.turn === "number") turnBySession.set(sid, payload.turn);
    return next();
  }, { global: true, prepend: true });
  ctx.on("llm/stream", (options, next) => {
    const sid = typeof options?.sessionId === "string" ? options.sessionId : "";
    if (!sid || sid !== activeVoiceSession || options?.purpose !== void 0 || settings.behavior.readAloud === "off") return next();
    return tapStream(sid, next());
  }, { global: true, prepend: true });
  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(": ping\n\n");
      } catch {
        sseClients.delete(res);
      }
    }
  }, 15e3);
  heartbeat.unref?.();
  ctx.effect(() => () => {
    clearInterval(heartbeat);
    if (sseEmptyTimer) {
      clearTimeout(sseEmptyTimer);
      sseEmptyTimer = null;
    }
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
      }
    }
    sseClients.clear();
    ttsQueue.length = 0;
    abortTtsRequests();
    localSpeech.dispose();
    activeVoiceSession = null;
  });
}
export {
  LOCAL_MODEL_SPECS,
  LocalSpeech,
  VITS_VOICES,
  apply,
  inject,
  localModelsRoot,
  name,
  vitsSpeakerSid
};
