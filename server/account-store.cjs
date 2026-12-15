// 服务端账号会话加密：用 HONGGUO_TOKEN 派生 AES-256-GCM 密钥，
// 替代 Electron 的 safeStorage（容器里没有系统钥匙串/libsecret）。
//
// 接口与 safeStorage 对齐，这样 createAccountService 不用改：
//   isEncryptionAvailable / getSelectedStorageBackend / encryptString / decryptString
// 密文格式：'HGv1' | 12 字节 IV | 16 字节认证标签 | 密文
const crypto = require('node:crypto');

const MAGIC = Buffer.from('HGv1', 'ascii');
const SALT = 'hongguo-downloader/account-session/v1';

function deriveKey(token) {
  return crypto.scryptSync(String(token), SALT, 32);
}

function createTokenSafeStorage(token) {
  if (typeof token !== 'string' || token.length < 32) throw new Error('账号会话加密需要至少 32 字符的令牌');
  const key = deriveKey(token);
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'aes-256-gcm',
    encryptString(text) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
      return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), data]);
    },
    decryptString(buffer) {
      const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
      if (raw.length < MAGIC.length + 12 + 16 || !raw.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('登录态文件格式无效，请重新扫码');
      }
      const iv = raw.subarray(MAGIC.length, MAGIC.length + 12);
      const tag = raw.subarray(MAGIC.length + 12, MAGIC.length + 28);
      const data = raw.subarray(MAGIC.length + 28);
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      } catch {
        throw new Error('登录态文件无法解密（访问令牌可能已更换），请重新扫码');
      }
    },
  };
}

module.exports = { createTokenSafeStorage };
