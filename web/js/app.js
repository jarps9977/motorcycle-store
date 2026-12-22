import {
  MAX_ITEMS, clearDraft, countItems, isWaiting, listHistory, listItems, loadDraft, refreshHistory, removeItem,
  saveDraft, saveItem, sendCart, setWaiting,
} from './cart.js';
import { shrink } from './camera.js';
import { askForMic, canRecognize, canRecord, micHelp, recognize, record } from './voice.js';

const MAX_PHOTOS = 3;
const MAX_NOTE = 300;
const RETRY_MS = 30000;
const SCREENS = ['home', 'item', 'cart', 'history', 'sent'];
const STATUS_TEXT = {
  pending: '🟡 รอสั่ง', ordered: '🔵 สั่งแล้ว', received: '🟢 ได้ของแล้ว', not_found: '🔴 หาไม่ได้',
};
const $ = (id) => document.getElementById(id);

const emptyDraft = () => ({ photos: [], audio: null, note: '', qty: 1 });
let draft = emptyDraft();
let stopSpeech = null;
let stopRecording = null;
let micBusy = false;
let photoBusy = false;
let sending = false;

function setStatus(id, text, isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', isError);
}

function confirmDelete(text) {
  const dialog = $('confirm');
  $('confirmText').textContent = text;
  dialog.returnValue = 'no';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

// Object URLs are released when the same place is drawn again.
const urls = {};
function resetUrls(place) {
  (urls[place] || []).forEach((url) => URL.revokeObjectURL(url));
  urls[place] = [];
}
function urlFor(place, blob) {
  const url = URL.createObjectURL(blob);
  urls[place].push(url);
  return url;
}

// ---------- Screens ----------

let current = '';

function go(screen) {
  if (location.hash === '#' + screen) show();
  else location.hash = screen;
}

async function show() {
  const wanted = location.hash.slice(1);
  let screen = SCREENS.includes(wanted) ? wanted : 'home';
  if (sending) screen = 'cart';
  if (screen === 'sent' && !$('sentDetail').textContent) screen = 'home';
  if (current === 'item' && screen !== 'item') stopMic();
  const changed = screen !== current;
  current = screen;
  SCREENS.forEach((name) => { $('screen-' + name).hidden = name !== screen; });
  [['navHome', 'home'], ['navCart', 'cart'], ['navHistory', 'history']].forEach(([id, name]) => {
    if (screen === name) $(id).setAttribute('aria-current', 'page');
    else $(id).removeAttribute('aria-current');
  });
  if (screen === 'item') renderItem();
  if (screen === 'cart') await renderCart();
  if (screen === 'history') await showHistory();
  await renderCount();
  if (changed) {
    scrollTo(0, 0);
    $('screen-' + screen).querySelector('h1').focus({ preventScroll: true });
  }
}

async function renderCount() {
  const count = await countItems();
  $('badge').hidden = !count;
  $('badge').textContent = count;
  $('add').disabled = $('addMore').disabled = sending || (count >= MAX_ITEMS && !draft.replaces);
  setStatus('homeStatus', count >= MAX_ITEMS ? `ตะกร้าเต็ม ${MAX_ITEMS} รายการแล้ว ส่งก่อนแล้วค่อยเพิ่ม` : '');
}

window.addEventListener('hashchange', show);
$('add').addEventListener('click', () => go('item'));
$('addMore').addEventListener('click', () => go('item'));
$('sentHome').addEventListener('click', () => go('home'));

// ---------- Item ----------

let draftTimer = 0;
let draftQueue = Promise.resolve();

// Android may close the page while the camera is open, so every change is stored.
function storeDraft() {
  clearTimeout(draftTimer);
  const snapshot = { ...draft, photos: [...draft.photos] };
  draftQueue = draftQueue.then(() => saveDraft(snapshot)).catch((err) => {
    console.error(err);
    setStatus('itemStatus', 'พื้นที่ในเครื่องอาจเต็ม', true);
  });
}

function resetDraft() {
  clearTimeout(draftTimer);
  draft = emptyDraft();
  draftQueue = draftQueue.then(clearDraft).catch(console.error);
  ['photoStatus', 'speechStatus', 'audioStatus', 'itemStatus'].forEach((id) => setStatus(id, ''));
  return draftQueue;
}

function renderItem() {
  $('itemTitle').textContent = draft.replaces ? 'แก้ไขรายการ' : 'เพิ่มอะไหล่';
  $('save').textContent = draft.replaces ? '✔ บันทึก' : '✔ ใส่ตะกร้า';
  $('discard').textContent = draft.replaces ? 'ไม่แก้แล้ว' : 'ไม่เอารายการนี้';
  $('note').value = draft.note;
  renderPhotos();
  renderAudio();
  renderQty();
  renderBusy();
}

function renderBusy() {
  const busy = micBusy || photoBusy;
  $('save').disabled = $('discard').disabled = busy;
  $('record').disabled = !canRecord || (micBusy && !stopRecording);
  $('speech').disabled = micBusy && !stopSpeech;
  $('removeAudio').disabled = micBusy;
  $('photo').disabled = photoBusy || draft.photos.length >= MAX_PHOTOS;
  $('photoLabel').classList.toggle('disabled', $('photo').disabled);
}

function renderPhotos() {
  resetUrls('photos');
  $('photos').replaceChildren(...draft.photos.map((blob, index) => {
    const box = document.createElement('div');
    const img = document.createElement('img');
    img.src = urlFor('photos', blob);
    img.alt = 'รูปที่ ' + (index + 1);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = '🗑️ ลบรูป';
    remove.addEventListener('click', () => {
      draft.photos.splice(draft.photos.indexOf(blob), 1);
      storeDraft();
      renderPhotos();
      renderBusy();
    });
    box.append(img, remove);
    return box;
  }));
  const count = draft.photos.length;
  $('photoLabel').textContent = count >= MAX_PHOTOS ? `ครบ ${MAX_PHOTOS} รูปแล้ว` : count ? '📷 ถ่ายเพิ่ม' : '📷 ถ่ายรูป';
}

$('photo').addEventListener('change', async () => {
  const file = $('photo').files[0];
  if (!file) return;
  photoBusy = true;
  setStatus('photoStatus', 'กำลังเตรียมรูป...');
  renderBusy();
  try {
    draft.photos.push(await shrink(file));
    storeDraft();
    setStatus('photoStatus', '');
  } catch (err) {
    setStatus('photoStatus', err.message, true);
  } finally {
    $('photo').value = '';
    photoBusy = false;
    renderPhotos();
    renderBusy();
  }
});

$('note').addEventListener('input', () => {
  draft.note = $('note').value;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(storeDraft, 500);
});

// Uses the keyboard's own microphone, so the page needs no permission.
$('keyboard').addEventListener('click', () => {
  // iOS opens the keyboard only when focus happens inside the tap handler.
  $('note').focus();
  $('note').setSelectionRange($('note').value.length, $('note').value.length);
  setStatus('speechStatus', 'กดรูปไมค์บนคีย์บอร์ด แล้วพูดได้เลย');
});

function showMicError(id, err) {
  $('micSteps').hidden = err.name !== 'NotAllowedError';
  setStatus(id, micHelp(err.name), true);
}

function stopMic() {
  if (stopSpeech) stopSpeech();
  if (stopRecording) stopRecording();
}

$('speech').hidden = !canRecognize;
$('speech').addEventListener('click', async () => {
  if (stopSpeech) {
    stopSpeech();
    return;
  }
  micBusy = true;
  renderBusy();
  setStatus('speechStatus', 'ถ้าเครื่องถาม ให้กด "อนุญาต"');
  try {
    await askForMic();
  } catch (err) {
    micBusy = false;
    if (err.name === 'NotAllowedError') $('speech').hidden = true;
    showMicError('speechStatus', err);
    renderBusy();
    return;
  }
  const before = $('note').value.trim();
  $('speech').textContent = '⏹ หยุดพูด';
  $('speech').classList.add('active');
  setStatus('speechStatus', 'กำลังฟัง...');
  let done = false;
  const stop = recognize({
    onText: (heard) => {
      draft.note = [before, heard].filter(Boolean).join(' ').slice(0, MAX_NOTE);
      $('note').value = draft.note;
    },
    onEnd: ({ heard, error }) => {
      done = true;
      stopSpeech = null;
      micBusy = false;
      $('speech').textContent = '🗣️ เริ่มพูด';
      $('speech').classList.remove('active');
      if (heard) storeDraft();
      if (heard) setStatus('speechStatus', '');
      else if (!error || error === 'no-speech') setStatus('speechStatus', 'ไม่ได้ยินเสียง ลองอีกครั้ง', true);
      else setStatus('speechStatus', 'ยังใช้ไม่ได้ ลองกดอีกครั้ง หรือกด "พูดผ่านคีย์บอร์ด"', true);
      renderBusy();
    },
  });
  if (!done) stopSpeech = stop;
  renderBusy();
});

function renderAudio() {
  resetUrls('audio');
  $('player').hidden = $('removeAudio').hidden = !draft.audio;
  if (draft.audio) $('player').src = urlFor('audio', draft.audio);
  else $('player').removeAttribute('src');
  $('record').textContent = draft.audio ? '🎤 อัดใหม่' : '🎤 เริ่มอัด';
}

$('record').addEventListener('click', async () => {
  if (stopRecording) {
    stopRecording();
    return;
  }
  micBusy = true;
  $('player').pause();
  renderBusy();
  setStatus('audioStatus', 'ถ้าเครื่องถาม ให้กด "อนุญาต"');
  try {
    stopRecording = await record({
      onTick: (seconds) => setStatus('audioStatus', `กำลังอัด ${seconds} วินาที`),
      onStop: (blob) => {
        stopRecording = null;
        micBusy = false;
        $('record').classList.remove('active');
        if (blob.size) {
          draft.audio = blob;
          storeDraft();
        }
        setStatus('audioStatus', blob.size ? '' : 'ไม่ได้เสียง ลองอัดใหม่', !blob.size);
        renderAudio();
        renderBusy();
      },
    });
    $('record').textContent = '⏹ หยุดอัด';
    $('record').classList.add('active');
    // The user may have left while the permission prompt was open.
    if (current !== 'item') stopRecording();
  } catch (err) {
    micBusy = false;
    showMicError('audioStatus', err);
  }
  renderBusy();
});

$('removeAudio').addEventListener('click', () => {
  draft.audio = null;
  storeDraft();
  renderAudio();
});

function renderQty() {
  $('qty').textContent = draft.qty;
  $('minus').disabled = draft.qty <= 1;
  $('plus').disabled = draft.qty >= 99;
}

function changeQty(step) {
  draft.qty = Math.min(99, Math.max(1, draft.qty + step));
  storeDraft();
  renderQty();
}

$('minus').addEventListener('click', () => changeQty(-1));
$('plus').addEventListener('click', () => changeQty(1));

$('save').addEventListener('click', async () => {
  draft.note = $('note').value.trim();
  if (!draft.photos.length && !draft.audio && !draft.note) {
    setStatus('itemStatus', 'ใส่รูป ข้อความ หรือเสียง อย่างน้อย 1 อย่าง', true);
    return;
  }
  $('save').disabled = true;
  try {
    await saveItem(draft);
    await stopWaiting();
    await resetDraft();
    go('cart');
  } catch (err) {
    console.error(err);
    setStatus('itemStatus', 'บันทึกไม่ได้ พื้นที่ในเครื่องอาจเต็ม', true);
    $('save').disabled = false;
  }
});

$('discard').addEventListener('click', async () => {
  const editing = Boolean(draft.replaces);
  const hasContent = draft.photos.length || draft.audio || $('note').value.trim();
  if (!editing && hasContent && !await confirmDelete('ลบรายการที่กำลังทำอยู่ไหม')) return;
  await resetDraft();
  go(editing ? 'cart' : 'home');
});

// ---------- Cart ----------

// Shared by the cart and the history.
function itemSummary(item, index, place) {
  const summary = document.createElement('div');
  summary.className = 'summary';
  let picture;
  if (item.photos.length) {
    picture = document.createElement('img');
    picture.src = urlFor(place, item.photos[0]);
    picture.alt = 'รูปรายการที่ ' + (index + 1);
  } else {
    picture = document.createElement('div');
    picture.className = 'icon';
    picture.textContent = item.audio ? '🎤' : '📝';
  }
  const text = document.createElement('div');
  const count = document.createElement('p');
  count.className = 'count';
  count.textContent = `จำนวน ${item.qty}` + (item.audio ? ' 🔊' : '');
  const note = document.createElement('p');
  note.textContent = item.note;
  text.append(count, note);
  if (item.status) {
    const status = document.createElement('p');
    status.textContent = STATUS_TEXT[item.status] || STATUS_TEXT.pending;
    text.append(status);
  }
  summary.append(picture, text);
  return summary;
}

function cartRow(item, index) {
  const row = document.createElement('li');
  const summary = itemSummary(item, index, 'cart');
  const actions = document.createElement('div');
  actions.className = 'actions';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'secondary';
  edit.textContent = '✏️ แก้ไข';
  edit.setAttribute('aria-label', 'แก้ไขรายการที่ ' + (index + 1));
  edit.addEventListener('click', () => editItem(item));
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'secondary';
  remove.textContent = '🗑️ ลบ';
  remove.setAttribute('aria-label', 'ลบรายการที่ ' + (index + 1));
  remove.addEventListener('click', async () => {
    if (!await confirmDelete('ลบรายการนี้ไหม')) return;
    await removeItem(item.id);
    await stopWaiting();
    if (draft.replaces === item.id) await resetDraft();
    await show();
  });
  actions.append(edit, remove);
  row.append(summary, actions);
  return row;
}

async function editItem(item) {
  const unsaved = draft.photos.length || draft.audio || draft.note;
  if (unsaved && draft.replaces !== item.id && !await confirmDelete('มีรายการที่ทำค้างไว้ ลบรายการนั้นไหม')) return;
  if (draft.replaces !== item.id) {
    await resetDraft();
    draft = {
      photos: [...item.photos], audio: item.audio, note: item.note, qty: item.qty, addedAt: item.addedAt, replaces: item.id,
    };
    storeDraft();
  }
  go('item');
}

async function renderCart() {
  const items = await listItems();
  resetUrls('cart');
  $('cartList').replaceChildren(...items.map(cartRow));
  $('cartEmpty').hidden = items.length > 0;
  $('send').hidden = !items.length;
  $('send').textContent = `📤 ส่งทั้งหมด ${items.length} รายการ`;
  if (!sending && !await isWaiting()) setStatus('sendStatus', '');
}

// Changing the cart cancels the automatic retry, so nothing goes out half edited.
async function stopWaiting() {
  await setWaiting(false);
  setStatus('sendStatus', '');
}

function lockCart(locked) {
  sending = locked;
  $('screen-cart').querySelectorAll('button').forEach((el) => { el.disabled = locked; });
  document.querySelector('nav').classList.toggle('locked', locked);
  document.querySelector('nav').inert = locked;
}

async function send() {
  if (sending) return;
  lockCart(true);
  setStatus('sendStatus', 'กำลังส่ง...');
  try {
    const { orderNos, sent } = await sendCart((n, total) => {
      setStatus('sendStatus', `กำลังส่ง ${n} จาก ${total} อย่าปิดหน้านี้`);
    });
    await setWaiting(false);
    setStatus('sendStatus', '');
    $('sentDetail').textContent = `${sent} รายการ` + (orderNos.length ? ` · เลขที่ ${orderNos.join(', ')}` : '');
    lockCart(false);
    if (draft.replaces) await resetDraft();
    go('sent');
  } catch (err) {
    await setWaiting(Boolean(err.offline)).catch(console.error);
    lockCart(false);
    await show();
    setStatus('sendStatus', err.offline
      ? 'เน็ตมีปัญหา ยังส่งไม่ครบ เปิดแอปนี้ไว้ เดี๋ยวส่งให้เองเมื่อเน็ตมา'
      : 'ส่งไม่สำเร็จ: ' + err.message, true);
  }
}

$('send').addEventListener('click', send);

async function sendIfWaiting() {
  if (sending || document.hidden || !navigator.onLine || !['home', 'cart'].includes(current)) return;
  if (!await isWaiting() || !await countItems()) return;
  go('cart');
  await send();
}

window.addEventListener('online', sendIfWaiting);
setInterval(() => sendIfWaiting().catch(console.error), RETRY_MS);

// ---------- History ----------

const dateFormat = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function askAgain(item, button) {
  button.disabled = true;
  if (await countItems() >= MAX_ITEMS) {
    button.textContent = 'ตะกร้าเต็มแล้ว';
    return;
  }
  const { id, status, addedAt, uploaded, ...copy } = item;
  await saveItem(copy);
  await stopWaiting();
  button.textContent = '✔ ใส่ตะกร้าแล้ว';
  await renderCount();
}

function historyOrder(order, isOpen) {
  const box = document.createElement('details');
  box.dataset.id = order.id;
  box.open = isOpen;
  const title = document.createElement('summary');
  title.textContent = 'เลขที่ ' + order.orderNo;
  const received = order.items.filter((i) => i.status === 'received').length;
  const missing = order.items.filter((i) => i.status === 'not_found').length;
  [
    dateFormat.format(order.sentAt),
    `ได้แล้ว ${received} จาก ${order.items.length}` + (missing ? ` · หาไม่ได้ ${missing}` : ''),
  ].forEach((line) => {
    const small = document.createElement('small');
    small.textContent = line;
    title.append(small);
  });
  const list = document.createElement('ul');
  list.className = 'orderItems';
  list.append(...order.items.map((item, index) => {
    const row = document.createElement('li');
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'secondary';
    again.textContent = '🔁 ขออีกครั้ง';
    again.addEventListener('click', () => askAgain(item, again).catch((err) => {
      console.error(err);
      again.textContent = 'บันทึกไม่ได้ พื้นที่ในเครื่องอาจเต็ม';
    }));
    row.append(itemSummary(item, index, 'history'), again);
    return row;
  }));
  box.append(title, list);
  return box;
}

async function renderHistory() {
  const orders = await listHistory();
  const open = new Set(Array.from($('historyList').querySelectorAll('details[open]'), (el) => el.dataset.id));
  resetUrls('history');
  $('historyList').replaceChildren(...orders.map((order) => historyOrder(order, open.has(order.id))));
  $('historyEmpty').hidden = orders.length > 0;
  return orders.length;
}

async function showHistory() {
  if (!await renderHistory()) return;
  setStatus('historyStatus', 'กำลังดูสถานะล่าสุด...');
  // Not awaited: saved statuses are shown while the new ones load.
  refreshHistory().then(async () => {
    if (current === 'history') await renderHistory();
    setStatus('historyStatus', '');
  }).catch((err) => {
    console.error(err);
    setStatus('historyStatus', 'ดูสถานะล่าสุดไม่ได้ อันนี้คือครั้งก่อน', true);
  });
}

// ---------- Start ----------

document.addEventListener('visibilitychange', () => {
  if (document.hidden && current === 'item' && draftTimer) storeDraft();
  if (!document.hidden) sendIfWaiting().catch(console.error);
});

async function start() {
  if (!canRecord) setStatus('audioStatus', 'เครื่องนี้อัดเสียงไม่ได้', true);
  try {
    draft = await loadDraft() || emptyDraft();
    await show();
    sendIfWaiting().catch(console.error);
  } catch (err) {
    console.error(err);
    $('screen-home').hidden = false;
    $('add').disabled = true;
    setStatus('homeStatus', 'เปิดที่เก็บข้อมูลไม่ได้ ปิดโหมดส่วนตัวแล้วเปิดใหม่', true);
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
}

start();
