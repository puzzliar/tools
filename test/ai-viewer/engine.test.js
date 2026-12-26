'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../../ai-viewer/js/engine.js');

const bytes = (s) => new Uint8Array(Buffer.from(s, 'latin1'));

test('detectFormat: PDF互換・PostScript・その他を見分ける', () => {
  assert.equal(E.detectFormat(bytes('%PDF-1.6\r%\xe2\xe3')), 'pdf');
  assert.equal(E.detectFormat(bytes('%!PS-Adobe-3.0 EPSF-3.0\n%%Creator: x')), 'postscript');
  assert.equal(E.detectFormat(new Uint8Array([0xc5, 0xd0, 0xd3, 0xc6, 0])), 'postscript');
  assert.equal(E.detectFormat(bytes('PK\x03\x04')), 'unknown');
  assert.equal(E.detectFormat(new Uint8Array()), 'unknown');
});

test('isPlaceholderText: PDF互換なしの代替ページを検出する', () => {
  assert.ok(E.isPlaceholderText('This is an Adobe® Illustrator® File that was saved  without PDF Content.'));
  assert.ok(!E.isPlaceholderText('カード表面'));
});

test('buildLayers: 入れ子の深さつきで並べ、使われていない古い定義は出さない', () => {
  const groups = {
    a: { name: '文字', visible: true },
    b: { name: '背景', visible: false },
    c: { name: '子', visible: true },
    old: { name: '背景', visible: true }, // 再保存前の定義
  };
  const order = ['a', { name: '見出し', order: ['b'] }, 'missing', { name: null, order: ['old', 'c'] }];
  assert.deepEqual(E.buildLayers(order, (id) => groups[id], new Set(['a', 'c'])), [
    { id: 'a', name: '文字', depth: 0, visible: true },
    { id: null, name: '見出し', depth: 0 },
    { id: 'b', name: '背景', depth: 1, visible: false },
    { id: 'c', name: '子', depth: 0, visible: true },
  ]);
  assert.equal(E.buildLayers(order, (id) => groups[id]).length, 3);
  assert.deepEqual(E.buildLayers(null, () => null), []);
});

test('ptToMm: A4', () => {
  assert.equal(E.ptToMm(595.276), 210);
  assert.equal(E.ptToMm(841.89), 297);
});

test('fitView: 中央に全体を収める', () => {
  assert.deepEqual(E.fitView({ width: 100, height: 50 }, { width: 248, height: 248 }), { scale: 2, x: 24, y: 74 });
});

test('zoomAt: 指定した点の位置が動かない', () => {
  const v = { scale: 2, x: 30, y: 10 };
  const z = E.zoomAt(v, 1.5, 130, 60);
  assert.equal(z.scale, 3);
  assert.equal((130 - z.x) / z.scale, (130 - v.x) / v.scale);
  assert.equal((60 - z.y) / z.scale, (60 - v.y) / v.scale);
  assert.equal(E.zoomAt(v, 1e9, 0, 0).scale, 64);
});

test('keepInView: ページの一部が必ず画面に残る', () => {
  const page = { width: 100, height: 100 };
  const stage = { width: 300, height: 200 };
  assert.deepEqual(E.keepInView({ scale: 1, x: -999, y: 999 }, page, stage), { scale: 1, x: -60, y: 160 });
  assert.deepEqual(E.keepInView({ scale: 1, x: 10, y: 20 }, page, stage), { scale: 1, x: 10, y: 20 });
});
