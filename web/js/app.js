import {
  MAX_ITEMS, clearDraft, countItems, isWaiting, listHistory, listItems, loadDraft, refreshHistory, removeItem,
  saveDraft, saveItem, sendCart, setWaiting,
} from './cart.js';
import { shrink } from './camera.js';
import { askForMic, canRecognize, canRecord, micHelp, recognize, record } from './voice.js';

const MAX_PHOTOS = 3;
const MAX_NOTE = 300;
const RETRY_MS = 30000;
const SCREENS = ['home', 'item', 'cart', 'history', 'order', 'sent'];
const ROW_GAP = 8;
const STATUSES = {
  pending: { icon: 'clock', text: 'รอสั่ง' },
  ordered: { icon: 'box', text: 'สั่งแล้ว' },
  received: { icon: 'check', text: 'ได้ของแล้ว' },
  not_found: { icon: 'cross', text: 'หาไม่ได้' },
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

const SVG = 'http://www.w3.org/2000/svg';

function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

function setLabel(el, iconName, text) {
  el.replaceChildren(icon(iconName), text);
}

function makeButton(className, iconName, text, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  setLabel(button, iconName, text);
  button.addEventListener('click', () => onClick(button));
  return button;
}

// Large, so the number is easy to read out on the phone.
function orderNumber(orderNo) {
  const box = document.createElement('span');
  box.className = 'orderNumber';
  const caption = document.createElement('small');
  caption.textContent = 'เลขที่';
  const number = document.createElement('b');
  number.textContent = orderNo;
  box.append(caption, ' ', number);
  return box;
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
let openOrder = '';

function go(screen) {
  if (location.hash === '#' + screen) show();
  else location.hash = screen;
}

async function show() {
  const wanted = location.hash.slice(1);
  let screen = SCREENS.includes(wanted) ? wanted : 'home';
  if (sending) screen = 'cart';
  if (screen === 'sent' && !$('sentNumbers').childElementCount) screen = 'home';
  if (screen === 'order' && !openOrder) screen = 'history';
  if (current === 'item' && screen !== 'item') stopMic();
  const changed = screen !== current;
  current = screen;
  // The item screen has its own action bar in place of the menu.
  document.querySelector('nav').hidden = screen === 'item';
  SCREENS.forEach((name) => { $('screen-' + name).hidden = name !== screen; });
  [['navHome', 'home'], ['navCart', 'cart'], ['navHistory', 'history']].forEach(([id, name]) => {
    if (screen === name || (screen === 'order' && name === 'history')) $(id).setAttribute('aria-current', 'page');
    else $(id).removeAttribute('aria-current');
  });
  if (screen === 'item') renderItem();
  if (screen === 'cart') await renderCart();
  if (screen === 'history') await showHistory();
  if (screen === 'order') await renderOrder();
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
  const full = count >= MAX_ITEMS;
  const unfinished = hasContent();
  $('shutter').disabled = $('add').disabled = $('addMore').disabled = sending || (full && !draft.replaces);
  $('shutterText').textContent = unfinished ? 'ทำรายการที่ค้างไว้ต่อ' : 'ถ่ายรูปอะไหล่';
  $('add').hidden = unfinished;
  setStatus('homeStatus', full ? `ตะกร้าเต็ม ${MAX_ITEMS} รายการแล้ว ส่งก่อนแล้วค่อยเพิ่ม` : '');
}

function hasContent() {
  return Boolean(draft.photos.length || draft.audio || draft.note.trim());
}

window.addEventListener('hashchange', show);
$('shutter').addEventListener('click', () => {
  if (hasContent()) go('item');
  else $('photo').click();
});
$('takePhoto').addEventListener('click', () => $('photo').click());
$('add').addEventListener('click', () => {
  selectTab('more');
  go('item');
});
$('addMore').addEventListener('click', () => {
  selectTab('photo');
  go('item');
});
$('sentHome').addEventListener('click', () => go('home'));
$('orderBack').addEventListener('click', () => go('history'));

// ---------- Pages ----------

// Long lists are split into pages that fit the screen, so nothing needs scrolling.
const pagers = {};

['cart', 'history', 'order'].forEach((name) => {
  const turn = (step) => {
    pagers[name].page += step;
    layoutPage(name);
  };
  const previous = makeButton('secondary', 'back', 'ก่อนหน้า', () => turn(-1));
  const next = makeButton('secondary', 'next', 'ถัดไป', () => turn(1));
  next.append(next.firstChild);
  const label = document.createElement('span');
  label.setAttribute('role', 'status');
  $(name + 'Pager').append(previous, label, next);
  pagers[name] = { rows: [], page: 0, height: 0, previous, next, label };
  // The space changes with rotation, the browser toolbar and status messages.
  new ResizeObserver(() => {
    const height = $(name + 'List').clientHeight;
    if (height && height !== pagers[name].height) layoutPage(name);
  }).observe($(name + 'List'));
});

function showRows(name, rows) {
  pagers[name].rows = rows;
  $(name + 'List').hidden = !rows.length;
  layoutPage(name);
}

function layoutPage(name) {
  const pager = pagers[name];
  const { rows } = pager;
  const list = $(name + 'List');
  const bar = $(name + 'Pager');
  bar.hidden = true;
  list.replaceChildren(...rows);
  const rowHeight = Math.max(1, ...rows.map((row) => row.offsetHeight)) + ROW_GAP;
  const fit = () => Math.max(1, Math.floor((list.clientHeight + ROW_GAP) / rowHeight));
  let size = fit();
  if (rows.length > size) {
    bar.hidden = false;
    size = fit();
  }
  const pages = Math.max(1, Math.ceil(rows.length / size));
  pager.page = Math.min(Math.max(pager.page, 0), pages - 1);
  list.replaceChildren(...rows.slice(pager.page * size, (pager.page + 1) * size));
  list.scrollTop = 0;
  pager.label.textContent = `หน้า ${pager.page + 1}/${pages}`;
  pager.previous.disabled = pager.page === 0;
  pager.next.disabled = pager.page === pages - 1;
  pager.height = list.clientHeight;
  if (name === 'cart' && sending) lockCart(true);
}

// ---------- Item ----------

let draftTimer = 0;
let draftQueue = Promise.resolve();
let itemTab = 'photo';

function selectTab(name) {
  itemTab = name;
  [['tabPhoto', 'panelPhoto', 'photo'], ['tabMore', 'panelMore', 'more']].forEach(([tab, panel, key]) => {
    $(tab).setAttribute('aria-selected', String(key === name));
    $(panel).hidden = key !== name;
  });
  // The stop button is on the other tab, so recording must not go on unseen.
  if (name !== 'more') stopMic();
}

$('tabPhoto').addEventListener('click', () => selectTab('photo'));
$('tabMore').addEventListener('click', () => selectTab('more'));
$('micSteps').addEventListener('click', () => $('micDialog').showModal());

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
  setLabel($('save'), draft.replaces ? 'check' : 'basket', draft.replaces ? 'บันทึก' : 'ใส่ตะกร้า');
  setLabel($('discard'), 'back', draft.replaces ? 'ไม่แก้แล้ว' : 'ไม่เอารายการนี้');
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
  $('takePhoto').disabled = photoBusy || draft.photos.length >= MAX_PHOTOS;
}

function renderPhotos() {
  resetUrls('photos');
  $('photos').replaceChildren(...draft.photos.map((blob, index) => {
    const box = document.createElement('div');
    const img = document.createElement('img');
    img.src = urlFor('photos', blob);
    img.alt = 'รูปที่ ' + (index + 1);
    const remove = makeButton('quiet', 'trash', 'ลบรูป', () => {
      draft.photos.splice(draft.photos.indexOf(blob), 1);
      storeDraft();
      renderPhotos();
      renderBusy();
    });
    box.append(img, remove);
    return box;
  }));
  const count = draft.photos.length;
  // Three photos fill the row, so there is no room or need for the button.
  $('takePhoto').hidden = count >= MAX_PHOTOS;
  setLabel($('takePhoto'), 'camera', count ? 'ถ่ายอีกมุม' : 'ถ่ายรูป');
}

$('photo').addEventListener('change', async () => {
  const file = $('photo').files[0];
  if (!file) return;
  photoBusy = true;
  selectTab('photo');
  if (current !== 'item') go('item');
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

const SPEECH_LABEL = 'พูดให้เว็บพิมพ์';
$('speech').hidden = !canRecognize;
setLabel($('speech'), 'mic', SPEECH_LABEL);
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
  setLabel($('speech'), 'stop', 'หยุดพูด');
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
      setLabel($('speech'), 'mic', SPEECH_LABEL);
      $('speech').classList.remove('active');
      if (heard) storeDraft();
      if (heard) setStatus('speechStatus', '');
      else if (!error || error === 'no-speech') setStatus('speechStatus', 'ไม่ได้ยินเสียง ลองอีกครั้ง', true);
      else setStatus('speechStatus', 'ยังใช้ไม่ได้ ลองกดอีกครั้ง หรือกด "พูดผ่านคีย์บอร์ด"', true);
      renderBusy();
    },
  });
  if (!done) stopSpeech = stop;
  // The user may have left while the permission prompt was open.
  if (current !== 'item' || itemTab !== 'more') stopMic();
  renderBusy();
});

function renderAudio() {
  resetUrls('audio');
  $('player').hidden = $('removeAudio').hidden = !draft.audio;
  if (draft.audio) $('player').src = urlFor('audio', draft.audio);
  else $('player').removeAttribute('src');
  setLabel($('record'), 'mic', draft.audio ? 'อัดเสียงใหม่' : 'อัดเสียง');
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
    setLabel($('record'), 'stop', 'หยุดอัด');
    $('record').classList.add('active');
    // The user may have left while the permission prompt was open.
    if (current !== 'item' || itemTab !== 'more') stopMic();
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
    // A new item is last in the cart, so open the page that shows it.
    if (!draft.replaces) pagers.cart.page = Infinity;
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
  draft.note = $('note').value;
  if (!editing && hasContent() && !await confirmDelete('ลบรายการที่กำลังทำอยู่ไหม')) return;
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
    picture.className = 'blank';
    picture.append(icon(item.audio ? 'mic' : 'note'));
  }
  const text = document.createElement('div');
  const count = document.createElement('p');
  count.className = 'count';
  count.textContent = `${item.qty} ชิ้น`;
  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = item.note;
  text.append(count, note);
  if (item.audio) {
    const voice = document.createElement('p');
    voice.className = 'voice';
    voice.append(icon('mic'), 'มีเสียงพูด');
    text.append(voice);
  }
  if (item.status) {
    const name = STATUSES[item.status] ? item.status : 'pending';
    const status = document.createElement('p');
    status.className = 'state ' + name;
    status.append(icon(STATUSES[name].icon), STATUSES[name].text);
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
  const edit = makeButton('plain', 'edit', 'แก้ไข', () => editItem(item));
  edit.setAttribute('aria-label', 'แก้ไขรายการที่ ' + (index + 1));
  const remove = makeButton('plain remove', 'trash', 'ลบ', async () => {
    if (!await confirmDelete('ลบรายการนี้ไหม')) return;
    await removeItem(item.id);
    await stopWaiting();
    if (draft.replaces === item.id) await resetDraft();
    await show();
  });
  remove.setAttribute('aria-label', 'ลบรายการที่ ' + (index + 1));
  actions.append(edit, remove);
  row.append(summary, actions);
  return row;
}

async function editItem(item) {
  if (hasContent() && draft.replaces !== item.id && !await confirmDelete('มีรายการที่ทำค้างไว้ ลบรายการนั้นไหม')) return;
  if (draft.replaces !== item.id) {
    await resetDraft();
    draft = {
      photos: [...item.photos], audio: item.audio, note: item.note, qty: item.qty, addedAt: item.addedAt, replaces: item.id,
    };
    storeDraft();
  }
  selectTab('photo');
  go('item');
}

async function renderCart() {
  const items = await listItems();
  resetUrls('cart');
  $('cartEmpty').hidden = items.length > 0;
  $('cartCount').textContent = items.length ? `${items.length} รายการ` : '';
  $('sendBar').hidden = !items.length;
  setLabel($('send'), 'send', `ส่งทั้งหมด ${items.length} รายการ`);
  showRows('cart', items.map(cartRow));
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
    $('sentNumbers').replaceChildren(...orderNos.map(orderNumber));
    $('sentDetail').textContent = `ส่งไป ${sent} รายการ ดูได้ที่เมนู "ที่ขอไว้"`;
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
    setLabel(button, 'cross', 'ตะกร้าเต็มแล้ว');
    return;
  }
  const { id, status, addedAt, uploaded, ...copy } = item;
  await saveItem(copy);
  await stopWaiting();
  setLabel(button, 'check', 'ใส่ตะกร้าแล้ว');
  await renderCount();
}

function orderResult(order, separator) {
  const received = order.items.filter((i) => i.status === 'received').length;
  const missing = order.items.filter((i) => i.status === 'not_found').length;
  return `ได้แล้ว ${received} จาก ${order.items.length}` + (missing ? `${separator}หาไม่ได้ ${missing}` : '');
}

function historyRow(order) {
  const row = document.createElement('li');
  const button = makeButton('order', 'next', '', () => {
    openOrder = order.id;
    pagers.order.page = 0;
    go('order');
  });
  const about = document.createElement('span');
  const number = document.createElement('b');
  number.textContent = 'เลขที่ ' + order.orderNo;
  const date = document.createElement('small');
  date.textContent = dateFormat.format(order.sentAt);
  about.append(number, date);
  const result = document.createElement('span');
  result.className = 'result';
  result.textContent = orderResult(order, '\n');
  const bar = document.createElement('progress');
  bar.max = order.items.length;
  bar.value = order.items.filter((i) => i.status === 'received').length;
  // The text beside it already says the same thing.
  bar.setAttribute('aria-hidden', 'true');
  button.replaceChildren(about, result, icon('next'), bar);
  row.append(button);
  return row;
}

async function renderHistory() {
  const orders = await listHistory();
  $('historyEmpty').hidden = orders.length > 0;
  showRows('history', orders.map(historyRow));
  return orders.length;
}

function orderRow(item, index) {
  const row = document.createElement('li');
  const again = makeButton('plain again', 'again', 'ขออีกครั้ง', (button) => askAgain(item, button).catch((err) => {
    console.error(err);
    setLabel(button, 'cross', 'บันทึกไม่ได้ พื้นที่ในเครื่องอาจเต็ม');
  }));
  row.append(itemSummary(item, index, 'order'), again);
  return row;
}

async function renderOrder() {
  const order = (await listHistory()).find((o) => o.id === openOrder);
  if (!order) {
    openOrder = '';
    go('history');
    return;
  }
  $('orderTitle').textContent = 'เลขที่ ' + order.orderNo;
  $('orderInfo').textContent = `${dateFormat.format(order.sentAt)} · ${orderResult(order, ' · ')}`;
  resetUrls('order');
  showRows('order', order.items.map(orderRow));
}

async function showHistory() {
  if (!await renderHistory()) return;
  setStatus('historyStatus', '');
  setLabel($('historyStatus'), 'again', 'กำลังดูสถานะล่าสุด...');
  // Not awaited: saved statuses are shown while the new ones load.
  refreshHistory().then(async () => {
    if (current === 'history') await renderHistory();
    if (current === 'order') await renderOrder();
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
