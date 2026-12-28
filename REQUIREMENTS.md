# Motorcycle Store — Parts Request App (Requirement)

> เว็บแอป (mobile-first PWA) สำหรับร้านซ่อมมอเตอร์ไซค์ในครอบครัว
> ร้านถ่ายรูป / พูด อะไหล่ที่ต้องการเติม → แจ้งเตือนผ่าน Telegram → ผู้ดูแลสั่งซื้อจาก Shopee ส่งที่บ้าน

---

## 1. Scope

| หัวข้อ | รายละเอียด |
|---|---|
| ผู้ใช้หลัก | ผู้สูงอายุในครอบครัว (หน้าร้าน) |
| ผู้ดูแล (Admin) | เจ้าของ project — รับแจ้งเตือน, สั่งของ, อัปเดตสถานะ |
| อุปกรณ์ | มือถือเป็นหลัก (Android / iOS), ใช้บน tablet/desktop ได้ |
| Hosting | GitHub Pages (public repo) deploy ด้วย GitHub Actions |
| Backend | Google Apps Script (Web App) + Google Drive + Google Sheet |
| แจ้งเตือน | Telegram Bot |
| ค้นหาสินค้า | Google Lens link + Google Cloud Vision API (Web Detection) |
| Authentication | ไม่มี PIN / login (ดูมาตรการชดเชยใน Section 8) |
| ค่าใช้จ่าย | เป้าหมาย 0 บาท (free tier) |

**Out of scope:** สั่งซื้อ Shopee อัตโนมัติ, ชำระเงิน, scrape Shopee, ระบบสต็อก

---

## 2. User Flow

```
[ร้าน]
  หน้าแรก → ➕ เพิ่มอะไหล่
          → 📷 ถ่ายรูป (0-3 รูป) / 🎤 บันทึกเสียง / 🗣️ พูดแล้วพิมพ์
          → ➖ ➕ จำนวน
          → ✔ ใส่ตะกร้า
          → (ทำซ้ำได้หลายรายการ)
          → 🧺 ตะกร้า → 📤 ส่งทั้งหมด → "ส่งแล้ว ✅"

[ระบบ]
  Apps Script → เก็บไฟล์ Drive → บันทึก Sheet → Vision API ค้นหา
              → Telegram: สรุป order + รูป + เสียง + ลิงก์ Shopee + ปุ่ม Lens

[Admin]
  Telegram → กดลิงก์ Shopee / Lens → สั่งซื้อ
           → กดปุ่มสถานะรายชิ้น (สั่งแล้ว / ได้ของแล้ว / หาไม่ได้) → สถานะในเว็บอัปเดต
```

---

## 3. Functional Requirements

### 3.1 รายการอะไหล่ (Item)

| ID | Requirement | Phase |
|---|---|---|
| FR-01 | หน้าแรกมีปุ่ม "ถ่ายรูปอะไหล่" ขนาดใหญ่ กดแล้วเปิดกล้องทันที และปุ่มรองสำหรับรายการที่ไม่มีรูป | 1 |
| FR-02 | ถ่ายรูปด้วยกล้องหลัง (`<input type="file" accept="image/*" capture="environment">`) สูงสุด 3 รูป/รายการ, ลบรูปได้ | 1 |
| FR-03 | จำนวนปรับด้วยปุ่ม ➖ ➕ ขนาดใหญ่, ค่าเริ่มต้น 1, ช่วง 1–99 | 1 |
| FR-04 | 🎤 บันทึกเสียง (`MediaRecorder`) สูงสุด 60 วินาที/รายการ, ฟังซ้ำ / ลบ / อัดใหม่ได้ | 1 |
| FR-05 | ⌨️ พูดผ่านคีย์บอร์ด (วิธีหลัก): ปุ่มเปิดคีย์บอร์ดที่ช่องข้อความ แล้วใช้ไมค์ของคีย์บอร์ด ไม่ต้องใช้สิทธิ์ไมค์ของเว็บ | 1 |
| FR-06 | 🗣️ เริ่มพูด (Web Speech API, `lang = th-TH`) เป็นทางเสริม ซ่อนเมื่อ browser ไม่รองรับหรือไมค์ถูกบล็อก; จะเก็บไว้หรือตัดออก ตัดสินจากผล Phase 0 | 1 |
| FR-07 | ช่องหมายเหตุ (ไม่บังคับ) สูงสุด 300 ตัวอักษร | 1 |
| FR-08 | รายการต้องมีอย่างน้อย 1 อย่าง: รูป หรือ เสียง หรือ ข้อความ; แยก 2 tab ("รูป + จำนวน" และ "บอกเพิ่ม / เสียง") ในรายการเดียวกัน บันทึกด้วยปุ่มเดียวที่เห็นตลอด | 1 |
| FR-09 | บันทึกเสียงและพูดแล้วพิมพ์เป็นคนละปุ่ม ใช้พร้อมกันไม่ได้ (แย่งไมค์กันในมือถือบางรุ่น) | 1 |

### 3.2 ตะกร้า / Order

| ID | Requirement | Phase |
|---|---|---|
| FR-10 | 1 order มีได้หลายรายการ (สูงสุด 30) แต่ละรายการมีจำนวนของตัวเอง | 1 |
| FR-11 | หน้าตะกร้าแสดง: รูปย่อ, จำนวน, หมายเหตุ, ไอคอน 🔊 ถ้ามีเสียง | 1 |
| FR-12 | แก้ไข / ลบรายการในตะกร้าได้ (ลบต้องยืนยัน) | 1 |
| FR-13 | ตะกร้าเก็บใน IndexedDB — ปิดแอปแล้วเปิดใหม่ข้อมูลยังอยู่ | 1 |
| FR-14 | ปุ่ม "📤 ส่งทั้งหมด" → แสดง progress → "ส่งแล้ว ✅" ตัวใหญ่ → ล้างตะกร้า | 1 |
| FR-15 | ส่งไม่สำเร็จ / ออฟไลน์ → เก็บเข้า outbox queue และส่งซ้ำเมื่อเปิดแอปอยู่และออนไลน์ (iOS ส่งเบื้องหลังตอนปิดแอปไม่ได้) | 2 |
| FR-16 | ป้องกันส่งซ้ำ: client สร้าง `clientOrderId` (UUID) และ server ตรวจ idempotency ทั้งระดับ order และ item | 1 |
| FR-17 | อัปโหลดทีละรายการ แล้วส่งคำสั่งปิด order ตอนครบ; ถ้าหลุดกลางทาง ส่งต่อเฉพาะรายการที่เหลือ และตะกร้าต้องไม่หาย | 1 |

### 3.3 สถานะ Order

| ID | Requirement | Phase |
|---|---|---|
| FR-20 | หน้า "📋 ที่ขอไว้" แสดง 30 order ล่าสุด **ที่ส่งจากเครื่องนี้** (ค้นด้วย `clientOrderId` ที่เก็บในเครื่อง) | 2 |
| FR-21 | สถานะเป็น **รายชิ้น**: 🟡 รอสั่ง (`pending`) / 🔵 สั่งแล้ว (`ordered`) / 🟢 ได้ของแล้ว (`received`) / 🔴 หาไม่ได้ (`not_found`) | 2 |
| FR-22 | แตะ order เพื่อเปิดหน้ารายการย่อย (รูปย่อ + จำนวน + สถานะ); หน้ารวมสรุปเป็น "ได้แล้ว 7 จาก 10" | 2 |
| FR-23 | ปุ่ม "🔁 ขออีกครั้ง" คัดลอกรายการเก่าใส่ตะกร้า ไม่ต้องถ่ายใหม่ | 2 |

### 3.4 Telegram Notification

| ID | Requirement | Phase |
|---|---|---|
| FR-30 | ส่งข้อความสรุป order: เลข order, เวลา, จำนวนรายการ, list รายการ + จำนวน + หมายเหตุ | 1 |
| FR-31 | ส่ง 1 ข้อความต่อ 1 รายการ: รูปแรก + caption `#<ลำดับ> x<จำนวน> <หมายเหตุ>`; รูปที่ 2-3 ส่งเป็น reply (ไม่ใช้ `sendMediaGroup` กับรูปหลัก เพราะแนบปุ่มไม่ได้) | 1 |
| FR-32 | ส่งเสียงเป็น reply ของรายการนั้น: M4A ใช้ `sendVoice`, WebM ใช้ `sendDocument` (Telegram ไม่รับ WebM เป็น voice) | 1 |
| FR-33 | ส่งเฉพาะ `ADMIN_CHAT_ID` ที่ตั้งไว้ใน Script Properties | 1 |
| FR-34 | Inline button ใต้แต่ละรายการ: "🔵 สั่งแล้ว" / "🟢 ได้ของแล้ว" / "🔴 หาไม่ได้" และปุ่ม "สั่งแล้วทั้งหมด" ใต้ข้อความสรุป → อัปเดต Sheet + แก้ข้อความใน Telegram | 2 |
| FR-35 | Webhook รับ callback เฉพาะเมื่อ `from.id == ADMIN_CHAT_ID` และ query `key == TG_WEBHOOK_KEY`; ข้าม `update_id` ที่เคยทำแล้ว | 2 |
| FR-36 | มีเสียงเตือนเฉพาะข้อความสรุป ข้อความรายการส่งแบบเงียบ (`disable_notification`) | 1 |
| FR-37 | ส่งสรุปทันที แล้วทยอยส่งรายการผ่าน trigger; บันทึกว่ารายการใดส่งแล้ว เพื่อส่งต่อได้เมื่อล้มเหลว | 1 |

### 3.5 ค้นหาสินค้า (Google Lens / Vision API)

| ID | Requirement | Phase |
|---|---|---|
| FR-40 | ปุ่ม URL "🔍 Google Lens" ต่อรายการที่มีรูป → `https://lens.google.com/uploadbyurl?url=<public image url>` | 2 |
| FR-41 | Apps Script ส่งรูปแรกของแต่ละรายการ (base64) ไป Cloud Vision API `WEB_DETECTION` | 3 |
| FR-42 | กรอง `pagesWithMatchingImages` ที่ hostname เป็น `shopee.co.th` → ส่งลิงก์ไม่เกิน 3 ลิงก์/รายการ | 3 |
| FR-43 | ไม่พบลิงก์ Shopee → ใช้ `bestGuessLabels` / `webEntities` (+ หมายเหตุ / ข้อความจากเสียง) สร้างลิงก์ `https://shopee.co.th/search?keyword=<encoded>` | 3 |
| FR-44 | ทำ Vision แบบ async หลังแจ้งเตือนหลักแล้ว (ส่งเป็นข้อความตามมา) — ไม่ให้แจ้งเตือนช้า | 3 |
| FR-45 | Vision ล้มเหลว / เกินโควต้า → ข้ามไป แสดงแค่ปุ่ม Lens, ไม่ทำให้ order fail | 3 |
| FR-46 | นับจำนวนเรียก Vision ต่อเดือนใน Script Properties, หยุดเรียกเมื่อถึง `VISION_MONTHLY_LIMIT` (default 900) | 3 |

---

## 4. UI / UX (สำหรับผู้สูงอายุ)

| หัวข้อ | กำหนด |
|---|---|
| ภาษา | ไทยทั้งหมด, คำสั้น ตรง เช่น "ถ่ายรูป", "ส่ง", "ลบ" |
| ขนาดจอ | แต่ละงานอยู่ในหน้าเดียวบนจอกว้าง 320px (OPPO A53 ที่ตั้งขนาดหน้าจอใหญ่) โดยไม่ต้องเลื่อนในแนวตั้ง; รายการยาวแบ่งเป็นหน้า กด "ก่อนหน้า / ถัดไป" |
| ตัวอักษร | body 18px, ข้อความรอง ≥ 16px, หัวข้อหลัก ≥ 22px, font ไทยแบบมีหัวจากในเครื่อง (Thonburi / Noto Sans Thai Looped / Sarabun) |
| ปุ่ม | ปุ่มหลักสูง ≥ 52px กว้างเต็มจอ, ปุ่มรองสูง ≥ 44px, มีไอคอน + ข้อความเสมอ, ระยะห่าง ≥ 8px |
| สี | พื้นฟ้าอ่อนมาก การ์ดสีขาว ตัวอักษรเข้ม, เหลืองใช้กับปุ่มกล้องและสถานะรอสั่ง, น้ำเงินคือปุ่มกด, contrast ≥ WCAG AA (4.5:1), ไม่ใช้สีอย่างเดียวสื่อความหมาย |
| โครงหน้า | 1 หน้า = 1 งาน, ไม่มี hamburger menu, bottom bar 3 ปุ่ม: 🏠 หน้าแรก / 🧺 ตะกร้า (badge จำนวน) / 📋 ที่ขอไว้ |
| อัดเสียง | ปุ่มเปลี่ยนเป็นสีแดง + ตัวนับเวลา + สั่นเบา ๆ (ถ้ารองรับ) |
| Feedback | ทุกการกดมีผลตอบสนองทันที, ข้อความ error เป็นภาษาคนทั่วไป ไม่แสดงรายละเอียดเทคนิค |
| ยืนยัน | ถามยืนยันเฉพาะการลบเท่านั้น |
| PWA | ติดตั้งลงหน้าจอโฮม, มี icon + splash, เปิดแบบ standalone |
| Orientation | รองรับแนวตั้ง (หลัก) และแนวนอน |

---

## 5. Non-Functional Requirements

| ID | Requirement |
|---|---|
| NFR-01 | ย่อรูปฝั่ง client: ด้านยาว ≤ 1280px, JPEG quality ~0.8 (≈ 150–300KB/รูป) |
| NFR-02 | เสียง: เลือก `audio/mp4` ก่อนถ้า `MediaRecorder.isTypeSupported()` รองรับ, ไม่รองรับใช้ `audio/webm;codecs=opus` |
| NFR-03 | ขนาดไฟล์สูงสุด 5MB/ไฟล์, request ละ 1 รายการ ≤ 20MB ก่อนเข้ารหัส base64 |
| NFR-04 | หน้าแรกโหลด < 2 วินาทีบน 4G, Service Worker cache static assets |
| NFR-05 | HTTPS เท่านั้น (จำเป็นสำหรับกล้อง / ไมค์ / Service Worker) |
| NFR-06 | ขอ permission กล้อง / ไมค์ ตอนกดใช้งานครั้งแรกเท่านั้น; ถ้าถูกบล็อก แสดงวิธีแก้เป็นภาษาคนทั่วไป (เว็บเรียกหน้าต่างขออนุญาตซ้ำเองไม่ได้) |
| NFR-11 | Admin ตั้งเครื่องให้ร้านครั้งแรก: เปิดใน Chrome / Safari, เพิ่มลงหน้าจอโฮม, กดอนุญาตไมค์จากไอคอนนั้น |
| NFR-07 | ไม่มี framework หนัก — Vanilla JS หรือ lightweight (เช่น Preact / Vite) |
| NFR-08 | รองรับ Chrome Android และ Safari iOS เวอร์ชันล่าสุด 2 เวอร์ชัน |
| NFR-09 | เข้ารหัสรูปใหม่เป็น JPEG ก่อนส่งเสมอ (รองรับ HEIC และตัดพิกัด GPS ใน EXIF ออก) |
| NFR-10 | ลบรูป / เสียงอัตโนมัติหลัง 180 วัน และลบ order ที่อัปโหลดไม่ครบหลัง 24 ชั่วโมง |

---

## 6. Architecture

```
┌──────────────────────────────┐
│ PWA (GitHub Pages)           │  public repo, ไม่มี secret
│ HTML/CSS/JS + Service Worker │
│ IndexedDB (ตะกร้า, outbox)   │
└──────────────┬───────────────┘
               │ POST (Content-Type: text/plain, JSON body, base64 files)
               ▼
┌──────────────────────────────┐
│ Google Apps Script Web App   │  secret ใน Script Properties
│  doPost  : order / สถานะ /    │
│            webhook           │
├──────────────────────────────┤
│ → Google Drive  (รูป, เสียง)  │
│ → Google Sheet  (DB)          │
│ → Telegram Bot API            │
│ → Cloud Vision API            │
└──────────────────────────────┘
               ▲
               │ webhook (callback_query)
         Telegram (Admin)
```

**หมายเหตุเทคนิค**
- ใช้ `Content-Type: text/plain` เพื่อเลี่ยง CORS preflight กับ Apps Script
- Apps Script อ่าน HTTP header ไม่ได้ → แยก webhook ด้วย query parameter `?key=<TG_WEBHOOK_KEY>`
- ใช้ `LockService` ตอนสร้างเลข order (กัน race condition)
- ใช้ trigger แบบ time-based / `ScriptApp.newTrigger` สำหรับส่งรายการเข้า Telegram และงาน Vision (อาจเริ่มช้าราว 1 นาที)
- Apps Script อาจตอบ webhook ด้วย 302 ทำให้ Telegram ส่งซ้ำ → ทดสอบใน Phase 0; ถ้าแก้ไม่ได้ ใช้ `getUpdates` ผ่าน trigger ทุก 1 นาทีแทน

---

## 7. Data Model (Google Sheet)

**Sheet `orders`**

| Column | Type | หมายเหตุ |
|---|---|---|
| order_no | number | running number |
| client_order_id | string (UUID) | idempotency |
| created_at | datetime | |
| item_count | number | |
| tg_message_id | number | ข้อความสรุป |

สถานะ order คำนวณจากสถานะของ item ไม่เก็บซ้ำ

**Sheet `items`**

| Column | Type | หมายเหตุ |
|---|---|---|
| order_no | number | FK |
| seq | number | ลำดับในตะกร้า |
| qty | number | 1–99 |
| note | string | ≤ 300 ตัวอักษร |
| image_file_ids | string | Drive file ID คั่นด้วย `,` |
| audio_file_id | string | Drive file ID |
| client_item_id | string (UUID) | idempotency; แก้รายการแล้วได้ ID ใหม่ |
| tg_status | enum | สถานะที่ปุ่มใน Telegram แสดงอยู่ |
| sent_attachments | number | จำนวนรูปที่ 2-3 และเสียงที่ส่งเข้า Telegram แล้ว |
| attempts | number | จำนวนครั้งที่ส่งเข้า Telegram ไม่สำเร็จ (สูงสุด 5) |
| status | enum | `pending` / `ordered` / `received` / `not_found` |
| status_updated_at | datetime | |
| tg_message_id | number | ว่าง = ยังไม่ได้ส่งเข้า Telegram |
| vision_label | string | best guess จาก Vision |
| shopee_links | string | ลิงก์คั่นด้วย `\n` |

`order_no` ว่าง = อัปโหลดแล้วแต่ยังไม่ได้ปิด order

**Drive folder:** `<DRIVE_FOLDER_ID>/<yyyy-mm>/` (ยังไม่รู้เลข order ตอนอัปโหลด)

---

## 8. Security (ไม่มี PIN — มาตรการชดเชย)

| ความเสี่ยง | CWE | มาตรการ |
|---|---|---|
| ใครรู้ URL ก็ส่ง order ได้ | CWE-306 | rate limit รวมทั้งระบบ: ≤ 20 order/ชม. (`CacheService`), ≤ 100/วัน (Script Properties เพราะ cache อยู่ได้สูงสุด 6 ชม.), อัปโหลด ≤ 300 รายการ/ชม. ลด spam ได้แต่กันคนนอกไม่ได้ทั้งหมด |
| ข้อความขึ้นต้นด้วย `=` `+` `-` `@` กลายเป็นสูตรใน Sheet | CWE-1236 | บันทึก note เป็น plain text เสมอ |
| อัปโหลดไฟล์อันตราย | CWE-434 | รับเฉพาะ `image/jpeg`, `image/png`, `image/webp`, `audio/webm`, `audio/mp4`, `audio/ogg`; ตรวจ magic bytes; จำกัดขนาด |
| Input ไม่ถูกต้อง | CWE-20 | validate qty (1–99), จำนวนรายการ (≤ 30), ความยาว note, จำนวนไฟล์ |
| XSS | CWE-79 | escape ข้อความก่อนแสดงในเว็บ (`textContent`) และใช้ HTML escape สำหรับ Telegram `parse_mode=HTML` |
| ปลอม callback Telegram | CWE-863 | ตรวจ `key` + `from.id == ADMIN_CHAT_ID` |
| Secret รั่ว | CWE-798 | ไม่มี token / key ใน repo; เก็บใน Script Properties เท่านั้น |
| Race condition เลข order | CWE-362 | `LockService.getScriptLock()` |
| Vision API key ถูกใช้ผิด | — | restrict API key เฉพาะ Cloud Vision API, ตั้ง quota / budget alert ใน GCP |
| Error รั่วข้อมูลภายใน | — | ตอบ client เป็นข้อความกลาง ๆ, log รายละเอียดฝั่ง Apps Script เท่านั้น |
| คนนอกดู order ของร้าน | CWE-862 | คืนเฉพาะสถานะของ order ที่ส่ง `clientOrderId` ตรงกัน ไม่มี endpoint แสดงทั้งหมด; รูปในหน้า "ที่ขอไว้" มาจากเครื่องตัวเอง |
| รูปเป็น public link | — | แชร์ "Anyone with the link" เฉพาะรูปแรกของแต่ละรายการ (จำเป็นสำหรับ Lens); รูปอื่นและเสียงเป็นส่วนตัว |

---

## 9. Configuration (Apps Script → Script Properties)

| Key | ใช้ทำอะไร |
|---|---|
| `TG_BOT_TOKEN` | Telegram Bot token |
| `ADMIN_CHAT_ID` | chat id ของผู้ดูแล |
| `TG_WEBHOOK_KEY` | random string แยก webhook request |
| `VISION_API_KEY` | Google Cloud Vision API key (restricted) |
| `VISION_MONTHLY_LIMIT` | เพดานเรียก Vision/เดือน (default 900) |
| `SHEET_ID` | Google Sheet ID (`setup` สร้างและใส่ให้เอง) |
| `DRIVE_FOLDER_ID` | Drive root folder |

**Frontend config (public, ไม่ใช่ secret):** `APPS_SCRIPT_URL`

---

## 10. Project Structure (เสนอ)

```
motorcycle-store/
├─ .github/workflows/deploy.yml   # build + deploy GitHub Pages
├─ web/                           # PWA
│  ├─ index.html
│  ├─ manifest.webmanifest
│  ├─ sw.js
│  ├─ css/
│  ├─ js/
│  │  ├─ app.js        # routing / screens
│  │  ├─ camera.js     # capture + resize
│  │  ├─ voice.js      # MediaRecorder + SpeechRecognition
│  │  ├─ cart.js       # IndexedDB cart / outbox
│  │  ├─ api.js        # Apps Script client
│  │  └─ config.js     # ลิงก์ /exec
│  └─ icons/
├─ apps-script/
│  ├─ Code.gs          # backend ไฟล์เดียว เพื่อให้คัดลอกไปวางง่าย
│  └─ Phase0.gs        # โค้ดทดสอบ Phase 0
├─ docs/                          # ขั้นตอนติดตั้งแต่ละ phase
├─ REQUIREMENTS.md
└─ README.md                      # ขั้นตอน setup
```

---

## 11. Phase & Acceptance Criteria

### Phase 0 — ทดสอบจุดเสี่ยงบนมือถือจริงของร้าน
- [ ] พูดแล้วพิมพ์ภาษาไทย ทั้งใน browser และแบบติดตั้งลงหน้าจอโฮม
- [ ] อัดเสียงแล้วเปิดฟังใน Telegram ได้
- [ ] ปุ่ม Lens เปิดรูปจากลิงก์ Drive ได้
- [ ] Telegram webhook ทำงานกับ Apps Script โดยไม่ส่งซ้ำ
- [ ] Vision เจอลิงก์ Shopee จากรูปอะไหล่จริง 10 รูป มากพอที่จะทำ Phase 3

### Phase 1 — MVP
- [ ] เพิ่มรายการด้วยรูป / เสียง / พูดแล้วพิมพ์ + จำนวน
- [ ] ตะกร้าหลายรายการ เก็บใน IndexedDB
- [ ] ส่ง order → ไฟล์เข้า Drive, ข้อมูลเข้า Sheet
- [ ] เน็ตหลุดระหว่างส่ง 10 รายการ แล้วกดส่งต่อได้ ไม่หายและไม่ซ้ำ
- [ ] ผู้ใช้จริงที่ร้านส่ง order เองได้โดยไม่มีคนช่วย
- [ ] Telegram ได้รับสรุปภายใน 30 วินาที และครบ 10 รายการภายใน 3 นาที
- [ ] PWA ติดตั้งลงหน้าจอโฮมได้, deploy ผ่าน GitHub Actions
- [ ] Validation + rate limit + idempotency ทำงาน

### Phase 2 — Status & Lens
- [ ] หน้า "ที่ขอไว้" แสดงสถานะรายชิ้น และขออีกครั้งได้
- [ ] ปุ่มเปลี่ยนสถานะใน Telegram อัปเดตเว็บได้
- [ ] ปุ่ม Google Lens ต่อรายการ
- [ ] Outbox ส่งซ้ำอัตโนมัติเมื่อออนไลน์

### Phase 3 — Auto Search
- [ ] Vision Web Detection ส่งลิงก์ Shopee ≤ 3 ลิงก์/รายการ
- [ ] Fallback เป็นลิงก์ค้นหา Shopee จาก keyword
- [ ] Monthly limit + error ไม่กระทบ order หลัก

---

## 12. Setup ที่ผู้ดูแลต้องทำเอง

1. สร้าง Telegram Bot ผ่าน `@BotFather` → ได้ `TG_BOT_TOKEN`, หา `ADMIN_CHAT_ID`
2. สร้าง Google Sheet + Drive folder
3. สร้าง Apps Script project, ใส่ Script Properties, Deploy เป็น Web App (Execute as: Me, Access: Anyone)
4. GCP: เปิด Cloud Vision API, เปิด billing, สร้าง API key แบบ restricted, ตั้ง budget alert
5. ตั้ง Telegram webhook ไปที่ Apps Script URL `?key=<TG_WEBHOOK_KEY>`
6. GitHub: เปิด Pages (Source: GitHub Actions), ใส่ `APPS_SCRIPT_URL` ใน config

---

## 13. ข้อจำกัดที่ทราบ

- หน้า "ที่ขอไว้" เห็นเฉพาะ order จากเครื่องเดียวกัน; เปลี่ยนเครื่องหรือล้างข้อมูล browser แล้วประวัติในเว็บหาย (ใน Sheet ยังอยู่)
- Shopee ไม่มี public image-search API → ไม่ scrape, ใช้ Vision + Lens แทน
- `lens.google.com/uploadbyurl` ไม่ใช่ API ทางการ อาจเปลี่ยนได้
- Vision ไม่ได้เจอลิงก์ Shopee ทุกครั้ง (อะไหล่ทั่วไปรูปคล้ายกันมาก)
- Web Speech API ภาษาไทยคุณภาพขึ้นกับ browser; iOS อาจไม่เสถียร → มี fallback ไมค์คีย์บอร์ด
- Apps Script quota (free): UrlFetch ~20,000 ครั้ง/วัน, runtime 6 นาที/ครั้ง — เพียงพอสำหรับใช้ในครอบครัว
- Cloud Vision ฟรี 1,000 units/เดือน แต่ต้องผูก billing
