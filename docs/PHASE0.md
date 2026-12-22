# Phase 0 — ทดสอบจุดเสี่ยงบนมือถือจริง

ห้ามใส่ token หรือ API key ลงในไฟล์ใน repo, แชต หรือภาพหน้าจอ ให้ใส่ใน Script Properties เท่านั้น

## 1. เปิด GitHub Pages

1. repo → **Settings → Pages → Source** เลือก **GitHub Actions**
2. แท็บ **Actions** → **Deploy to GitHub Pages** → **Run workflow**
3. หน้าทดสอบ: `https://jarps9977.github.io/motorcycle-store/phase0/`

## 2. สร้าง Telegram Bot

1. คุยกับ `@BotFather` → `/newbot` → เก็บ token ไว้
2. เปิดแชตกับ bot ใหม่ แล้วส่งข้อความอะไรก็ได้ 1 ข้อความ

## 3. ตั้งค่า Apps Script

1. สร้าง folder ใน Google Drive (ID คือส่วนท้ายของลิงก์หลัง `/folders/`)
2. เปิด <https://script.google.com> → New project → วางโค้ดจาก `apps-script/Phase0.gs` แทนของเดิม
3. **Project Settings → Script Properties** เพิ่ม `TG_BOT_TOKEN` และ `DRIVE_FOLDER_ID`
4. Run `findChatId` → อนุญาตสิทธิ์ → นำเลขใน log ไปใส่ใน property `ADMIN_CHAT_ID`
5. Run `checkSetup` → Telegram ต้องได้ข้อความ "ตั้งค่าถูกต้อง ✅"
6. **Deploy → New deployment → Web app**: Execute as **Me**, Who has access **Anyone**
7. คัดลอกลิงก์ที่ลงท้ายด้วย `/exec` ไปใส่ใน property `WEBAPP_URL`

แก้โค้ดภายหลัง: **Deploy → Manage deployments → Edit → New version** ลิงก์จะได้ไม่เปลี่ยน

## 4. Vision (ข้ามไว้ก่อนได้)

1. เปิด Cloud Vision API ใน Google Cloud (ต้องเปิด billing) และตั้ง budget alert
2. สร้าง API key ที่จำกัดให้ใช้ได้เฉพาะ Cloud Vision API
3. ใส่ใน property `VISION_API_KEY` โค้ดทดสอบเรียกได้รวมไม่เกิน 50 รูป

## 5. ทดสอบบนมือถือของร้าน

1. เปิดหน้าทดสอบ วางลิงก์ `/exec` แล้วกดบันทึก
2. ใส่รูป ข้อความ (ลองทั้ง "พูดผ่านคีย์บอร์ด" และ "เริ่มพูด") เสียง และจำนวน แล้วกด **ส่ง** ครั้งเดียว ข้อมูลเครื่องจะส่งตามไปเอง
3. เพิ่มหน้าเว็บลงหน้าจอโฮม เปิดจากไอคอน แล้วส่งอีกรอบ (iPhone อาจต้องวางลิงก์ใหม่)
4. Run `setWebhook` ใน Apps Script → กดปุ่มใน Telegram 1 ครั้ง → รอ 2 นาที → Run `checkWebhook`

## 6. ผลทดสอบ

| จุดทดสอบ | ผ่านเมื่อ | ผล |
|---|---|---|
| พูดแล้วพิมพ์ (browser) | ข้อความตรงกับที่พูดพอให้เข้าใจ | |
| พูดแล้วพิมพ์ (หน้าจอโฮม) | เหมือนข้อบน | |
| พูดผ่านคีย์บอร์ด | กดแล้วคีย์บอร์ดขึ้น และพูดภาษาไทยลงช่องข้อความได้ | |
| อัดเสียง | กดฟังใน Telegram ได้ | |
| Lens | มีอย่างน้อย 1 ปุ่ม (A / B / C) ที่เปิดรูปได้ | |
| Webhook | ได้ข้อความ "ครั้งที่ 1" ครั้งเดียว และ `lastError` เป็น `none` | |
| Vision | จาก 10 รูป ได้ลิงก์หรือชื่อที่ใช้หาของได้จริงกี่รูป | |

## 7. หลังทดสอบเสร็จ

1. Run `removeWebhook`
2. **Deploy → Manage deployments → Archive**
3. ลบรูปทดสอบใน Drive เพราะไฟล์เปิดได้ด้วยลิงก์
