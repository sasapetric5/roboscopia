import test from "node:test";
import assert from "node:assert/strict";
import { validateExplodedAssembly, buildExplodedAssemblySvg } from "../adapters/exploded-assembly-svg.mjs";
const template={
  "id": "generic-linear-axis",
  "title": "Illustrative linear-axis assembly",
  "unit": "relative units",
  "geometryBasis": "illustrative_template",
  "description": "Generic educational arrangement of structural and motion components. No real machine dimensions are represented.",
  "components": [
    {
      "id": "base",
      "label": "Structural base",
      "shape": "box",
      "dimensions": {
        "x": 4,
        "y": 2,
        "z": 0.35
      },
      "position": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "explode": {
        "x": 0,
        "y": 0,
        "z": -0.8
      },
      "sourceRefs": [],
      "verificationStatus": "illustrative_only"
    },
    {
      "id": "guide-a",
      "label": "Linear guide A",
      "shape": "box",
      "dimensions": {
        "x": 3.4,
        "y": 0.12,
        "z": 0.12
      },
      "position": {
        "x": 0,
        "y": -0.55,
        "z": 0.45
      },
      "explode": {
        "x": 0,
        "y": -0.9,
        "z": 0
      },
      "sourceRefs": [],
      "verificationStatus": "illustrative_only"
    },
    {
      "id": "guide-b",
      "label": "Linear guide B",
      "shape": "box",
      "dimensions": {
        "x": 3.4,
        "y": 0.12,
        "z": 0.12
      },
      "position": {
        "x": 0,
        "y": 0.55,
        "z": 0.45
      },
      "explode": {
        "x": 0,
        "y": 0.9,
        "z": 0
      },
      "sourceRefs": [],
      "verificationStatus": "illustrative_only"
    },
    {
      "id": "carriage",
      "label": "Moving carriage",
      "shape": "box",
      "dimensions": {
        "x": 1.1,
        "y": 1.2,
        "z": 0.3
      },
      "position": {
        "x": 0.35,
        "y": 0,
        "z": 0.72
      },
      "explode": {
        "x": 0.4,
        "y": 0,
        "z": 0.9
      },
      "sourceRefs": [],
      "verificationStatus": "illustrative_only"
    },
    {
      "id": "drive",
      "label": "Drive element",
      "shape": "box",
      "dimensions": {
        "x": 3.1,
        "y": 0.08,
        "z": 0.08
      },
      "position": {
        "x": -0.1,
        "y": 0,
        "z": 0.36
      },
      "explode": {
        "x": -0.3,
        "y": 0,
        "z": -0.9
      },
      "sourceRefs": [],
      "verificationStatus": "illustrative_only"
    }
  ]
};
test("accepts explicit conceptual assembly primitives",()=>{const m=validateExplodedAssembly(template);assert.equal(m.components.length,5);assert.equal(m.geometryBasis,"illustrative_template");});
test("renders accessible SVG and explicit component labels",()=>{const s=buildExplodedAssemblySvg(template,{explodeScale:1.4});assert.match(s,/role="img"/);assert.match(s,/Structural base/);assert.match(s,/Linear guide A/);assert.match(s,/CONCEPTUAL TEMPLATE/);});
test("escapes labels and descriptions",()=>{const v=structuredClone(template);v.components[0].label="<script>alert(1)</script>";const s=buildExplodedAssemblySvg(v);assert.match(s,/&lt;script&gt;/);assert.doesNotMatch(s,/<script>/);});
test("rejects duplicate IDs, unsupported shapes and invalid dimensions",()=>{let v=structuredClone(template);v.components[1].id=v.components[0].id;assert.throws(()=>validateExplodedAssembly(v),/unique id/);v=structuredClone(template);v.components[0].shape="mesh";assert.throws(()=>validateExplodedAssembly(v),/Only explicit box/);v=structuredClone(template);v.components[0].dimensions.x=0;assert.throws(()=>validateExplodedAssembly(v),/positive x\/y\/z/);});
test("illustrative templates cannot claim sources or verification",()=>{const v=structuredClone(template);v.components[0].sourceRefs=["src-0001"];v.components[0].verificationStatus="verified";assert.throws(()=>validateExplodedAssembly(v),/must not imply sourced/);});
test("source-documented geometry requires per-component source refs and status",()=>{const v=structuredClone(template);v.geometryBasis="source_documented";v.components.forEach((c,i)=>{c.sourceRefs=["src-assembly-"+(i+1)];c.verificationStatus="source_linked_unverified";});assert.equal(validateExplodedAssembly(v).components[0].sourceRefs[0],"src-assembly-1");v.components[0].sourceRefs=[];assert.throws(()=>validateExplodedAssembly(v),/require source references/);});
test("enforces component count and coordinate bounds",()=>{const v=structuredClone(template);v.components=Array.from({length:25},(_,i)=>({...template.components[0],id:"part-"+i}));assert.throws(()=>validateExplodedAssembly(v),/between 1 and 24/);const w=structuredClone(template);w.components[0].position.x=1000;assert.throws(()=>validateExplodedAssembly(w),/bounded finite/);});
