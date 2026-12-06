export function sourceHash(text) {
  // FNV-1a 64-bit hex + length for stable draft identity in browser and Node.
  let h1 = 0x811c9dc5 >>> 0, h2 = 0x811c9dc5 >>> 0;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x01000193) >>> 0;
  }
  return `wbh1_${h1.toString(16).padStart(8,'0')}${h2.toString(16).padStart(8,'0')}_${s.length}`;
}
