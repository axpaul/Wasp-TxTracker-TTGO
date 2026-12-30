// Run with: node --test test/web/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../docs/js/core/FrameDecoder.js', import.meta.url), 'utf8');
const { FrameStreamParser, calculateCRC16 } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
);

/** Station frame (5-byte header). gsFlag 0x07 = RSSI + SNR + timestamp. */
function frame(payload, gsFlag = 0x00) {
  const footer = gsFlag === 0x07 ? [0x9c, 0x14, 1, 2, 3, 4] : [];
  const body = [0xeb, 0x3f, 0x80, gsFlag, payload.length, ...payload, ...footer];
  const crc = calculateCRC16(body);
  return [...body, crc & 0xff, crc >> 8];
}

function run(chunks, options) {
  const parser = new FrameStreamParser(options);
  const out = { valid: [], invalid: 0, lines: [] };
  parser.addEventListener('frame', (e) => {
    if (e.detail.crc.valid) out.valid.push(Array.from(e.detail.payload));
    else out.invalid++;
  });
  parser.addEventListener('crc-error', () => out.invalid++);
  parser.addEventListener('line', (e) => out.lines.push(e.detail));
  chunks.forEach((c) => parser.pushBytes(Uint8Array.from(c)));
  return out;
}

const text = (s) => Array.from(new TextEncoder().encode(s));
const payloads = Array.from({ length: 10 }, (_, n) => Array.from({ length: 29 }, (_, i) => (n * 7 + i) & 0x7f));
const wasp = { mode: 'auto', throwOnCrcError: false };
const station = { mode: 'gs_flag', throwOnCrcError: true };
const modes = [['Wasp console', wasp, 0x00], ['station console', station, 0x07]];

for (const [name, options, flag] of modes) {
  const frames = payloads.map((p) => frame(p, flag));

  test(`${name}: clean stream`, () => {
    const out = run([frames.flat()], options);
    assert.deepEqual(out.valid, payloads);
    assert.equal(out.invalid, 0);
  });

  test(`${name}: one byte at a time`, () => {
    assert.deepEqual(run(frames.flat().map((b) => [b]), options).valid, payloads);
  });

  test(`${name}: a stray 0xEB does not lose the following frames`, () => {
    assert.deepEqual(run([[0xeb, ...frames.flat()]], options).valid, payloads);
  });

  test(`${name}: a truncated frame only loses itself`, () => {
    const stream = [...frames[0].slice(0, 20), ...frames.slice(1).flat()];
    assert.deepEqual(run([stream], options).valid, payloads.slice(1));
  });

  test(`${name}: a corrupted frame only loses itself and keeps the text after it`, () => {
    const bad = [...frames[0]];
    bad[12] ^= 0xff;
    const out = run([[...bad, ...text('+SF: 8\r\n'), ...frames[1]]], options);
    assert.deepEqual(out.valid, [payloads[1]]);
    assert.equal(out.invalid, 1);
    assert.deepEqual(out.lines, ['+SF: 8']);
  });

  test(`${name}: an unterminated text line does not swallow a frame`, () => {
    const out = run([[...text('boot'), ...frames.flat(), ...text('OK\n')]], options);
    assert.deepEqual(out.valid, payloads);
    assert.deepEqual(out.lines, ['boot', 'OK']);
  });
}
