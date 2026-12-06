import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const homepage = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const knowledgeBase = readFileSync(new URL("../knowledge-base.html", import.meta.url), "utf8");

test("homepage exposes the Roboscopia high-tech 3D visual system", () => {
  assert.match(homepage, /class="hero-stage"/);
  assert.match(homepage, /class="hero-robot"/);
  assert.match(homepage, /perspective:\s*1000px/);
  assert.match(homepage, /data-en="Robo Arena"/);
  assert.match(homepage, /data-sr="Robo Arena"/);
  assert.match(homepage, /@media\s*\(max-width:\s*760px\)/);
  assert.match(homepage, /prefers-reduced-motion:\s*reduce/);
});

test("knowledge base adds restrained 3D depth without an external 3D runtime", () => {
  assert.match(knowledgeBase, /High-tech depth layer/);
  assert.match(knowledgeBase, /perspective\(1000px\)/);
  assert.match(knowledgeBase, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(knowledgeBase, /three\.min\.js|cdnjs\.cloudflare\.com\/ajax\/libs\/three/i);
});
