// يولّد أصول الإشعارات الثابتة: نغمة وسيطك (WAV أصلية، لا أي صوت محمي بحقوق نشر) وأيقونة الشارة الأحادية اللون.
// تشغيل: node scripts/gen-assets.mjs   (الناتج يُرفع للمستودع، لا حاجة لتشغيله أثناء النشر)
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const pub = path.resolve(import.meta.dirname, '../public');

// ---------- النغمة: ثلاث نغمات صاعدة (لا - دو# - مي) بجرس ناعم، حوالي 1.7 ثانية ----------
const SR = 22050, DUR = 1.7;
const notes = [{ f: 880.0, t: 0.00, decay: 5.2, gain: 0.85 }, { f: 1108.73, t: 0.17, decay: 5.2, gain: 0.9 }, { f: 1318.51, t: 0.34, decay: 2.6, gain: 1.0 }];
const partials = [[1, 1], [2.0, 0.32], [3.0, 0.12], [4.2, 0.05]];   // نغمة أساسية + توافقيات خفيفة = جرس
const N = Math.floor(SR * DUR); const buf = new Float64Array(N);
for (const n of notes) {
  const start = Math.floor(n.t * SR);
  for (let i = start; i < N; i++) {
    const t = (i - start) / SR; const env = Math.min(1, t / 0.006) * Math.exp(-t * n.decay);   // هجمة 6ms ثم تلاشٍ أسي
    let s = 0; for (const [m, a] of partials) s += a * Math.sin(2 * Math.PI * n.f * m * t);
    buf[i] += s * env * n.gain;
  }
}
const fadeOut = Math.floor(SR * 0.08); for (let i = 0; i < fadeOut; i++) buf[N - 1 - i] *= i / fadeOut;   // لا طقطقة في النهاية
let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v));
const pcm = Buffer.alloc(N * 2); for (let i = 0; i < N; i++) pcm.writeInt16LE(Math.round((buf[i] / peak) * 0.8 * 32767), i * 2);
const wav = Buffer.alloc(44); wav.write('RIFF', 0); wav.writeUInt32LE(36 + pcm.length, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(SR, 24); wav.writeUInt32LE(SR * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(pcm.length, 40);
fs.mkdirSync(path.join(pub, 'sounds'), { recursive: true });
fs.writeFileSync(path.join(pub, 'sounds/wasitak.wav'), Buffer.concat([wav, pcm]));

// ---------- شارة شريط الحالة (أندرويد تستخدم قناة الشفافية فقط، فيجب أن تكون بيضاء على شفاف) ----------
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 512 512">
  <path d="M146 342 L256 178 L366 342" fill="none" stroke="#fff" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="146" cy="342" r="58" fill="#fff"/><circle cx="366" cy="342" r="58" fill="#fff"/><circle cx="256" cy="178" r="70" fill="#fff"/></svg>`;
await sharp(Buffer.from(svg)).png().toFile(path.join(pub, 'badge-96.png'));
console.log('تم: public/sounds/wasitak.wav (' + (44 + pcm.length) + ' بايت) و public/badge-96.png');
