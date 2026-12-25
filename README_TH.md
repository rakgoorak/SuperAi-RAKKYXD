<p align="center">
  <img src="docs/images/app-icon.png" width="76" alt="ไอคอน SuperAi & RAKKYXD">
</p>

<h1 align="center">SuperAi &amp; RAKKYXD</h1>

<p align="center">
  <strong>รวม AI coding tools ที่คุณใช้อยู่ไว้ใน workspace เดียว</strong><br>
  คุยกับ AI ทีละตัว ถามหลายตัวพร้อมกัน หรือมอบงานให้ทำเป็นทีม บน Windows และ macOS
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8fb89a.svg" alt="MIT License"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/Node.js-22%2B-8fb89a.svg" alt="Node.js 22 ขึ้นไป"></a>
  <a href="https://github.com/rakgoorak/SuperAi-RAKKYXD/actions/workflows/ci.yml"><img src="https://github.com/rakgoorak/SuperAi-RAKKYXD/actions/workflows/ci.yml/badge.svg?branch=main" alt="สถานะ Build"></a>
  <a href="https://github.com/rakgoorak/SuperAi-RAKKYXD-releases/releases/latest"><img src="https://img.shields.io/github/v/release/rakgoorak/SuperAi-RAKKYXD-releases?label=latest%20release&color=d9a080" alt="เวอร์ชันล่าสุด"></a>
  <a href="https://github.com/rakgoorak/SuperAi-RAKKYXD-releases/releases"><img src="https://img.shields.io/github/downloads/rakgoorak/SuperAi-RAKKYXD-releases/total?label=downloads&color=8fb89a" alt="จำนวนดาวน์โหลด"></a>
</p>

<p align="center">
  <a href="https://rakgoorak.github.io/SuperAi-RAKKYXD/"><strong>เว็บไซต์</strong></a> ·
  <a href="https://github.com/rakgoorak/SuperAi-RAKKYXD-releases/releases/latest"><strong>ดาวน์โหลด</strong></a> ·
  <a href="PRIVACY.md">ความเป็นส่วนตัว</a> ·
  <a href="SECURITY.md">ความปลอดภัย</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/images/th/product-tour.gif" width="960" alt="ภาพสาธิตหน้า workspace, ทีม Agent และ Multi-AI Chat ของ SuperAi">
</p>

## โปรแกรมนี้คืออะไร

SuperAi &amp; RAKKYXD เป็นโปรแกรม Desktop โอเพนซอร์สสำหรับคนที่ทำงานกับ AI coding assistants หลายตัว รวมเซสชัน โฟลเดอร์โปรเจกต์ เทอร์มินัล และพรีวิวไว้ในที่เดียว เพื่อเลือกวิธีทำงานให้เหมาะกับแต่ละงานได้โดยไม่ต้องสลับหลายหน้าต่าง

รองรับ Claude Code, Codex, Antigravity (<code>agy</code>), OpenCode, Freebuff และ Ollama ที่รันบนเครื่อง ความพร้อมใช้งานขึ้นอยู่กับ CLI และบัญชีที่ติดตั้ง โดย Freebuff ใช้งานผ่านเทอร์มินัล และใช้ OpenRouter, DeepSeek, Groq หรือ API อื่นที่เข้ากันได้กับ OpenAI ด้วย key ของคุณเองได้

## เลือกได้ 3 วิธีทำงาน

| โหมด | เหมาะกับงานแบบใด | วิธีทำงาน |
| :--- | :--- | :--- |
| **ทีม AI** | แบ่งงานโปรเจกต์ขนาดใหญ่ | Main Agent วางแผน ถามเมื่อข้อกำหนดไม่ชัด และแบ่งงานให้ Sub-agents ได้ 1–6 ตัว การแก้ไฟล์เป็นตัวเลือกที่ต้องเปิดเอง |
| **แชต** | ทำงานกับ CLI และเทอร์มินัลหลายเซสชัน | เปิดหลายเซสชันในโปรเจกต์เดียว แล้วเลือกผู้ให้บริการ โมเดล และระดับความคิดของแต่ละเซสชัน |
| **ถามหลาย AI** | เปรียบเทียบคำตอบจาก AI หลายตัว | ส่งพรอมป์ให้ Main Agent ได้ 1–5 ตัว ดูคำตอบพร้อมชื่อผู้ตอบ และขอให้สรุปรวมได้ |

<p align="center">
  <img src="docs/images/th/agent.png" width="49%" alt="โหมด Agent แสดง Main Agent และความคืบหน้าของ Sub-agents">
  <img src="docs/images/th/chat.png" width="49%" alt="โหมด Multi-AI Chat พร้อมระบุผู้ตอบแต่ละโมเดล">
</p>

<p align="center">
  <img src="docs/images/th/usage.png" width="760" alt="หน้าข้อมูลการใช้งานและโควตาของผู้ให้บริการใน workspace">
</p>

## เครื่องมือที่อยู่ใกล้บทสนทนา

- ค้นหาและเปิดบทสนทนาเดิมจากทุกผู้ให้บริการ หรือย้อนไฟล์โปรเจกต์กลับไปก่อนข้อความใดก็ได้ด้วย **Checkpoints**
- ตรวจการแก้โค้ดของ AI ทีละส่วน (เลือกเก็บหรือย้อนกลับได้) และสร้าง **Git worktrees** เพื่อแยก Branch ที่ทำงานคู่ขนาน
- แสดง Markdown เต็มรูปแบบ สมการคณิตศาสตร์ (**KaTeX**), แผนภาพ **Mermaid**, วิดีโอ และคลิกชื่อไฟล์ในแชทเพื่อเปิดดู หรือพรีวิว HTML, SVG, Tailwind CSS และ React artifacts ข้างงาน
- ให้ AI ใช้งานเบราว์เซอร์ในตัว, Google Chrome / Microsoft Edge หรือเปิดสิทธิ์ **Computer use** เพื่อดูหน้าจอและทำงานข้ามแอปภายใต้สิทธิ์รายแอปและปุ่มหยุดทันที
- ประหยัดโทเค็นด้วยปุ่ม **Save tokens** คลิกเดียว, พิมพ์ข้อความรอคิวขณะ AI กำลังทำงาน หรือกดคีย์ลัดเรียก **Quick Ask** จากหน้าต่างไหนก็ได้
- พูดสั่งงานด้วย Whisper บนเครื่อง แล้วตรวจข้อความก่อนส่ง
- ดูข้อมูลการใช้งานและโควตา ใช้หลายบัญชี และเชื่อมต่อผู้ให้บริการ API (OpenRouter, DeepSeek, Groq หรือ OpenAI-compatible)
- ค้นหาและติดตั้ง Skills โดยยืนยันก่อนติดตั้ง หรือวาง JSON ตั้งค่า `mcpServers` ให้หลาย AI พร้อมกัน
- รองรับทั้งตัวติดตั้งและหน้าโปรแกรม 4 ภาษา (**ไทย, อังกฤษ, ญี่ปุ่น และจีน**)

## ดาวน์โหลด

เลือกรุ่นล่าสุดสำหรับเครื่องของคุณ:

| แพลตฟอร์ม | ดาวน์โหลด |
| :--- | :--- |
| Windows 10 / 11 (64-bit) | [ตัวติดตั้ง Windows](https://github.com/rakgoorak/SuperAi-RAKKYXD-releases/releases/latest/download/SuperAi-RAKKYXD-Setup.exe) |
| macOS 13+ · Apple Silicon | [DMG สำหรับ Apple Silicon](https://github.com/rakgoorak/SuperAi-RAKKYXD-releases/releases/latest/download/SuperAi-RAKKYXD-macos-arm64.dmg) |
| macOS 13+ · Intel | [DMG สำหรับ Intel](https://github.com/rakgoorak/SuperAi-RAKKYXD-releases/releases/latest/download/SuperAi-RAKKYXD-macos-x64.dmg) |

ดาวน์โหลดได้โดยไม่ต้องล็อกอิน GitHub ส่วนไฟล์ ZIP แบบ Portable และ SHA-256 อยู่ในหน้า [Release ล่าสุด](https://github.com/rakgoorak/SuperAi-RAKKYXD-releases/releases/latest)

**คำเตือนความปลอดภัย:** ตัวติดตั้ง Windows ยังไม่ได้ลงนามดิจิทัล ส่วน[เวอร์ชันใน Microsoft Store](https://apps.microsoft.com/detail/9NZH79QL515K) ลงนามโดย Microsoft จึงเปิดได้โดยไม่มีคำเตือน แต่อาจช้ากว่าหลายเวอร์ชัน สำหรับ macOS ลงลายเซ็นด้วยใบรับรองโครงการชุดเดียวกันทุกเวอร์ชัน (สิทธิ์ macOS จึงไม่หลุดหลังอัปเดต) แต่ยังไม่ได้ notarize กับ Apple จึงอาจพบคำเตือนจาก Windows SmartScreen หรือ macOS Gatekeeper ควรตรวจ SHA-256 จาก Release เดียวกันก่อนเปิดไฟล์

## เริ่มใช้งานครั้งแรก

1. ติดตั้งโปรแกรมสำหรับ Windows หรือ macOS
2. ทำตามคู่มือเพื่อตรวจ Node.js 22, Git และ CLI ของผู้ให้บริการที่รองรับ
3. ล็อกอินผ่าน CLI ของผู้ให้บริการที่ต้องการ
4. เปิดโฟลเดอร์โปรเจกต์ หรือเริ่มจาก Quick Chat

## ความเป็นส่วนตัวและความปลอดภัย

แอปไม่มีเซิร์ฟเวอร์กลางสำหรับส่งคำขอ AI พรอมป์จะถูกจัดการโดยผู้ให้บริการหรือ CLI ที่คุณเลือก ส่วนโมเดล Ollama รันบนเครื่องได้ เงื่อนไขความเป็นส่วนตัวของผู้ให้บริการนั้นยังมีผลกับพรอมป์ที่ส่งไป

เมื่อเปิดแอปครั้งแรก ระบบจะถามขออนุญาตก่อนนับเครื่องของคุณเป็นผู้ใช้ หากไม่อนุญาตจะไม่มีการสร้าง ID และไม่ส่งข้อมูลใด ๆ เมื่ออนุญาต ระบบนับผู้ใช้แบบไม่ระบุตัวตนจะส่งข้อมูลทุก 10 นาทีขณะเปิดแอป โดยมีรหัสติดตั้งแบบสุ่ม เวอร์ชันแอป และระบบปฏิบัติการ พร้อมรหัสประเทศ 2 ตัวจาก Cloudflare เพื่อแสดงยอดออนไลน์รวม บริการนี้ไม่เก็บ IP พรอมป์ ไฟล์ ชื่อโปรเจกต์ บัญชี หรือ API key และหากปิดที่ **การตั้งค่า → การแจ้งเตือน** ระบบจะลบ ID ทิ้งทันที

การตั้งค่าและประวัติสนทนาเก็บอยู่บนเครื่อง ไฟล์แนบอยู่ใน <code>.superai/attachments/</code> ภายในโปรเจกต์ และเพิ่ม <code>.superai/</code> ใน <code>.gitignore</code> ได้

อ่าน [นโยบายความเป็นส่วนตัว](PRIVACY.md), [นโยบายความปลอดภัย](SECURITY.md) และ [ประกาศซอฟต์แวร์จากบุคคลที่สาม](THIRD_PARTY_NOTICES.md)

## Build จาก Source

ต้องใช้ Node.js 22+, Git, Windows 10/11 หรือ macOS 13 ขึ้นไป

    git clone https://github.com/rakgoorak/SuperAi-RAKKYXD.git
    cd SuperAi-RAKKYXD
    npm install
    npm run build
    npm start

รันชุดตรวจสอบของโปรเจกต์ด้วย:

    npm test

## ร่วมพัฒนา

อ่าน [CONTRIBUTING.md](CONTRIBUTING.md) และ [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) แล้วเปิด Issue หรือ Pull Request งานเอกสาร คำแปล และ provider adapter เป็นจุดเริ่มต้นที่ดี

## โครงการอิสระและ License

SuperAi &amp; RAKKYXD เป็นโปรเจกต์โอเพนซอร์สอิสระ ไม่ได้เกี่ยวข้อง รับรอง หรือสนับสนุนโดย Anthropic, OpenAI, Google หรือผู้ให้บริการ AI รายอื่น ชื่อและเครื่องหมายการค้าเป็นของเจ้าของแต่ละราย

เผยแพร่ภายใต้ [MIT License](LICENSE)
