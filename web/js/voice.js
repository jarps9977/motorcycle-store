const MAX_RECORD_MS = 60000;
// M4A first: Telegram does not accept WebM as a voice message.
const AUDIO_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
const IN_APP_BROWSER = /\bLine\/|FBAN|FBAV|Instagram|; wv\)/i.test(navigator.userAgent) || 'TelegramWebviewProxy' in window;

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canRecord = Boolean(window.MediaRecorder && navigator.mediaDevices);
export const canRecognize = Boolean(Recognition);

export function micHelp(errorName) {
  if (errorName === 'NotFoundError') return 'ไม่พบไมค์ในเครื่องนี้';
  if (errorName === 'NotReadableError') return 'แอปอื่นใช้ไมค์อยู่ ปิดแอปนั้นแล้วลองใหม่';
  if (IN_APP_BROWSER) return 'หน้านี้เปิดอยู่ในแอปอื่น ให้กดเมนูแล้วเลือกเปิดใน Chrome หรือ Safari';
  return 'ไมค์ถูกปิดไว้ กดปุ่ม "พูดผ่านคีย์บอร์ด" แทนได้';
}

let micReady = false;

// Speech recognition alone does not always show the permission prompt.
export async function askForMic() {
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

// Returns a function that stops listening. onEnd runs exactly once.
export function recognize({ onText, onEnd }) {
  const recognition = new Recognition();
  let ended = false;
  let heard = '';
  const end = (error) => {
    if (ended) return;
    ended = true;
    onEnd({ heard, error });
  };
  recognition.lang = 'th-TH';
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    if (ended) return;
    heard = Array.from(event.results, (r) => r[0].transcript).join('').trim();
    onText(heard);
  };
  // iOS does not always fire onend after an error.
  recognition.onerror = (event) => end(event.error);
  recognition.onend = () => end('');
  try {
    recognition.start();
  } catch (err) {
    end(err.name);
  }
  return () => recognition.stop();
}

// Resolves once recording starts, with a function that stops it.
export async function record({ onTick, onStop }) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  const type = AUDIO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  let recorder;
  try {
    recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  } catch (err) {
    release();
    throw err;
  }
  const chunks = [];
  const startedAt = Date.now();
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  const timer = setInterval(() => {
    const elapsed = Date.now() - startedAt;
    onTick(Math.floor(elapsed / 1000));
    if (elapsed >= MAX_RECORD_MS) stop();
  }, 250);
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  recorder.onstop = () => {
    clearInterval(timer);
    release();
    onStop(new Blob(chunks, { type: recorder.mimeType || type }));
  };
  recorder.start();
  onTick(0);
  return stop;
}
