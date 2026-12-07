import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

test('Roboscopia assets exist and are optimized WebP', () => {
  const assetDir = path.resolve(process.cwd(), 'assets/roboscopia');
  const expectedFiles = [
    'robot-portrait.webp',
    'lab-laboratory-wide.webp',
    'cobot-arm-closeup.webp',
    'tech-abstract.webp',
    'robo-arena-realistic.webp',
    'robo-arena-stage.webp',
    'mockup-home-v1.webp',
    'mockup-home-v2.webp',
    'humanoid-duel-photoreal.webp'
  ];

  assert.ok(fs.existsSync(assetDir), 'Asset directory assets/roboscopia must exist');

  for (const file of expectedFiles) {
    const filePath = path.join(assetDir, file);
    assert.ok(fs.existsSync(filePath), `Asset file ${file} must exist`);
    const stats = fs.statSync(filePath);
    assert.ok(stats.size > 10000, `Asset file ${file} must be larger than 10KB (optimized WebP)`);
  }

  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  for (const referenced of [
    'assets/roboscopia/robot-portrait.webp',
    'assets/roboscopia/lab-laboratory-wide.webp',
    'assets/roboscopia/cobot-arm-closeup.webp',
    'assets/roboscopia/tech-abstract.webp',
    'assets/roboscopia/robo-arena-realistic.webp',
    'assets/roboscopia/robo-arena-stage.webp'
  ]) {
    assert.ok(indexHtml.includes(referenced), `index.html must reference ${referenced}`);
  }
});
