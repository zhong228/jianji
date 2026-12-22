'use strict';

/**
 * Windows Hello integration.
 *
 * Two layers work together:
 *
 *  1. A WinRT helper script (src/main/scripts/hello-*.ps1) calls the official
 *     Windows.Security.Credentials.UI.UserConsentVerifier API. It reports which
 *     unlock methods this machine offers and runs the actual system prompt
 *     (fingerprint / face / PIN).
 *
 *  2. DPAPI (crypt32.dll) stores a copy of the category key bound to the
 *     current Windows account, so a successful Hello check can unlock the
 *     category without the password.
 *
 * Biometric templates never leave Windows - we only observe the outcome of the
 * system prompt.
 */

const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const koffi = require('koffi');

const crypt32 = koffi.load('crypt32.dll');
const kernel32 = koffi.load('kernel32.dll');

const cryptProtect = crypt32.func('bool CryptProtectData(void*, void*, void*, void*, void*, uint, void*)');
const cryptUnprotect = crypt32.func('bool CryptUnprotectData(void*, void*, void*, void*, void*, uint, void*)');
const localFree = kernel32.func('void* LocalFree(void*)');

const SCRIPT_NAME = 'scripts';
const SHELL = 'powershell.exe';

/**
 * Locate the helper scripts. In a packaged build they live outside the asar
 * archive (asarUnpack), so __dirname points inside app.asar while the real
 * files sit next to it in app.asar.unpacked.
 */
function resolveScriptDir() {
  const candidates = [path.join(__dirname, SCRIPT_NAME)];
  if (__dirname.includes('app.asar')) {
    candidates.unshift(
      path.join(__dirname.replace('app.asar', 'app.asar.unpacked'), SCRIPT_NAME)
    );
  }
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'hello-check.ps1'))) return dir;
    } catch (_) { /* ignore */ }
  }
  return candidates[candidates.length - 1];
}

function makeBlob(buffer) {
  const blob = Buffer.alloc(16);
  blob.writeUInt32LE(buffer.length, 0);
  blob.writeBigUInt64LE(koffi.address(buffer), 8);
  return blob;
}

/** Encrypt a hex key with DPAPI (bound to the current Windows account). */
function protect(hex) {
  try {
    const raw = Buffer.from(hex, 'hex');
    const out = Buffer.alloc(16);
    if (!cryptProtect(makeBlob(raw), null, null, null, null, 0, out)) return null;
    const size = out.readUInt32LE(0);
    const ptr = out.readBigUInt64LE(8);
    const data = koffi.decode(ptr, koffi.array('uint8', size));
    localFree(ptr);
    return Buffer.from(data).toString('hex');
  } catch (_) { return null; }
}

/** Decrypt a DPAPI-protected hex key. */
function unprotect(hex) {
  try {
    const raw = Buffer.from(hex, 'hex');
    const out = Buffer.alloc(16);
    if (!cryptUnprotect(makeBlob(raw), null, null, null, null, 0, out)) return null;
    const size = out.readUInt32LE(0);
    const ptr = out.readBigUInt64LE(8);
    const data = koffi.decode(ptr, koffi.array('uint8', size));
    localFree(ptr);
    return Buffer.from(data).toString('hex');
  } catch (_) { return null; }
}

/** Run one of the bundled helper scripts and parse its JSON output. */
function runScript(script, args = []) {
  return new Promise((resolve) => {
    const full = path.join(resolveScriptDir(), script);
    execFile(
      SHELL,
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', full, ...args],
      { cwd: path.dirname(resolveScriptDir()), timeout: 120000, windowsHide: true },
      (error, stdout, stderr) => {
        const text = String(stdout || '').trim();
        const lastLine = text.split(/\r?\n/).filter(Boolean).pop() || '';
        try {
          resolve(JSON.parse(lastLine));
        } catch (_) {
          const stderrText = String(stderr || '').trim();
          const detail = (stderrText || text || (error ? error.message : '') || '').slice(0, 300);
          resolve({
            ok: false,
            state: 'error',
            methods: '',
            script: full,
            message: detail || '脚本未返回结果'
          });
        }
      }
    );
  });
}

const STATE_LABELS = {
  available: '本机已支持 Windows Hello',
  'no-device': '本机没有检测到指纹或面容摄像头',
  'not-configured': 'Windows Hello 尚未为当前账户设置',
  disabled: '系统策略已禁用 Windows Hello',
  busy: '设备正忙，请稍后重试',
  unknown: 'Windows Hello 状态未知',
  error: '无法调用 Windows Hello'
};

/**
 * Which unlock methods does this machine offer?
 * Returns { ok, available, state, methods, label }.
 */
async function detectCapabilities() {
  if (process.platform !== 'win32') {
    return { ok: false, available: false, state: 'error', methods: [], label: '仅支持 Windows' };
  }
  const result = await runScript('hello-check.ps1');
  const methods = String(result.methods || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const available = result.ok && result.state === 'available';
  return {
    ok: true,
    available,
    state: result.state || 'error',
    methods,
    label: STATE_LABELS[result.state] || STATE_LABELS.error,
    detail: result.message || ''
  };
}

/**
 * Show the Windows Hello prompt and wait for the user.
 * Returns { ok, cancelled, error }.
 */
async function verify({ message = '请使用指纹、面容或 PIN 验证身份' } = {}) {
  if (process.platform !== 'win32') {
    return { ok: false, error: '仅支持 Windows' };
  }
  const result = await runScript('hello-verify.ps1', ['-Message', message]);
  if (result.ok) return { ok: true };
  const state = String(result.result || '').toLowerCase();
  if (state === 'canceled' || state === 'cancelled') return { ok: false, cancelled: true };
  if (state === 'retriesexhausted') return { ok: false, error: '验证次数过多，请稍后再试' };
  if (state === 'removedbysystem') return { ok: false, error: 'Windows Hello 已被系统移除，请重新设置' };
  if (state === 'disabledbypolicy') return { ok: false, error: '系统策略已禁用 Windows Hello' };
  if (state === 'error') return { ok: false, error: result.error || '无法调用 Windows Hello' };
  return { ok: false, error: result.error || '验证未通过' };
}

/** Whether this platform can host a Windows Hello prompt at all. */
function isAvailable() {
  return process.platform === 'win32';
}

module.exports = { protect, unprotect, detectCapabilities, verify, isAvailable };
