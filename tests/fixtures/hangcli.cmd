@ECHO OFF
REM shim ที่ค้างไปเรื่อย ๆ — ใช้ทดสอบว่า timeout/abort ฆ่า process ลูกหลานครบไหม
REM forward %* เพื่อให้แต่ละเทสต์ติดแท็กของตัวเองได้ จะได้นับ process แยกกัน
REM ไม่ปนกันเวลา vitest รันหลายไฟล์พร้อมกัน
node "%~dp0emit.cjs" hang %*
