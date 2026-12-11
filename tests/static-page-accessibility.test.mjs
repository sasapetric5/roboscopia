import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pages = ['index.html', 'knowledge-base.html', 'robot-profile.html'];

function attributes(tag) {
  const result = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    result[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return result;
}

for (const page of pages) {
  test(`${page}: semantic and keyboard accessibility baseline`, async () => {
    const html = await readFile(new URL(`../${page}`, import.meta.url), 'utf8');

    assert.match(html, /<html\b[^>]*\blang\s*=\s*["'][^"']+["']/i, 'document language is required');
    assert.match(html, /<meta\b[^>]*name=["']viewport["'][^>]*>/i, 'responsive viewport is required');

    const main = html.match(/<main\b[^>]*>/i);
    assert.ok(main, 'a main landmark is required');
    const mainId = attributes(main[0]).id;
    assert.ok(mainId, 'main landmark needs a stable id');
    assert.match(html, new RegExp(`<a\\b[^>]*href=["']#${mainId}["'][^>]*>`, 'i'), 'skip link must target main');

    assert.match(html, /:focus-visible\s*\{/i, 'visible keyboard focus styling is required');
    assert.match(html, /prefers-reduced-motion\s*:\s*reduce/i, 'reduced-motion preference must be respected');

    for (const tag of html.match(/<button\b[^>]*>/gi) ?? []) {
      assert.ok(attributes(tag).type, `button must declare type: ${tag}`);
    }

    for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
      assert.ok(Object.hasOwn(attributes(tag), 'alt'), `image must declare alt text (empty is allowed for decorative images): ${tag}`);
    }

    const ids = [...html.matchAll(/\bid=["']([^"']+)["']/gi)].map(match => match[1]);
    assert.equal(ids.length, new Set(ids).size, 'static element ids must be unique');

    for (const tag of html.match(/<(?:input|select|textarea)\b[^>]*>/gi) ?? []) {
      const attrs = attributes(tag);
      if (attrs.type === 'hidden') continue;
      const hasAriaName = Boolean(attrs['aria-label'] || attrs['aria-labelledby'] || attrs.title);
      const hasIdLabel = attrs.id && new RegExp(`<label\\b[^>]*for=["']${attrs.id}["']`, 'i').test(html);
      const wrappedByLabel = new RegExp(`<label\\b[^>]*>[^<]*${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(html);
      assert.ok(hasAriaName || hasIdLabel || wrappedByLabel, `form control needs an accessible name: ${tag}`);
    }
  });
}


test("robot dossier validates external source URLs before creating links", async () => {
  const html = await readFile(new URL('../robot-profile.html', import.meta.url), 'utf8');
  assert.match(html, /const specs=r\\.specifications\\.map\\(s=>\\{const sourceUrl=safeHttps\\(s\\.source\\);/);
  assert.match(html, /const sources=r\\.sources\\.map\\(s=>\\{const sourceUrl=safeHttps\\(s\\.url\\);/);
  assert.doesNotMatch(html, /href=\\"'\\+esc\\(s\\.(?:source|url)\\)/);
});
