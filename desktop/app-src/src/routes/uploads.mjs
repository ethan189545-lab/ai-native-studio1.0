/**
 * routes/uploads.mjs — 上传文件路由（契约 §4 T1 / §5.11）。
 *
 * 图片以 base64 写入 data/uploads，返回 /uploads/xxx 可访问 URL；
 * run 的 attachments 通过 upload id 引用，loop 会转成 image_url data URL 交给视觉模型。
 */
import { writeFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { config } from '../config.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'application/json': '.json',
  'text/csv': '.csv',
  'application/pdf': '.pdf',
};

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function errorStatus(err) {
  if (err?.status) return err;
  return Object.assign(err, { status: 400 });
}

export default function register(api) {
  api.post('/api/uploads', async (ctx) => {
    try {
      const body = ctx.body || {};
      let dataBase64 = String(body.dataBase64 || '');
      if (!dataBase64) throw badRequest('缺少 dataBase64 内容');
      // 兼容 data URL 前缀
      const dataUrlMatch = dataBase64.match(/^data:([^;]+);base64,(.*)$/s);
      let mime = String(body.mime || '').trim();
      if (dataUrlMatch) {
        mime = mime || dataUrlMatch[1];
        dataBase64 = dataUrlMatch[2];
      }
      dataBase64 = dataBase64.replace(/\s+/g, '');
      let buffer;
      try {
        buffer = Buffer.from(dataBase64, 'base64');
      } catch {
        throw badRequest('dataBase64 不是合法的 base64 内容');
      }
      if (!buffer.length) throw badRequest('上传内容为空');
      if (buffer.length > MAX_UPLOAD_BYTES) throw badRequest('文件过大（最多 25MB）', 413);

      const rawName = String(body.name || 'file').trim().slice(0, 120) || 'file';
      const safeName = rawName.replace(/[\\/:*?"<>|\r\n]/g, '_');
      const kind = mime.startsWith('image/') ? 'image' : 'file';
      let ext = extname(safeName).toLowerCase();
      if (!ext || ext.length > 8) ext = MIME_EXT[mime] || (kind === 'image' ? '.png' : '.bin');
      if (kind === 'image' && !/^\.(png|jpg|jpeg|webp|gif|svg)$/.test(ext)) ext = MIME_EXT[mime] || '.png';

      const id = newId('upl');
      const fileName = `${id}${ext}`;
      const absolutePath = join(config.uploadsDir, fileName);
      await writeFile(absolutePath, buffer);
      const url = `/uploads/${fileName}`;
      const upload = db.collection(COLLECTIONS.uploads).insert({
        id,
        name: safeName,
        mime: mime || 'application/octet-stream',
        size: buffer.length,
        path: absolutePath,
        url,
        kind,
      });
      return upload;
    } catch (err) {
      throw errorStatus(err);
    }
  });

  api.get('/api/uploads/:id', async (ctx) => {
    const upload = db.collection(COLLECTIONS.uploads).get(ctx.params.id);
    if (!upload) throw badRequest('上传文件不存在', 404);
    return upload;
  });

  api.delete('/api/uploads/:id', async (ctx) => {
    const upload = db.collection(COLLECTIONS.uploads).get(ctx.params.id);
    if (!upload) throw badRequest('上传文件不存在', 404);
    if (upload.path && existsSync(upload.path)) {
      try {
        await unlink(upload.path);
      } catch (err) {
        console.warn(`[uploads] 删除文件失败: ${err.message}`);
      }
    }
    db.collection(COLLECTIONS.uploads).remove(ctx.params.id);
    return { ok: true };
  });
}
