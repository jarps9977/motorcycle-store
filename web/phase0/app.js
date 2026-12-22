'use strict';

const API_PATTERN = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
const MAX_RECORD_MS = 60000;
const MAX_IMAGE_SIDE = 1280;
// M4A first: Telegram does not accept WebM as a voice message.
const AUDIO_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];

const $ = (id) => document.getElementById(id);
const results = { speech: 'ยังไม่ทดสอบ', audio: 'ยังไม่ทดสอบ', photo: 'ยังไม่ทดสอบ' };
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function setStatus(id, text, isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', isError);
}

async function post(payload) {
  const url = localStorage.getItem('phase0Api') || '';
  if (!API_PATTERN.test(url)) throw new Error('ยังไม่ได้บันทึกลิงก์ Apps Script');
  // text/plain avoids a CORS preflight, which Apps Script cannot answer.
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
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

async function send(button, statusId, buildPayload, onDone) {
  button.disabled = true;
  setStatus(statusId, 'กำลังส่ง...');
  try {
    const data = await post(await buildPayload());
    setStatus(statusId, 'ส่งแล้ว ✅ ' + (data.detail || ''));
    if (onDone) onDone(data);
  } catch (err) {
    setStatus(statusId, 'ส่งไม่สำเร็จ: ' + err.message, true);
  } finally {
    button.disabled = false;
  }
}

$('mode').textContent = standalone ? 'เปิดจากหน้าจอโฮม' : 'เปิดใน browser';
$('api').value = localStorage.getItem('phase0Api') || '';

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
  if (errorName === 'NotFoundError') return 'ไม่พบไมค์ในเครื่องนี้';
  if (errorName === 'NotReadableError') return 'แอปอื่นใช้ไมค์อยู่ ปิดแอปนั้นแล้วลองใหม่';
  if (IN_APP_BROWSER) return 'หน้านี้เปิดอยู่ในแอปอื่น ให้กดเมนูแล้วเลือกเปิดใน Chrome หรือ Safari';
  return 'ไมค์ถูกปิดไว้ ให้คนในบ้านช่วยเปิดไมค์ให้เว็บนี้';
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

// --- Speech to text ---
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;

if (!Recognition) {
  results.speech = 'ไม่รองรับ';
  $('speech').disabled = true;
  setStatus('speechStatus', 'เครื่องนี้ไม่รองรับ ให้กดไมค์บนคีย์บอร์ดแทน', true);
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
    results.speech = 'ผิดพลาด: ' + err.name;
    setStatus('speechStatus', micHelp(err.name), true);
    $('record').disabled = !canRecord;
    return;
  } finally {
    $('speech').disabled = false;
  }
  let failed = false;
  const current = new Recognition();
  recognition = current;
  recognition.lang = 'th-TH';
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    $('speechText').value = Array.from(event.results, (r) => r[0].transcript).join('');
  };
  recognition.onerror = (event) => {
    failed = true;
    results.speech = 'ผิดพลาด: ' + event.error;
    setStatus('speechStatus', event.error === 'not-allowed' || event.error === 'service-not-allowed'
      ? 'พูดแล้วพิมพ์ยังใช้ไม่ได้ ลองกดอีกครั้ง หรือกดไมค์บนคีย์บอร์ดแทน'
      : results.speech, true);
    // iOS does not always fire onend after an error.
    current.onend();
  };
  recognition.onend = () => {
    if (recognition !== current) return;
    recognition = null;
    $('speech').textContent = '🗣️ เริ่มพูด';
    $('speech').classList.remove('active');
    $('record').disabled = !canRecord;
    if (failed) return;
    const text = $('speechText').value.trim();
    results.speech = text ? 'ได้ข้อความ: ' + text.slice(0, 200) : 'ไม่ได้ข้อความ';
    setStatus('speechStatus', text ? 'ตรวจว่าข้อความตรงกับที่พูดไหม' : 'ไม่ได้ยินเสียง ลองอีกครั้ง', !text);
  };
  $('speechText').value = '';
  $('speech').textContent = '⏹ หยุดพูด';
  $('speech').classList.add('active');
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
  results.audio = 'ไม่รองรับ';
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
    results.audio = 'ผิดพลาด: ' + err.name;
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
    $('sendAudio').disabled = !audioBlob.size;
    results.audio = `อัดได้ ${audioBlob.type} ${Math.round(audioBlob.size / 1024)}KB ยังไม่ได้ส่ง`;
    setStatus('audioStatus', 'กดฟัง แล้วกดส่งเสียง');
  };

  recorder.start();
  showTime();
  $('speech').disabled = true;
  $('sendAudio').disabled = true;
  $('record').disabled = false;
  $('record').textContent = '⏹ หยุดอัด';
  $('record').classList.add('active');
});

$('sendAudio').addEventListener('click', () => {
  const blob = audioBlob;
  send($('sendAudio'), 'audioStatus', async () => ({
    kind: 'audio',
    mime: blob.type.split(';')[0],
    data: await toBase64(blob),
  }), (data) => {
    results.audio = `ส่งแล้ว ${blob.type} ${Math.round(blob.size / 1024)}KB ผ่าน ${data.detail}`;
  });
});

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

$('photo').addEventListener('change', async () => {
  const file = $('photo').files[0];
  $('photo').value = '';
  if (!file) return;
  $('sendPhoto').disabled = true;
  try {
    photoBlob = await shrink(file);
    URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(photoBlob);
    $('preview').src = photoUrl;
    $('preview').hidden = false;
    $('sendPhoto').disabled = false;
    results.photo = `ถ่ายได้ ${file.type || 'ไม่ทราบชนิด'} ย่อเหลือ ${Math.round(photoBlob.size / 1024)}KB ยังไม่ได้ส่ง`;
    setStatus('photoStatus', 'กดส่งรูป');
  } catch (err) {
    results.photo = 'ผิดพลาด: ' + err.message;
    setStatus('photoStatus', results.photo, true);
  }
});

$('sendPhoto').addEventListener('click', () => {
  const blob = photoBlob;
  send($('sendPhoto'), 'photoStatus', async () => ({
    kind: 'photo',
    mime: 'image/jpeg',
    data: await toBase64(blob),
  }), () => {
    results.photo = `ส่งแล้ว ${Math.round(blob.size / 1024)}KB`;
  });
});

// --- Report ---
$('sendReport').addEventListener('click', () => {
  send($('sendReport'), 'reportStatus', async () => ({
    kind: 'report',
    text: [
      'โหมด: ' + (standalone ? 'หน้าจอโฮม' : 'browser'),
      'พูดแล้วพิมพ์: ' + results.speech,
      'เสียง: ' + results.audio,
      'รูป: ' + results.photo,
      'เครื่อง: ' + navigator.userAgent,
    ].join('\n').slice(0, 1500),
  }));
});
