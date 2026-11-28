"use strict";

// 奶油白底与焦糖棕 P；4× 超采样保证托盘小尺寸边缘清晰。零外部依赖。
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xFF];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcBuf), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makePng(size) {
  const raw = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      let coverage = 0;
      const rgb = [0, 0, 0];
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const px = (x + (sx + .5) / 4) / size * 48;
        const py = (y + (sy + .5) / 4) / size * 48;
        if (Math.hypot(px - 24, py - 24) > 23) continue;
        const stem = px >= 15 && px <= 20 && py >= 10 && py <= 38;
        const bowl = py >= 10 && py <= 28 && px >= 20 &&
          (px <= 25 || ((px - 25) / 10) ** 2 + ((py - 19) / 9) ** 2 <= 1);
        const hole = py >= 15 && py <= 23 && px >= 20 &&
          (px <= 25 || ((px - 25) / 5) ** 2 + ((py - 19) / 4) ** 2 <= 1);
        const color = (stem || bowl) && !hole ? [173, 81, 46] : [250, 245, 236];
        coverage++;
        for (let c = 0; c < 3; c++) rgb[c] += color[c];
      }
      for (let c = 0; c < 3; c++) raw[i + c] = coverage ? Math.round(rgb[c] / coverage) : 0;
      raw[i + 3] = Math.round(coverage / 16 * 255);
    }
  }
  const stride = size * 4;
  const data = Buffer.alloc(size * (stride + 1));
  for (let y = 0; y < size; y++) {
    data[y * (stride + 1)] = 0; // filter: none
    raw.copy(data, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(data, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

const outDir = __dirname;
fs.writeFileSync(path.join(outDir, "tray-16.png"), makePng(16));
fs.writeFileSync(path.join(outDir, "tray-32.png"), makePng(32));
fs.writeFileSync(path.join(outDir, "icon-256.png"), makePng(256));
console.log("图标已生成：tray-16.png / tray-32.png / icon-256.png");
