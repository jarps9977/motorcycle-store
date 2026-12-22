# ติดตั้งแอปจริง

ใช้ Apps Script project, ลิงก์ `/exec` และ Script Properties เดิมจาก Phase 0

## 1. อัปเดต Apps Script

1. คัดลอก `apps-script/Code.gs` ทั้งหมด วางทับโค้ด Phase 0 แล้วบันทึก (ห้ามมีโค้ดสองชุดใน project เดียวกัน)
2. ตรวจว่า Script Properties มีครบ: `TG_BOT_TOKEN`, `ADMIN_CHAT_ID`, `DRIVE_FOLDER_ID`, `WEBAPP_URL` (ลิงก์ `/exec`)
3. **Deploy → Manage deployments → ✏️ → New version → Deploy** ลิงก์ `/exec` จะไม่เปลี่ยน
4. Run `setup` → อนุญาตสิทธิ์เพิ่ม (Google Sheets และ trigger) → Telegram ต้องได้ "ระบบพร้อมใช้งาน ✅"
   - สร้าง Google Sheet ชื่อ `motorcycle-store` ใน Drive folder เดิม และเก็บ `SHEET_ID` ให้เอง
   - ห้ามเปลี่ยนชื่อ sheet, ลำดับคอลัมน์ หรือแทรกแถวเอง

หลังขั้นนี้หน้า `/phase0/` จะส่งไม่ได้แล้ว และแก้โค้ดครั้งต่อไปต้องทำข้อ 3 ทุกครั้ง

## 2. ตั้งลิงก์ในเว็บ

ใส่ลิงก์ `/exec` ใน `web/js/config.js` แล้ว push ลิงก์นี้เป็น public ไม่ใช่ความลับ

## 3. ตั้งเครื่องให้ร้าน

1. เปิด `https://jarps9977.github.io/motorcycle-store/` ใน Safari (iPhone) หรือ Chrome (Android)
2. เพิ่มลงหน้าจอโฮม แล้วเปิดจากไอคอนนั้น
3. กดอัดเสียง 1 ครั้งแล้วกดอนุญาตไมค์

## 4. ค้นหาจากรูปอัตโนมัติ (ไม่บังคับ)

1. เปิด Cloud Vision API ใน Google Cloud (ต้องเปิด billing) และตั้ง budget alert
2. สร้าง API key ที่จำกัดให้ใช้ได้เฉพาะ Cloud Vision API
3. ใส่ใน property `VISION_API_KEY` ไม่ต้อง deploy ใหม่

รูปแรกของแต่ละรายการจะถูกส่งให้ Google Cloud Vision ไม่เกิน 900 รูปต่อเดือน (แก้ได้ที่ `VISION_MONTHLY_LIMIT`) ลบ key ออกเพื่อปิด

## 5. ตรวจรับ

- [ ] ใส่ 10 รายการ ส่งครั้งเดียว Telegram ได้สรุปทันที และครบทุกรายการภายใน 3 นาที
- [ ] กดฟังเสียง และเปิดปุ่ม Google Lens ใน Telegram ได้
- [ ] กด "สั่งแล้ว" ใน Telegram แล้วหน้า "ที่ขอไว้" เปลี่ยนตาม จากนั้น Run `checkWebhook` ได้ `lastError` เป็น `none`
- [ ] ปิดแอปกลางคันแล้วเปิดใหม่ ของในตะกร้ายังอยู่
- [ ] เปิดโหมดเครื่องบินระหว่างส่ง แล้วปิด แอปส่งต่อเอง ได้ครบและไม่ซ้ำ
- [ ] คนที่ร้านส่งเองได้โดยไม่มีคนช่วย

ถ้ารายการไม่เข้า Telegram: ดู **Executions** ใน Apps Script ระบบลองส่งซ้ำเองไม่เกิน 5 ครั้งต่อรายการ และ Run `deliverPending` เองได้
