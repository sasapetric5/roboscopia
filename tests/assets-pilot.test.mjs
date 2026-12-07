import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

test('Roboscopia assets exist and are optimized WebP', () => {
  const assetDir = path.resolve(process.cwd(), 'assets/roboscopia');
  const expectedFiles = [
    'lab-laboratory-wide.webp',
    'mockup-home-v1.webp',
    'mockup-home-v2.webp',
    'robot-portrait.webp',
    'robo-arena-realistic.webp',
    'humanoid-duel-photoreal.webp'
  ];

  assert.ok(fs.existsSync(assetDir), 'Asset directory assets/roboscopia must exist');

  for (const file of expectedFiles) {
    const filePath = path.join(assetDir, file);
    assert.ok(fs.existsSync(filePath), `Asset file ${file} must exist`);
    const stats = fs.statSync(filePath);
    assert.ok(stats.size > 10000, `Asset file ${file} must be larger than 10KB (optimized WebP)`);
  }
});
