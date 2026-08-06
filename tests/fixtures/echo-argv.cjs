// พิมพ์ argv ที่ได้รับกลับเป็น JSON — ใช้ยืนยันว่า quoting ส่งค่าถึงปลายทางครบถ้วน
process.stdout.write(JSON.stringify({ argv: process.argv.slice(2) }));
