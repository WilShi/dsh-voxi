"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/local-worker.ts
var import_sherpa_onnx_node = __toESM(require("sherpa-onnx-node"), 1);
var engine = null;
var recognizer = null;
var tts = null;
var GenerationConfig = null;
function reply(id, payload) {
  if (typeof process.send === "function") process.send({ id, ...payload });
}
function decodeWav(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("\u97F3\u9891\u4E0D\u662F\u6709\u6548\u7684 WAV \u6587\u4EF6");
  let offset = 12;
  let fmt = null;
  let dataStart = -1;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && size >= 16 && body + 16 <= buf.length) {
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), sampleRate: buf.readUInt32LE(body + 4), blockAlign: buf.readUInt16LE(body + 12), bits: buf.readUInt16LE(body + 14) };
    } else if (id === "data") {
      dataStart = body;
      dataSize = Math.min(size, buf.length - body);
      break;
    }
    offset = body + size + size % 2;
  }
  if (!fmt || dataStart < 0) throw new Error("WAV \u7F3A\u5C11 fmt \u6216 data \u5757");
  if (fmt.format !== 1 || fmt.bits !== 16 || fmt.channels !== 1) throw new Error("\u4EC5\u652F\u6301 16-bit \u5355\u58F0\u9053 PCM WAV");
  const count = Math.floor(dataSize / 2);
  const raw = new Float32Array(count);
  for (let i = 0; i < count; i++) raw[i] = buf.readInt16LE(dataStart + i * 2) / 32768;
  return { samples: fmt.sampleRate === 16e3 ? raw : resampleLinear(raw, fmt.sampleRate, 16e3), sampleRate: 16e3 };
}
function resampleLinear(input, fromRate, toRate) {
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}
function encodeWav(samples, sampleRate) {
  const dataSize = samples.length * 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  const pcm = Buffer.alloc(dataSize);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s < 0 ? s * 32768 : s * 32767))), i * 2);
  }
  return Buffer.concat([header, pcm]);
}
function cleanSpeechText(text) {
  return String(text || "").replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu, " ").replace(/\s+/g, " ").trim();
}
async function handle(msg) {
  try {
    if (msg.type === "init") {
      engine = msg.engine;
      const paths = msg.paths;
      if (engine === "sensevoice") {
        recognizer = new import_sherpa_onnx_node.default.OfflineRecognizer({
          featConfig: { sampleRate: 16e3, featureDim: 80 },
          modelConfig: {
            senseVoice: { model: paths.model, language: "", useInverseTextNormalization: 1, useItn: 1 },
            tokens: paths.tokens,
            numThreads: 2,
            provider: "cpu",
            debug: 0
          }
        });
      } else if (engine === "paraformer") {
        recognizer = new import_sherpa_onnx_node.default.OfflineRecognizer({
          featConfig: { sampleRate: 16e3, featureDim: 80 },
          modelConfig: {
            paraformer: { model: paths.model },
            tokens: paths.tokens,
            numThreads: 2,
            provider: "cpu",
            debug: 0
          }
        });
      } else if (engine === "vits") {
        GenerationConfig = import_sherpa_onnx_node.default.GenerationConfig;
        tts = new import_sherpa_onnx_node.default.OfflineTts({
          model: {
            vits: { model: paths.model, lexicon: paths.lexicon, tokens: paths.tokens },
            numThreads: 2,
            provider: "cpu",
            debug: 0
          },
          ruleFsts: [paths.date, paths.phone, paths.number].filter(Boolean).join(","),
          maxNumSentences: 1
        });
      } else {
        throw new Error("\u672A\u77E5\u7684\u672C\u5730\u5F15\u64CE");
      }
      reply(msg.id, { ok: true });
      return;
    }
    if (msg.type === "transcribe") {
      if (!recognizer) throw new Error("\u672C\u5730\u8BC6\u522B\u5F15\u64CE\u5C1A\u672A\u521D\u59CB\u5316");
      const raw = typeof msg.audioBase64 === "string" ? Buffer.from(msg.audioBase64, "base64") : msg.audio;
      if (!raw) throw new Error("\u7F3A\u5C11\u97F3\u9891\u6570\u636E");
      const { samples, sampleRate } = decodeWav(raw);
      const stream = recognizer.createStream();
      try {
        stream.acceptWaveform({ samples, sampleRate });
        recognizer.decode(stream);
        const result = recognizer.getResult(stream);
        reply(msg.id, { ok: true, text: String(result?.text || "").trim() });
      } finally {
        try {
          stream.free?.();
        } catch {
        }
      }
      return;
    }
    if (msg.type === "synthesize") {
      if (!tts) throw new Error("\u672C\u5730\u6717\u8BFB\u5F15\u64CE\u5C1A\u672A\u521D\u59CB\u5316");
      const text = cleanSpeechText(msg.text);
      if (!text) {
        const silence = new Float32Array(Math.round(24e3 * 0.2));
        reply(msg.id, { ok: true, wavBase64: encodeWav(silence, 24e3).toString("base64") });
        return;
      }
      const sid = Number.isFinite(msg.sid) ? Math.max(0, Math.trunc(msg.sid)) : 0;
      const speed = Number.isFinite(msg.speed) ? Math.min(2, Math.max(0.5, msg.speed)) : 1;
      const audio = tts.generate({ text, generationConfig: new GenerationConfig({ sid, speed, silenceScale: 0.2 }) });
      const wav = encodeWav(audio.samples, Number(audio.sampleRate) || 24e3);
      reply(msg.id, { ok: true, wavBase64: wav.toString("base64") });
      return;
    }
    if (msg.type === "shutdown") {
      try {
        recognizer?.free?.();
      } catch {
      }
      try {
        tts?.free?.();
      } catch {
      }
      reply(msg.id, { ok: true });
      setImmediate(() => process.exit(0));
      return;
    }
    throw new Error("\u672A\u77E5\u6D88\u606F\u7C7B\u578B");
  } catch (e) {
    reply(typeof msg?.id === "number" ? msg.id : 0, { ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}
var chain = Promise.resolve();
process.on("message", (msg) => {
  chain = chain.then(() => handle(msg)).catch(() => void 0);
});
