// subprocess จำลองสำหรับเทสต์ runCLI — เลือกพฤติกรรมด้วย argv[2]
const mode = process.argv[2];

switch (mode) {
  case 'thai-big':
    // ~600KB UTF-8 — ยาวพอให้ตัวอักษรไทยคร่อมขอบ chunk แน่นอน
    process.stdout.write('กขคงจฉชซฌญฎฏฐฑฒณ'.repeat(20000));
    break;
  case 'fail':
    process.stderr.write('พังแล้วจ้า');
    process.exit(3);
    break;
  case 'hang':
    setInterval(() => {}, 1000);
    break;
  default:
    process.stdout.write('สวัสดี ชาวโลก');
}
