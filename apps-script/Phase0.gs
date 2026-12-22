// Phase 0 feasibility tests. Replaced by the real backend in Phase 1.
// Secrets live in Script Properties only.

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_REQUESTS_PER_HOUR = 60;
const MAX_VISION_CALLS = 50;
const FILE_TYPES = {
  photo: { 'image/jpeg': 'jpg' },
  audio: { 'audio/mp4': 'm4a', 'audio/webm': 'webm' },
};

// ---------- Run these from the editor ----------

// Send any message to the bot first, then run this. Fails once a webhook is set.
function findChatId() {
  const updates = telegram_('getUpdates', {});
  const ids = updates.filter((u) => u.message).map((u) => u.message.chat.id);
  console.log(ids.length ? 'ADMIN_CHAT_ID: ' + Array.from(new Set(ids)).join(', ') : 'No message found');
}

// Triggers the authorization prompt for Drive and external requests.
function checkSetup() {
  DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID')).getName();
  telegram_('sendMessage', { chat_id: prop_('ADMIN_CHAT_ID'), text: 'ตั้งค่าถูกต้อง ✅' });
  console.log('OK');
}

function setWebhook() {
  const url = prop_('WEBAPP_URL');
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
    throw new Error('WEBAPP_URL must end with /exec');
  }
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('TG_WEBHOOK_KEY');
  if (!key) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('TG_WEBHOOK_KEY', key);
  }
  telegram_('setWebhook', {
    url: url + '?key=' + encodeURIComponent(key),
    allowed_updates: JSON.stringify(['callback_query']),
    drop_pending_updates: 'true',
  });
  telegram_('sendMessage', {
    chat_id: prop_('ADMIN_CHAT_ID'),
    text: 'กดปุ่มนี้ 1 ครั้ง แล้วรอ 2 นาที',
    reply_markup: JSON.stringify({ inline_keyboard: [[{ text: 'ทดสอบปุ่ม', callback_data: 'phase0' }]] }),
  });
}

function checkWebhook() {
  const info = telegram_('getWebhookInfo', {});
  // The URL contains the webhook key, so log selected fields only.
  console.log(JSON.stringify({
    pending: info.pending_update_count,
    lastError: info.last_error_message || 'none',
    lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
  }));
}

function removeWebhook() {
  telegram_('deleteWebhook', { drop_pending_updates: 'true' });
}

// ---------- Web app ----------

function doPost(e) {
  if (e && e.parameter && e.parameter.key !== undefined) return handleWebhook_(e);
  try {
    return json_({ ok: true, detail: handleTest_(e) });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: err.userMessage || 'ระบบมีปัญหา ลองใหม่อีกครั้ง' });
  }
}

function handleTest_(e) {
  limitRate_();
  const body = parseBody_(e);
  if (body.kind !== 'item') throw userError_('ข้อมูลไม่ถูกต้อง');
  return sendItem_(body);
}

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
  const count = increment_('update_' + update.update_id, 21600);
  if (count > 5) return;
  // Report before answering: a retried query may already be too old to answer.
  telegram_('sendMessage', {
    chat_id: prop_('ADMIN_CHAT_ID'),
    text: 'webhook ได้รับปุ่ม #' + update.update_id + ' ครั้งที่ ' + count,
  });
  telegram_('answerCallbackQuery', { callback_query_id: query.id });
}

// ---------- Tests ----------

function sendItem_(body) {
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  const info = typeof body.info === 'string' ? body.info.slice(0, 500) : '';
  if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/.test(body.id)
      || !Number.isInteger(body.qty) || body.qty < 1 || body.qty > 99 || note.length > 300) {
    throw userError_('ข้อมูลไม่ถูกต้อง');
  }
  const photo = body.photo ? readFile_('photo', body.photo) : null;
  const audio = body.audio ? readFile_('audio', body.audio) : null;
  if (!photo && !audio && !note) throw userError_('ยังไม่ได้ใส่ข้อมูล');

  // Remember finished steps so a retry does not send them twice.
  const cache = CacheService.getScriptCache();
  if (cache.get('done_' + body.id)) return '';
  let messageId = Number(cache.get('main_' + body.id));
  if (!messageId) {
    const text = 'x' + body.qty + (note ? '\n' + note : '');
    messageId = photo ? sendPhoto_(photo, text) : sendText_(text);
    cache.put('main_' + body.id, String(messageId), 21600);
  }
  if (audio) sendAudio_(audio, messageId);
  cache.put('done_' + body.id, '1', 21600);

  // The item is delivered; test extras must not fail it.
  try {
    if (info) sendText_('ข้อมูลเครื่อง\n' + info, messageId);
    if (photo) searchVision_(photo, messageId);
  } catch (err) {
    console.error(err);
  }
  return '';
}

function sendText_(text, replyTo) {
  const payload = { chat_id: prop_('ADMIN_CHAT_ID'), text: text };
  if (replyTo) {
    payload.reply_parameters = JSON.stringify({ message_id: replyTo });
    payload.disable_notification = 'true';
  }
  return telegram_('sendMessage', payload).message_id;
}

function sendAudio_(blob, replyTo) {
  const base = {
    chat_id: prop_('ADMIN_CHAT_ID'),
    reply_parameters: JSON.stringify({ message_id: replyTo }),
    disable_notification: 'true',
  };
  if (blob.getContentType() === 'audio/mp4') {
    try {
      telegram_('sendVoice', Object.assign({ voice: blob }, base));
      return;
    } catch (err) {
      console.error(err);
    }
  }
  telegram_('sendDocument', Object.assign({ document: blob }, base));
}

function sendPhoto_(blob, caption) {
  const file = DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID')).createFile(blob);
  // Lens fetches the image itself, so it needs link access.
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const id = file.getId();
  const candidates = [
    ['Lens A', 'https://drive.google.com/thumbnail?id=' + id + '&sz=w1280'],
    ['Lens B', 'https://lh3.googleusercontent.com/d/' + id + '=w1280'],
    ['Lens C', 'https://drive.google.com/uc?export=download&id=' + id],
  ];
  const buttons = candidates.map((c) => [{
    text: '🔍 ' + c[0],
    url: 'https://lens.google.com/uploadbyurl?url=' + encodeURIComponent(c[1]),
  }]);
  return telegram_('sendPhoto', {
    chat_id: prop_('ADMIN_CHAT_ID'),
    photo: blob,
    caption: caption,
    reply_markup: JSON.stringify({ inline_keyboard: buttons }),
  }).message_id;
}

function searchVision_(blob, replyTo) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('VISION_API_KEY');
  if (!key) return;
  const used = countVisionCall_(props);
  if (used > MAX_VISION_CALLS) return;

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
  const links = (web.pagesWithMatchingImages || [])
    .map((p) => p.url)
    .filter((u) => /^https:\/\/(?:[a-z0-9-]+\.)*shopee\.co\.th\//i.test(u))
    .slice(0, 3);
  const labels = (web.bestGuessLabels || []).map((l) => l.label).filter(Boolean);
  const entities = (web.webEntities || []).map((x) => x.description).filter(Boolean).slice(0, 5);
  const keyword = labels[0] || entities[0];
  const lines = [
    'Vision รูปที่ ' + used,
    'ลิงก์ Shopee ตรงรูป: ' + links.length,
    ...links,
    'ชื่อที่เดา: ' + (labels.join(', ') || '-'),
    'คำที่เกี่ยวข้อง: ' + (entities.join(', ') || '-'),
  ];
  if (keyword) lines.push('ค้นด้วยชื่อ: https://shopee.co.th/search?keyword=' + encodeURIComponent(keyword));
  sendText_(lines.join('\n').slice(0, 4000), replyTo);
}

// ---------- Helpers ----------

function parseBody_(e) {
  const raw = e && e.postData && e.postData.contents;
  if (!raw || raw.length > MAX_FILE_BYTES * 1.4 * 2) throw userError_('ไฟล์ใหญ่เกินไปหรือไม่มีข้อมูล');
  let body;
  try {
    body = JSON.parse(raw);
  } catch (err) {
    throw userError_('ข้อมูลไม่ถูกต้อง');
  }
  if (!body || typeof body !== 'object') throw userError_('ข้อมูลไม่ถูกต้อง');
  return body;
}

function readFile_(kind, body) {
  const types = FILE_TYPES[kind];
  if (typeof body.mime !== 'string' || !Object.prototype.hasOwnProperty.call(types, body.mime)
      || typeof body.data !== 'string') {
    throw userError_('ไม่รองรับไฟล์ชนิดนี้');
  }
  let bytes;
  try {
    bytes = Utilities.base64Decode(body.data);
  } catch (err) {
    throw userError_('ไฟล์เสียหาย');
  }
  if (bytes.length > MAX_FILE_BYTES) throw userError_('ไฟล์ใหญ่เกินไป');
  if (!hasSignature_(bytes, body.mime)) throw userError_('ไฟล์ไม่ตรงชนิด');
  return Utilities.newBlob(bytes, body.mime, 'phase0-' + Date.now() + '.' + types[body.mime]);
}

function hasSignature_(bytes, mime) {
  // Apps Script bytes are signed.
  const hex = bytes.slice(0, 8).map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
  if (mime === 'image/jpeg') return hex.startsWith('ffd8ff');
  if (mime === 'audio/webm') return hex.startsWith('1a45dfa3');
  if (mime === 'audio/mp4') return hex.slice(8) === '66747970';
  return false;
}

function limitRate_() {
  const hour = Math.floor(Date.now() / 3600000);
  if (increment_('rate_' + hour, 3600) > MAX_REQUESTS_PER_HOUR) {
    throw userError_('ส่งบ่อยเกินไป รอสักครู่');
  }
}

function increment_(key, ttlSeconds) {
  return withLock_(() => {
    const cache = CacheService.getScriptCache();
    const count = Number(cache.get(key) || 0) + 1;
    cache.put(key, String(count), ttlSeconds);
    return count;
  });
}

function countVisionCall_(props) {
  return withLock_(() => {
    const count = Number(props.getProperty('PHASE0_VISION_COUNT') || 0) + 1;
    props.setProperty('PHASE0_VISION_COUNT', String(count));
    return count;
  });
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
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
