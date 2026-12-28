// Backend for the parts request app. Secrets live in Script Properties only.

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_PHOTOS = 3;
const MAX_ITEMS = 30;
const MAX_NOTE = 300;
const MAX_UPLOADS_PER_HOUR = 300;
const MAX_ORDERS_PER_HOUR = 20;
const MAX_ORDERS_PER_DAY = 100;
const MAX_STATUS_CHECKS_PER_HOUR = 600;
const MAX_ATTEMPTS = 5;
const DELIVERY_BUDGET_MS = 4 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const FILE_RETENTION_DAYS = 180;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const FILE_TYPES = {
  photo: { 'image/jpeg': 'jpg' },
  audio: { 'audio/mp4': 'm4a', 'audio/webm': 'webm' },
};
const STATUSES = {
  pending: { code: 'p', icon: '🟡' },
  ordered: { code: 'o', icon: '🔵', label: 'สั่งแล้ว' },
  received: { code: 'r', icon: '🟢', label: 'ได้ของแล้ว' },
  not_found: { code: 'n', icon: '🔴', label: 'หาไม่ได้' },
};
const COLUMNS = {
  orders: ['order_no', 'client_order_id', 'created_at', 'item_count', 'tg_message_id'],
  items: ['client_item_id', 'created_at', 'order_no', 'seq', 'qty', 'note', 'image_file_ids', 'audio_file_id',
    'status', 'status_updated_at', 'tg_message_id', 'tg_status', 'sent_attachments', 'attempts', 'vision_label', 'shopee_links'],
};

// ---------- Run these from the editor ----------

// Send any message to the bot first, then run this. Fails once setup has set the webhook.
function findChatId() {
  const updates = telegram_('getUpdates', {});
  const ids = updates.filter((u) => u.message).map((u) => u.message.chat.id);
  console.log(ids.length ? 'ADMIN_CHAT_ID: ' + Array.from(new Set(ids)).join(', ') : 'No message found');
}

// Safe to run again: creates only what is missing.
function setup() {
  const props = PropertiesService.getScriptProperties();
  const folder = DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID'));
  if (!props.getProperty('SHEET_ID')) {
    const created = SpreadsheetApp.create('motorcycle-store');
    DriveApp.getFileById(created.getId()).moveTo(folder);
    props.setProperty('SHEET_ID', created.getId());
  }
  const book = SpreadsheetApp.openById(prop_('SHEET_ID'));
  Object.keys(COLUMNS).forEach((name) => {
    if (book.getSheetByName(name)) return;
    const sheet = book.insertSheet(name);
    sheet.appendRow(COLUMNS[name]);
    sheet.setFrozenRows(1);
  });
  clearTriggers_('cleanup');
  ScriptApp.newTrigger('cleanup').timeBased().everyDays(1).atHour(3).create();
  setWebhook_();
  sendText_('ระบบพร้อมใช้งาน ✅');
  console.log('OK');
}

function checkWebhook() {
  const info = telegram_('getWebhookInfo', {});
  // The URL contains the webhook key, so log selected fields only.
  console.log(JSON.stringify({
    active: Boolean(info.url),
    pending: info.pending_update_count,
    lastError: info.last_error_message || 'none',
    lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
  }));
}

function setWebhook_() {
  const props = PropertiesService.getScriptProperties();
  const url = prop_('WEBAPP_URL').trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
    throw new Error('WEBAPP_URL must end with /exec');
  }
  let key = props.getProperty('TG_WEBHOOK_KEY');
  if (!key) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('TG_WEBHOOK_KEY', key);
  }
  telegram_('setWebhook', {
    url: url + '?key=' + encodeURIComponent(key),
    allowed_updates: JSON.stringify(['callback_query']),
    // One at a time keeps button presses in order.
    max_connections: '1',
  });
}

// ---------- Web app ----------

function doPost(e) {
  if (e && e.parameter && e.parameter.key !== undefined) return handleWebhook_(e);
  try {
    const body = parseBody_(e);
    if (body.kind === 'item') return json_(Object.assign({ ok: true }, saveItem_(body)));
    if (body.kind === 'finish') return json_(Object.assign({ ok: true }, finishOrder_(body)));
    if (body.kind === 'status') return json_(Object.assign({ ok: true }, readStatus_(body)));
    throw userError_('ข้อมูลไม่ถูกต้อง');
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: err.userMessage || 'ระบบมีปัญหา ลองใหม่อีกครั้ง' });
  }
}

function saveItem_(body) {
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  const photos = body.photos;
  if (!isUuid_(body.id) || !Number.isInteger(body.qty) || body.qty < 1 || body.qty > 99
      || note.length > MAX_NOTE || !Array.isArray(photos) || photos.length > MAX_PHOTOS) {
    throw userError_('ข้อมูลไม่ถูกต้อง');
  }
  if (!photos.length && !body.audio && !note) throw userError_('รายการนี้ยังไม่มีข้อมูล');
  withLock_(() => bump_('uploads', 3600, MAX_UPLOADS_PER_HOUR));
  if (findItem_(body.id)) return {};

  const blobs = photos.map((p) => readFile_('photo', p));
  const audio = body.audio ? readFile_('audio', body.audio) : null;
  const folder = blobs.length || audio ? monthFolder_() : null;
  const photoFiles = blobs.map((b) => folder.createFile(b));
  const audioFile = audio ? folder.createFile(audio) : null;

  const saved = withLock_(() => {
    if (findItem_(body.id)) return false;
    append_('items', {
      client_item_id: body.id,
      created_at: new Date(),
      qty: body.qty,
      // The leading quote stores text as is, so "=..." never becomes a formula.
      note: note ? "'" + note : '',
      image_file_ids: photoFiles.map((f) => f.getId()).join(','),
      audio_file_id: audioFile ? audioFile.getId() : '',
      status: 'pending',
      sent_attachments: 0,
      attempts: 0,
    });
    return true;
  });
  // A parallel retry stored the same item first.
  if (!saved) photoFiles.concat(audioFile || []).forEach((f) => f.setTrashed(true));
  return {};
}

function finishOrder_(body) {
  const ids = body.itemIds;
  if (!isUuid_(body.id) || !Array.isArray(ids) || !ids.length || ids.length > MAX_ITEMS
      || !ids.every(isUuid_) || new Set(ids).size !== ids.length) {
    throw userError_('ข้อมูลไม่ถูกต้อง');
  }

  const result = withLock_(() => {
    const items = readRows_('items');
    const existing = readRows_('orders').find((o) => o.client_order_id === body.id);
    if (existing) {
      const sent = items.filter((i) => i.order_no === existing.order_no).map((i) => i.client_item_id);
      return { orderNo: existing.order_no, itemIds: sent };
    }
    const byId = new Map(items.map((i) => [i.client_item_id, i]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) return { missing: missing };
    const fresh = ids.map((id) => byId.get(id)).filter((i) => i.order_no === '');
    if (!fresh.length) return { orderNo: byId.get(ids[0]).order_no, itemIds: ids };

    bump_('orders', 3600, MAX_ORDERS_PER_HOUR);
    if (!countPeriod_('DAILY_ORDERS', 'yyyy-MM-dd', MAX_ORDERS_PER_DAY)) {
      throw userError_('วันนี้ส่งครบจำนวนแล้ว ลองใหม่พรุ่งนี้');
    }
    const orderNo = readRows_('orders').reduce((max, o) => Math.max(max, Number(o.order_no)), 0) + 1;
    append_('orders', {
      order_no: orderNo,
      client_order_id: body.id,
      created_at: new Date(),
      item_count: fresh.length,
      // Keeps the delivery job from sending the summary at the same time.
      tg_message_id: 'sending',
    });
    fresh.forEach((item, index) => {
      update_('items', item, { order_no: orderNo, seq: index + 1 });
    });
    return { orderNo: orderNo, itemIds: ids, created: true };
  });

  if (!result.created) return result;
  // The order is stored: a failure from here on must not make it look unsent.
  try {
    const order = readRows_('orders').find((o) => o.order_no === result.orderNo);
    sendSummary_(order, readRows_('items'));
  } catch (err) {
    console.error(err);
  }
  try {
    scheduleDelivery_(1000);
  } catch (err) {
    console.error(err);
    try {
      deliverPending();
    } catch (deliveryErr) {
      console.error(deliveryErr);
    }
  }
  return { orderNo: result.orderNo, itemIds: result.itemIds };
}

// Returns only orders whose random ID the caller already knows.
function readStatus_(body) {
  const ids = body.orderIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 30 || !ids.every(isUuid_)) {
    throw userError_('ข้อมูลไม่ถูกต้อง');
  }
  withLock_(() => bump_('status', 3600, MAX_STATUS_CHECKS_PER_HOUR));
  const wanted = new Set(ids);
  const numbers = new Set(readRows_('orders').filter((o) => wanted.has(o.client_order_id)).map((o) => o.order_no));
  const statuses = {};
  readRows_('items').filter((i) => numbers.has(i.order_no)).forEach((i) => { statuses[i.client_item_id] = i.status; });
  return { statuses: statuses };
}

// ---------- Telegram buttons ----------

function handleWebhook_(e) {
  try {
    const key = PropertiesService.getScriptProperties().getProperty('TG_WEBHOOK_KEY');
    if (key && e.parameter.key === key) handleCallback_(JSON.parse(e.postData.contents));
  } catch (err) {
    console.error(err);
  }
  // ContentService answers with a 302, which Telegram treats as a failure and retries.
  return HtmlService.createHtmlOutput('ok');
}

function handleCallback_(update) {
  const query = update.callback_query;
  if (!query || String(query.from.id) !== prop_('ADMIN_CHAT_ID')) return;
  const match = /^([ia]):([0-9a-f-]+):([porn])$/.exec(query.data || '');
  if (!match) return;
  const target = Object.keys(STATUSES).find((name) => STATUSES[name].code === match[3]);

  const orderNo = withLock_(() => {
    // A late retry must not undo a newer press.
    const cache = CacheService.getScriptCache();
    const seen = 'update_' + update.update_id;
    if (cache.get(seen)) return null;
    cache.put(seen, '1', 21600);

    const items = readRows_('items');
    const chosen = match[1] === 'i'
      ? items.filter((i) => i.client_item_id === match[2] && i.order_no !== '')
      : items.filter((i) => String(i.order_no) === match[2]
        && (i.status === 'pending' || (i.status === 'ordered' && target === 'received')));
    chosen.filter((i) => i.status !== target)
      .forEach((i) => update_('items', i, { status: target, status_updated_at: new Date() }));
    return match[1] === 'a' ? Number(match[2]) : (chosen[0] || {}).order_no || null;
  });

  try {
    telegram_('answerCallbackQuery', { callback_query_id: query.id, text: 'บันทึกแล้ว ✅' });
  } catch (err) {
    console.error(err);
  }
  if (orderNo === null) return;

  const items = readRows_('items');
  if (match[1] === 'i') refreshItem_(items.find((i) => i.client_item_id === match[2]));
  // Many edits at once can hit Telegram limits, so the delivery job does them.
  else scheduleDelivery_(1000);
  const order = readRows_('orders').find((o) => o.order_no === orderNo);
  if (order && typeof order.tg_message_id === 'number') {
    edit_('editMessageText', {
      message_id: order.tg_message_id, text: summaryText_(order, items), reply_markup: orderButtons_(order),
    });
  }
}

function refreshItem_(item) {
  if (item.tg_message_id === '') return;
  edit_('editMessageReplyMarkup', { message_id: item.tg_message_id, reply_markup: itemButtons_(item) });
  save_('items', item, { tg_status: item.status });
}

function edit_(method, payload) {
  try {
    telegram_(method, Object.assign({ chat_id: prop_('ADMIN_CHAT_ID') }, payload));
  } catch (err) {
    if (!/not modified|message to edit not found|can't be edited/i.test(err.message)) throw err;
  }
}

function itemButtons_(item) {
  const search = [];
  const photo = split_(item.image_file_ids)[0];
  if (photo) {
    search.push({
      text: '🔍 Google Lens',
      url: 'https://lens.google.com/uploadbyurl?url='
        + encodeURIComponent('https://lh3.googleusercontent.com/d/' + photo + '=w1280'),
    });
  }
  if (item.note !== '') search.push({ text: '🛒 ค้นใน Shopee', url: shopeeSearch_(item.note) });
  const status = ['ordered', 'received', 'not_found'].map((name) => {
    const active = item.status === name;
    // Pressing the active status again clears it.
    return {
      text: (active ? '✓ ' : STATUSES[name].icon + ' ') + STATUSES[name].label,
      callback_data: 'i:' + item.client_item_id + ':' + STATUSES[active ? 'pending' : name].code,
    };
  });
  return JSON.stringify({ inline_keyboard: [search, status].filter((row) => row.length) });
}

function orderButtons_(order) {
  return JSON.stringify({
    inline_keyboard: [['ordered', 'สั่งแล้วทั้งหมด'], ['received', 'ได้ของแล้วทั้งหมด']].map((b) => [{
      text: STATUSES[b[0]].icon + ' ' + b[1],
      callback_data: 'a:' + order.order_no + ':' + STATUSES[b[0]].code,
    }]),
  });
}

function shopeeSearch_(text) {
  const keyword = Array.from(String(text).replace(/\s+/g, ' ').trim()).slice(0, 80).join('');
  return 'https://shopee.co.th/search?keyword=' + encodeURIComponent(keyword);
}

// ---------- Delivery to Telegram ----------

function deliverPending() {
  clearTriggers_('deliverPending');
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) {
    scheduleDelivery_(60000);
    return;
  }
  try {
    const startedAt = Date.now();
    const orders = readRows_('orders');
    const items = readRows_('items');
    const counts = new Map(orders.map((o) => [o.order_no, o.item_count]));
    orders.filter((o) => o.tg_message_id === '').forEach((o) => sendSummary_(o, items));

    const pending = items.filter((i) => i.order_no !== '' && !isDelivered_(i) && i.attempts < MAX_ATTEMPTS);
    let unfinished = false;
    for (const item of pending) {
      if (Date.now() - startedAt > DELIVERY_BUDGET_MS) {
        unfinished = true;
        break;
      }
      if (!deliverItem_(item, counts.get(item.order_no))) unfinished = true;
    }
    if (!refreshStatuses_(startedAt)) unfinished = true;
    // Search only after everything else, so it never delays or blocks an order.
    if (!searchPhotos_(startedAt)) unfinished = true;
    if (unfinished) scheduleDelivery_(60000);
  } finally {
    lock.releaseLock();
  }
}

function refreshStatuses_(startedAt) {
  const stale = readRows_('items').filter((i) => i.tg_message_id !== '' && i.tg_status !== i.status);
  for (const item of stale) {
    if (Date.now() - startedAt > DELIVERY_BUDGET_MS) return false;
    try {
      refreshItem_(item);
    } catch (err) {
      console.error(err);
      return false;
    }
  }
  return true;
}

function deliverItem_(item, total) {
  try {
    const label = '#' + item.order_no + ' ชิ้นที่ ' + item.seq + '/' + total;
    const photos = split_(item.image_file_ids);
    if (item.tg_message_id === '') {
      const text = label + ' · x' + item.qty + (item.note === '' ? '' : '\n' + item.note);
      const extra = { reply_markup: itemButtons_(item) };
      let messageId;
      if (photos.length) {
        const file = DriveApp.getFileById(photos[0]);
        shareForLens_(file);
        messageId = sendPhoto_(file.getBlob(), text, null, extra);
      } else {
        messageId = sendText_(text, null, true, extra);
      }
      save_('items', item, { tg_message_id: messageId, tg_status: item.status });
    }
    const attachments = attachments_(item);
    while (item.sent_attachments < attachments.length) {
      const next = attachments[item.sent_attachments];
      const blob = DriveApp.getFileById(next.id).getBlob();
      if (next.kind === 'photo') sendPhoto_(blob, label, item.tg_message_id);
      else sendAudio_(blob, item.tg_message_id);
      save_('items', item, { sent_attachments: item.sent_attachments + 1 });
    }
    return true;
  } catch (err) {
    console.error(err);
    save_('items', item, { attempts: item.attempts + 1 });
    if (item.attempts < MAX_ATTEMPTS) return false;
    try {
      sendText_('⚠️ #' + item.order_no + ' ชิ้นที่ ' + item.seq + ' ส่งรูปหรือเสียงไม่ครบ ดูไฟล์ใน Drive');
    } catch (noticeErr) {
      console.error(noticeErr);
    }
    return true;
  }
}

// Lens fetches the image itself, so it needs link access.
function shareForLens_(file) {
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    console.error(err);
  }
}

function attachments_(item) {
  const list = split_(item.image_file_ids).slice(1).map((id) => ({ kind: 'photo', id: id }));
  if (item.audio_file_id) list.push({ kind: 'audio', id: item.audio_file_id });
  return list;
}

function isDelivered_(item) {
  return item.tg_message_id !== '' && item.sent_attachments >= attachments_(item).length;
}

function sendSummary_(order, items) {
  let messageId = '';
  try {
    messageId = sendText_(summaryText_(order, items), null, false, { reply_markup: orderButtons_(order) });
  } catch (err) {
    console.error(err);
  }
  save_('orders', order, { tg_message_id: messageId });
}

function summaryText_(order, allItems) {
  const items = allItems.filter((i) => i.order_no === order.order_no).sort((a, b) => a.seq - b.seq);
  const lines = items.map((i) => {
    const has = [i.image_file_ids && '📷', i.audio_file_id && '🎤'].filter(Boolean).join('');
    const note = Array.from(String(i.note).replace(/\s+/g, ' ')).slice(0, 60).join('');
    return [STATUSES[i.status].icon, i.seq + '.', 'x' + i.qty, has, note].filter(Boolean).join(' ');
  });
  return ['🛵 Order #' + order.order_no + ' — ' + items.length + ' รายการ'].concat(lines).join('\n').slice(0, 4000);
}

function sendText_(text, replyTo, silent, extra) {
  return telegram_('sendMessage', message_(Object.assign({ text: text }, extra), replyTo, silent)).message_id;
}

function sendPhoto_(blob, caption, replyTo, extra) {
  const payload = Object.assign({ photo: blob, caption: caption }, extra);
  return telegram_('sendPhoto', message_(payload, replyTo, true)).message_id;
}

function sendAudio_(blob, replyTo) {
  // Telegram accepts M4A as a voice message but not WebM.
  if (/\.m4a$/.test(blob.getName())) {
    try {
      telegram_('sendVoice', message_({ voice: blob }, replyTo, true));
      return;
    } catch (err) {
      console.error(err);
    }
  }
  telegram_('sendDocument', message_({ document: blob }, replyTo, true));
}

function message_(payload, replyTo, silent) {
  const message = Object.assign({ chat_id: prop_('ADMIN_CHAT_ID') }, payload);
  if (replyTo) message.reply_parameters = JSON.stringify({ message_id: replyTo, allow_sending_without_reply: true });
  if (silent) message.disable_notification = 'true';
  return message;
}

function scheduleDelivery_(delayMs) {
  clearTriggers_('deliverPending');
  ScriptApp.newTrigger('deliverPending').timeBased().after(delayMs).create();
}

// Best effort: another run may delete the same trigger first, and an extra one is harmless.
function clearTriggers_(handler) {
  try {
    ScriptApp.getProjectTriggers()
      .filter((t) => t.getHandlerFunction() === handler)
      .forEach((t) => {
        try {
          ScriptApp.deleteTrigger(t);
        } catch (err) {
          console.error(err);
        }
      });
  } catch (err) {
    console.error(err);
  }
}

// ---------- Photo search (optional, needs VISION_API_KEY) ----------

function searchPhotos_(startedAt) {
  const key = PropertiesService.getScriptProperties().getProperty('VISION_API_KEY');
  if (!key) return true;
  // The age limit keeps a newly added key from searching the whole history.
  const items = readRows_('items').filter((i) => i.tg_message_id !== '' && i.vision_label === '' && i.image_file_ids
    && Date.now() - i.created_at.getTime() < DAY_MS);
  for (const item of items) {
    if (Date.now() - startedAt > DELIVERY_BUDGET_MS) return false;
    if (!takeVisionCredit_()) return true;
    let found = { label: '', links: [] };
    try {
      found = detectWeb_(key.trim(), DriveApp.getFileById(split_(item.image_file_ids)[0]).getBlob());
    } catch (err) {
      console.error(err);
    }
    // Saved before sending: each photo is searched once, even if the message fails.
    save_('items', item, { vision_label: found.label ? "'" + found.label : '-', shopee_links: found.links.join('\n') });
    const lines = found.links.slice();
    if (!lines.length && found.label) lines.push('น่าจะเป็น: ' + found.label, shopeeSearch_(found.label));
    if (!lines.length) continue;
    try {
      sendText_('🛒 ลองดูใน Shopee\n' + lines.join('\n'), item.tg_message_id, true);
    } catch (err) {
      console.error(err);
    }
  }
  return true;
}

function detectWeb_(key, blob) {
  const res = UrlFetchApp.fetch('https://vision.googleapis.com/v1/images:annotate', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-Goog-Api-Key': key },
    payload: JSON.stringify({
      requests: [{
        image: { content: Utilities.base64Encode(blob.getBytes()) },
        features: [{ type: 'WEB_DETECTION', maxResults: 20 }],
        imageContext: { languageHints: ['th'] },
      }],
    }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('Vision HTTP ' + res.getResponseCode());
  const result = JSON.parse(res.getContentText()).responses[0];
  if (result.error) throw new Error('Vision error ' + result.error.code);
  const web = result.webDetection || {};
  const names = (web.bestGuessLabels || []).map((l) => l.label)
    .concat((web.webEntities || []).map((x) => x.description)).filter(Boolean);
  return {
    label: String(names[0] || '').slice(0, 100),
    links: (web.pagesWithMatchingImages || []).map((p) => p.url)
      .filter((u) => /^https:\/\/(?:[a-z0-9-]+\.)*shopee\.co\.th\//i.test(u))
      .slice(0, 3),
  };
}

function takeVisionCredit_() {
  const limit = Number(PropertiesService.getScriptProperties().getProperty('VISION_MONTHLY_LIMIT') || 900);
  return withLock_(() => countPeriod_('VISION_USAGE', 'yyyy-MM', limit));
}

// ---------- Daily cleanup ----------

function cleanup() {
  // Row numbers must not shift while a delivery is running.
  const lock = LockService.getUserLock();
  if (!lock.tryLock(300000)) return;
  try {
    const now = Date.now();
    withLock_(() => {
      const items = readRows_('items');
      items.filter((i) => i.order_no !== '' && now - i.created_at.getTime() > FILE_RETENTION_DAYS * DAY_MS)
        .filter((i) => i.image_file_ids || i.audio_file_id)
        .slice(0, 100)
        .forEach((i) => {
          trashFiles_(i);
          // Without files there is nothing left to deliver.
          update_('items', i, { image_file_ids: '', audio_file_id: '' });
        });
      items.filter((i) => i.order_no === '' && now - i.created_at.getTime() > DAY_MS)
        .slice(0, 100)
        .reverse()
        .forEach((i) => {
          trashFiles_(i);
          sheet_('items').deleteRow(i.row);
        });
    });
  } finally {
    lock.releaseLock();
  }
}

function trashFiles_(item) {
  split_(item.image_file_ids).concat(item.audio_file_id || []).forEach((id) => {
    try {
      DriveApp.getFileById(id).setTrashed(true);
    } catch (err) {
      console.error(err);
    }
  });
}

// ---------- Sheet ----------

function sheet_(name) {
  const sheet = SpreadsheetApp.openById(prop_('SHEET_ID')).getSheetByName(name);
  if (!sheet) throw new Error('Missing sheet: ' + name + '. Run setup()');
  return sheet;
}

function readRows_(name) {
  return sheet_(name).getDataRange().getValues().slice(1).map((values, index) => {
    const row = { row: index + 2 };
    COLUMNS[name].forEach((column, i) => { row[column] = values[i]; });
    return row;
  });
}

function append_(name, data) {
  sheet_(name).appendRow(COLUMNS[name].map((column) => (data[column] === undefined ? '' : data[column])));
}

function update_(name, row, changes) {
  const sheet = sheet_(name);
  Object.keys(changes).forEach((column) => {
    sheet.getRange(row.row, COLUMNS[name].indexOf(column) + 1).setValue(changes[column]);
    row[column] = changes[column];
  });
}

// Written at once so a later failure cannot lose what was already sent.
function save_(name, row, changes) {
  update_(name, row, changes);
  SpreadsheetApp.flush();
}

function findItem_(id) {
  return readRows_('items').find((i) => i.client_item_id === id);
}

// ---------- Input ----------

function parseBody_(e) {
  const raw = e && e.postData && e.postData.contents;
  if (!raw || raw.length > MAX_FILE_BYTES * 1.4 * (MAX_PHOTOS + 1)) throw userError_('ไฟล์ใหญ่เกินไปหรือไม่มีข้อมูล');
  let body;
  try {
    body = JSON.parse(raw);
  } catch (err) {
    throw userError_('ข้อมูลไม่ถูกต้อง');
  }
  if (!body || typeof body !== 'object') throw userError_('ข้อมูลไม่ถูกต้อง');
  return body;
}

function readFile_(kind, file) {
  const types = FILE_TYPES[kind];
  if (!file || typeof file.mime !== 'string' || !Object.prototype.hasOwnProperty.call(types, file.mime)
      || typeof file.data !== 'string') {
    throw userError_('ไม่รองรับไฟล์ชนิดนี้');
  }
  let bytes;
  try {
    bytes = Utilities.base64Decode(file.data);
  } catch (err) {
    throw userError_('ไฟล์เสียหาย');
  }
  if (bytes.length > MAX_FILE_BYTES) throw userError_('ไฟล์ใหญ่เกินไป');
  if (!hasSignature_(bytes, file.mime)) throw userError_('ไฟล์ไม่ตรงชนิด');
  return Utilities.newBlob(bytes, file.mime, Utilities.getUuid() + '.' + types[file.mime]);
}

function hasSignature_(bytes, mime) {
  // Apps Script bytes are signed.
  const hex = bytes.slice(0, 8).map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
  if (mime === 'image/jpeg') return hex.startsWith('ffd8ff');
  if (mime === 'audio/webm') return hex.startsWith('1a45dfa3');
  if (mime === 'audio/mp4') return hex.slice(8) === '66747970';
  return false;
}

function isUuid_(value) {
  return typeof value === 'string' && UUID.test(value);
}

// ---------- Helpers ----------

// Call inside withLock_.
function bump_(name, windowSeconds, limit) {
  const cache = CacheService.getScriptCache();
  const key = name + '_' + Math.floor(Date.now() / 1000 / windowSeconds);
  const count = Number(cache.get(key) || 0) + 1;
  if (count > limit) throw userError_('ส่งบ่อยเกินไป รอสักครู่แล้วลองใหม่');
  cache.put(key, String(count), windowSeconds);
}

// Call inside withLock_. The cache lasts 6 hours at most, so longer counts are properties.
function countPeriod_(name, format, limit) {
  const props = PropertiesService.getScriptProperties();
  const period = Utilities.formatDate(new Date(), 'Asia/Bangkok', format);
  const parts = String(props.getProperty(name) || '').split(' ');
  const count = (parts[0] === period ? Number(parts[1]) : 0) + 1;
  if (count > limit) return false;
  props.setProperty(name, period + ' ' + count);
  return true;
}

// Not reentrant: releasing an inner lock would also release the outer one.
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function monthFolder_() {
  const name = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM');
  const root = DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID'));
  const found = root.getFoldersByName(name);
  return found.hasNext() ? found.next() : root.createFolder(name);
}

function telegram_(method, payload) {
  const token = prop_('TG_BOT_TOKEN').trim();
  if (!/^\d+:[\w-]+$/.test(token)) throw new Error('TG_BOT_TOKEN format is invalid');
  let res;
  try {
    res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'post',
      payload: payload,
      muteHttpExceptions: true,
    });
  } catch (err) {
    // The original message can include the URL, which contains the token.
    const denied = /permission|authorization|external_request/i.test(err.message);
    throw new Error('Telegram ' + method + (denied ? ': external request permission not granted' : ' request failed'));
  }
  let data;
  try {
    data = JSON.parse(res.getContentText());
  } catch (err) {
    throw new Error('Telegram ' + method + ' HTTP ' + res.getResponseCode());
  }
  if (!data.ok) throw new Error('Telegram ' + method + ': ' + data.description);
  return data.result;
}

function split_(value) {
  return String(value || '').split(',').filter(Boolean);
}

function prop_(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (!value) throw new Error('Missing Script Property: ' + name);
  return value;
}

function userError_(message) {
  const err = new Error(message);
  err.userMessage = message;
  return err;
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
