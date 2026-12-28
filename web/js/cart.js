import { fetchStatuses, finishOrder, uploadItem } from './api.js';

export const MAX_ITEMS = 30;
const MAX_HISTORY = 30;
const FINISH_RETRY_MS = 3000;

let dbPromise = null;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('motorcycle-store', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('items', { keyPath: 'id' });
      request.result.createObjectStore('meta');
      request.result.createObjectStore('history', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request && request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Buffers instead of Blobs: Safari can lose stored Blobs after a restart.
async function pack(item) {
  const file = async (blob) => ({ type: blob.type, buffer: await blob.arrayBuffer() });
  return {
    ...item,
    photos: await Promise.all(item.photos.map(file)),
    audio: item.audio ? await file(item.audio) : null,
  };
}

function unpack(record) {
  const blob = (file) => new Blob([file.buffer], { type: file.type });
  return { ...record, photos: record.photos.map(blob), audio: record.audio && blob(record.audio) };
}

export async function listItems() {
  const records = await run('items', 'readonly', (s) => s.getAll());
  return records.sort((a, b) => a.addedAt - b.addedAt).map(unpack);
}

export function countItems() {
  return run('items', 'readonly', (s) => s.count());
}

// A changed item gets a new ID, because the server may already hold the old version.
export async function saveItem(draft) {
  const { replaces, ...item } = draft;
  const record = await pack({ ...item, id: crypto.randomUUID(), addedAt: item.addedAt || Date.now(), uploaded: false });
  await run('items', 'readwrite', (s) => {
    if (replaces) s.delete(replaces);
    return s.put(record);
  });
}

export function removeItem(id) {
  return run('items', 'readwrite', (s) => s.delete(id));
}

async function setUploaded(ids, uploaded) {
  await run('items', 'readwrite', (s) => {
    ids.forEach((id) => {
      const request = s.get(id);
      request.onsuccess = () => {
        if (request.result) s.put({ ...request.result, uploaded });
      };
    });
  });
}

export async function loadDraft() {
  const record = await run('meta', 'readonly', (s) => s.get('draft'));
  return record ? unpack(record) : null;
}

export async function saveDraft(draft) {
  const record = await pack(draft);
  await run('meta', 'readwrite', (s) => s.put(record, 'draft'));
}

export function clearDraft() {
  return run('meta', 'readwrite', (s) => s.delete('draft'));
}

async function orderId() {
  const saved = await run('meta', 'readonly', (s) => s.get('orderId'));
  if (saved) return saved;
  const id = crypto.randomUUID();
  await run('meta', 'readwrite', (s) => s.put(id, 'orderId'));
  return id;
}

// ---------- Waiting to send ----------

export async function isWaiting() {
  return Boolean(await run('meta', 'readonly', (s) => s.get('waiting')));
}

export function setWaiting(waiting) {
  return run('meta', 'readwrite', (s) => (waiting ? s.put(true, 'waiting') : s.delete('waiting')));
}

// ---------- History ----------

async function listRecords() {
  const records = await run('history', 'readonly', (s) => s.getAll());
  return records.sort((a, b) => b.sentAt - a.sentAt);
}

export async function listHistory() {
  return (await listRecords()).map((order) => ({ ...order, items: order.items.map(unpack) }));
}

async function saveHistory(order) {
  const items = await Promise.all(order.items.map((item) => pack({ ...item, status: 'pending' })));
  const old = (await listRecords()).slice(MAX_HISTORY - 1);
  await run('history', 'readwrite', (s) => {
    old.forEach((o) => s.delete(o.id));
    s.put({ ...order, items });
  });
}

export async function refreshHistory() {
  const orders = await listRecords();
  if (!orders.length) return;
  const statuses = await fetchStatuses(orders.map((o) => o.id));
  await run('history', 'readwrite', (s) => {
    orders.forEach((order) => {
      s.put({ ...order, items: order.items.map((i) => ({ ...i, status: statuses[i.id] || i.status })) });
    });
  });
}

// ---------- Send ----------

// The server may have stored the order even though the reply failed or got lost.
// Asking again with the same ID returns that order instead of creating another.
async function finishWithRetry(id, itemIds) {
  try {
    return await finishOrder(id, itemIds);
  } catch (err) {
    console.error(err);
    await new Promise((resolve) => { setTimeout(resolve, FINISH_RETRY_MS); });
    return finishOrder(id, itemIds);
  }
}

// Safe to call again after any failure: finished steps are skipped here or on the server.
export async function sendCart(onProgress) {
  const orderNos = [];
  let sent = 0;
  for (let round = 0; round < 5; round += 1) {
    const items = await listItems();
    if (!items.length) return { orderNos, sent };

    for (const [index, item] of items.entries()) {
      onProgress(index + 1, items.length);
      if (item.uploaded) continue;
      await uploadItem(item);
      await setUploaded([item.id], true);
    }

    const id = await orderId();
    const result = await finishWithRetry(id, items.map((i) => i.id));
    if (result.missing) {
      await setUploaded(result.missing, false);
      continue;
    }
    // An earlier attempt may have finished without us hearing back.
    // Items added since then stay in the cart and go out as a new order.
    const delivered = new Set(result.itemIds);
    try {
      const sentItems = items.filter((i) => delivered.has(i.id));
      await saveHistory({ id, orderNo: result.orderNo, sentAt: Date.now(), items: sentItems });
    } catch (err) {
      // History is a convenience; a full disk must not make the order look unsent.
      console.error(err);
    }
    await run('meta', 'readwrite', (s) => s.delete('orderId'));
    await run('items', 'readwrite', (s) => delivered.forEach((id) => { s.delete(id); }));
    orderNos.push(result.orderNo);
    sent += items.filter((i) => delivered.has(i.id)).length;
  }
  if (await countItems()) throw new Error('ลองใหม่อีกครั้ง');
  return { orderNos, sent };
}
