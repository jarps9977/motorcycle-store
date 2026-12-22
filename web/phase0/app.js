'use strict';

const API_PATTERN = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
const MAX_RECORD_MS = 60000;
const MAX_IMAGE_SIDE = 1280;
// M4A first: Telegram does not accept WebM as a voice message.
const AUDIO_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];

const $ = (id) => document.getElementById(id);
const SEND_TIMEOUT_MS = 90000;
let speechResult = 'ไม่ได้ลอง';
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function setStatus(id, text, isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', isError);
}

async function post(payload) {
  const url = localStorage.getItem('phase0Api') || '';
  if (!API_PATTERN.test(url)) throw new Error('ยังไม่ได้ตั้งค่าลิงก์');
  // text/plain avoids a CORS preflight, which Apps Script cannot answer.
  let data;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    data = await res.json();
  } catch (err) {
    throw new Error('เน็ตมีปัญหา กดส่งอีกครั้ง');
  }
  if (!data.ok) throw new Error(data.error || 'ส่งไม่สำเร็จ');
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

$('api').value = localStorage.getItem('phase0Api') || '';
$('setup').open = !$('api').value;

$('saveApi').addEventListener('click', () => {
  const url = $('api').value.trim();
  if (!API_PATTERN.test(url)) {
    setStatus('apiStatus', 'ลิงก์ไม่ถูกต้อง ต้องลงท้ายด้วย /exec', true);
    return;
  }
  localStorage.setItem('phase0Api', url);
  setStatus('apiStatus', 'บันทึกแล้ว ✅');
});

// --- Microphone permission ---
const IN_APP_BROWSER = /\bLine\/|FBAN|FBAV|Instagram|; wv\)/i.test(navigator.userAgent) || 'TelegramWebviewProxy' in window;

function micHelp(errorName) {
  $('micSteps').hidden = errorName !== 'NotAllowedError' || IN_APP_BROWSER;
  if (errorName === 'NotFoundError') return 'ไม่พบไมค์ในเครื่องนี้';
  if (errorName === 'NotReadableError') return 'แอปอื่นใช้ไมค์อยู่ ปิดแอปนั้นแล้วลองใหม่';
  if (IN_APP_BROWSER) return 'หน้านี้เปิดอยู่ในแอปอื่น ให้กดเมนูแล้วเลือกเปิดใน Chrome หรือ Safari';
  return 'ไมค์ถูกปิดไว้ กดปุ่ม "พูดผ่านคีย์บอร์ด" แทนได้';
}

// Speech recognition alone does not always show the permission prompt.
let micReady = false;

async function askForMic() {
  // iOS needs recognition.start() right after the tap, so skip async checks once granted.
  if (micReady || !navigator.mediaDevices) return;
  try {
    const status = await navigator.permissions.query({ name: 'microphone' });
    if (status.state === 'granted') return;
  } catch (err) {
    // Browser cannot report the state; ask directly.
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((t) => t.stop());
  micReady = true;
}

// --- Keyboard dictation ---
// Uses the keyboard's own microphone, so the page needs no permission.
$('keyboard').addEventListener('click', () => {
  // iOS opens the keyboard only when focus happens inside the tap handler.
  $('note').focus();
  $('note').setSelectionRange($('note').value.length, $('note').value.length);
  setStatus('speechStatus', 'กดรูปไมค์บนคีย์บอร์ด แล้วพูดได้เลย');
});

// --- Speech to text ---
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;

if (!Recognition) {
  speechResult = 'ไม่รองรับ';
  $('speech').hidden = true;
}

$('speech').addEventListener('click', async () => {
  if (recognition) {
    recognition.stop();
    return;
  }
  $('speech').disabled = true;
  $('record').disabled = true;
  setStatus('speechStatus', 'ถ้าเครื่องถาม ให้กด "อนุญาต"');
  try {
    await askForMic();
  } catch (err) {
    speechResult = 'ผิดพลาด: ' + err.name;
    setStatus('speechStatus', micHelp(err.name), true);
    $('record').disabled = !canRecord;
    if (err.name === 'NotAllowedError') $('speech').hidden = true;
    return;
  } finally {
    $('speech').disabled = false;
  }
  let failed = false;
  const current = new Recognition();
  recognition = current;
  const before = $('note').value.trim();
  let heard = '';
  recognition.lang = 'th-TH';
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    heard = Array.from(event.results, (r) => r[0].transcript).join('').trim();
    $('note').value = [before, heard].filter(Boolean).join(' ').slice(0, 300);
  };
  recognition.onerror = (event) => {
    failed = true;
    speechResult = 'ผิดพลาด: ' + event.error;
    setStatus('speechStatus', event.error === 'not-allowed' || event.error === 'service-not-allowed'
      ? 'พูดแล้วพิมพ์ยังใช้ไม่ได้ ลองกดอีกครั้ง หรือกด "พูดผ่านคีย์บอร์ด"'
      : speechResult, true);
    // iOS does not always fire onend after an error.
    current.onend();
  };
  recognition.onend = () => {
    if (recognition !== current) return;
    recognition = null;
    $('speech').textContent = '🗣️ เริ่มพูด';
    $('speech').classList.remove('active');
    $('record').disabled = !canRecord;
    $('send').disabled = false;
    if (failed) return;
    speechResult = heard ? 'ใช้ได้' : 'ไม่ได้ข้อความ';
    setStatus('speechStatus', heard ? '' : 'ไม่ได้ยินเสียง ลองอีกครั้ง', !heard);
  };
  $('speech').textContent = '⏹ หยุดพูด';
  $('speech').classList.add('active');
  $('send').disabled = true;
  $('record').disabled = true;
  setStatus('speechStatus', 'กำลังฟัง...');
  try {
    recognition.start();
  } catch (err) {
    current.onerror({ error: err.name });
  }
});

// --- Voice recording ---
const canRecord = Boolean(window.MediaRecorder && navigator.mediaDevices);
const audioType = canRecord ? AUDIO_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '' : '';
let recorder = null;
let audioBlob = null;
let audioUrl = '';

if (!canRecord) {
  $('record').disabled = true;
  setStatus('audioStatus', 'เครื่องนี้อัดเสียงไม่ได้', true);
}

$('record').addEventListener('click', async () => {
  if (recorder) {
    if (recorder.state !== 'inactive') recorder.stop();
    return;
  }
  $('record').disabled = true;
  setStatus('audioStatus', 'ถ้าเครื่องถาม ให้กด "อนุญาต"');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream, audioType ? { mimeType: audioType } : undefined);
  } catch (err) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    $('record').disabled = false;
    setStatus('audioStatus', micHelp(err.name), true);
    return;
  }

  const chunks = [];
  const startedAt = Date.now();
  const showTime = () => setStatus('audioStatus', 'กำลังอัด ' + Math.floor((Date.now() - startedAt) / 1000) + ' วินาที');
  const timer = setInterval(() => {
    showTime();
    if (Date.now() - startedAt >= MAX_RECORD_MS && recorder.state !== 'inactive') recorder.stop();
  }, 250);

  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  recorder.onstop = () => {
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    audioBlob = new Blob(chunks, { type: recorder.mimeType || audioType });
    recorder = null;
    URL.revokeObjectURL(audioUrl);
    audioUrl = URL.createObjectURL(audioBlob);
    $('player').src = audioUrl;
    $('player').hidden = false;
    $('record').textContent = '🎤 อัดใหม่';
    $('record').classList.remove('active');
    $('speech').disabled = !Recognition;
    $('send').disabled = false;
    if (!audioBlob.size) {
      clearAudio();
      setStatus('audioStatus', 'ไม่ได้เสียง ลองอัดใหม่', true);
      return;
    }
    $('removeAudio').hidden = false;
    setStatus('audioStatus', 'กดฟังได้');
  };

  recorder.start();
  showTime();
  $('speech').disabled = true;
  $('send').disabled = true;
  $('removeAudio').hidden = true;
  $('record').disabled = false;
  $('record').textContent = '⏹ หยุดอัด';
  $('record').classList.add('active');
});

function clearAudio() {
  audioBlob = null;
  URL.revokeObjectURL(audioUrl);
  $('player').removeAttribute('src');
  $('player').hidden = true;
  $('removeAudio').hidden = true;
  $('record').textContent = '🎤 เริ่มอัด';
  setStatus('audioStatus', '');
}

$('removeAudio').addEventListener('click', clearAudio);

// --- Photo ---
let photoBlob = null;
let photoUrl = '';

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('เปิดรูปนี้ไม่ได้'));
    img.src = url;
  });
}

// Re-encoding through canvas also drops EXIF, including GPS.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!blob) throw new Error('ย่อรูปไม่ได้');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function clearPhoto() {
  photoBlob = null;
  URL.revokeObjectURL(photoUrl);
  $('preview').removeAttribute('src');
  $('preview').hidden = true;
  $('removePhoto').hidden = true;
  $('photoLabel').textContent = '📷 ถ่ายรูป';
  setStatus('photoStatus', '');
}

$('removePhoto').addEventListener('click', clearPhoto);

$('photo').addEventListener('change', async () => {
  const file = $('photo').files[0];
  if (!file) return;
  $('send').disabled = true;
  try {
    const blob = await shrink(file);
    clearPhoto();
    photoBlob = blob;
    photoUrl = URL.createObjectURL(blob);
    $('preview').src = photoUrl;
    $('preview').hidden = false;
    $('removePhoto').hidden = false;
    $('photoLabel').textContent = '📷 ถ่ายใหม่';
  } catch (err) {
    setStatus('photoStatus', err.message, true);
  } finally {
    $('photo').value = '';
    $('send').disabled = false;
  }
});

// --- Quantity ---
let qty = 1;

function setQty(value) {
  qty = Math.min(99, Math.max(1, value));
  $('qty').textContent = qty;
  $('minus').disabled = qty === 1;
  $('plus').disabled = qty === 99;
}

$('minus').addEventListener('click', () => setQty(qty - 1));
$('plus').addEventListener('click', () => setQty(qty + 1));
setQty(1);

// --- Send the whole item ---
// A retry of the same content keeps its ID so the server can skip what it already delivered.
let itemId = '';
let lastContent = '';
const controls = document.querySelectorAll('main button, main input, main textarea');

async function toFile(blob) {
  return blob && { mime: blob.type.split(';')[0], data: await toBase64(blob) };
}

$('send').addEventListener('click', async () => {
  const note = $('note').value.trim();
  if (!photoBlob && !audioBlob && !note) {
    setStatus('sendStatus', 'ใส่รูป ข้อความ หรือเสียง อย่างน้อย 1 อย่าง', true);
    return;
  }
  const content = JSON.stringify([note, qty, photoBlob && photoUrl, audioBlob && audioUrl]);
  if (content !== lastContent) {
    itemId = crypto.randomUUID();
    lastContent = content;
  }
  const enabled = Array.from(controls).filter((el) => !el.disabled);
  enabled.forEach((el) => { el.disabled = true; });
  setStatus('sendStatus', 'กำลังส่ง...');
  try {
    await post({
      kind: 'item',
      id: itemId,
      qty,
      note,
      photo: await toFile(photoBlob),
      audio: await toFile(audioBlob),
      info: [
        standalone ? 'หน้าจอโฮม' : 'browser',
        'เริ่มพูด: ' + speechResult,
        'เสียง: ' + (audioBlob ? audioBlob.type : '-'),
        navigator.userAgent,
      ].join('\n').slice(0, 500),
    });
    enabled.forEach((el) => { el.disabled = false; });
    clearPhoto();
    clearAudio();
    $('note').value = '';
    setStatus('speechStatus', '');
    setQty(1);
    lastContent = '';
    setStatus('sendStatus', 'ส่งแล้ว ✅');
  } catch (err) {
    enabled.forEach((el) => { el.disabled = false; });
    setStatus('sendStatus', 'ส่งไม่สำเร็จ: ' + err.message, true);
  }
});
