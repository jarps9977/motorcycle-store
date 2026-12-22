import { APPS_SCRIPT_URL } from './config.js';

const TIMEOUT_MS = 90000;

async function post(payload) {
  if (!APPS_SCRIPT_URL) throw new Error('ยังไม่ได้ตั้งค่าระบบ');
  let data;
  try {
    const res = await fetch(APPS_SCRIPT_URL, {
      method: 'POST',
      // text/plain avoids a CORS preflight, which Apps Script cannot answer.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await res.json();
  } catch (err) {
    const error = new Error('เน็ตมีปัญหา');
    error.offline = true;
    throw error;
  }
  if (!data.ok) throw new Error(data.error || 'ลองใหม่อีกครั้ง');
  return data;
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function toFile(blob) {
  return { mime: blob.type.split(';')[0], data: await toBase64(blob) };
}

export async function uploadItem(item) {
  await post({
    kind: 'item',
    id: item.id,
    qty: item.qty,
    note: item.note,
    photos: await Promise.all(item.photos.map(toFile)),
    audio: item.audio ? await toFile(item.audio) : null,
  });
}

export async function fetchStatuses(orderIds) {
  return (await post({ kind: 'status', orderIds })).statuses;
}

export function finishOrder(id, itemIds) {
  return post({ kind: 'finish', id, itemIds });
}
