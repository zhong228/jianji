'use strict';

const crypto = require('crypto');

function randomHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

function derive(password, salt) {
  if (!salt) throw new Error('分类未初始化加密信息');
  return crypto.scryptSync(String(password || ''), Buffer.from(salt, 'hex'), 64);
}

function createCategorySecrets(password) {
  const salt = randomHex(16);
  const derived = derive(password, salt);
  return {
    salt,
    hash: derived.subarray(0, 32).toString('base64'),
    key: derived.subarray(32, 64)
  };
}

/** Returns the decryption key when the password matches, otherwise null. */
function verifyCategory(category, password) {
  if (!category || !category.private || !category.salt || !category.hash) return null;
  let derived;
  try {
    derived = derive(password, category.salt);
  } catch (_) {
    return null;
  }
  const expected = Buffer.from(category.hash, 'base64');
  const actual = derived.subarray(0, 32);
  if (expected.length !== actual.length) return null;
  if (!crypto.timingSafeEqual(expected, actual)) return null;
  return derived.subarray(32, 64);
}

function encrypt(text, key) {
  if (text == null) text = '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(String(text), 'utf8'),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();
  return [
    iv.toString('base64'),
    tag.toString('base64'),
    encrypted.toString('base64')
  ].join('.');
}

function decrypt(payload, key) {
  if (!payload || typeof payload !== 'string') return '';
  const parts = payload.split('.');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(data),
      decipher.final()
    ]).toString('utf8');
  } catch (_) {
    return '';
  }
}

module.exports = {
  randomHex,
  createCategorySecrets,
  verifyCategory,
  encrypt,
  decrypt
};
