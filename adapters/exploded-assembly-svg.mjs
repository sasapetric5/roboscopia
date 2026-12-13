const NS = "http://www.w3.org/2000/svg";
const MAX_PARTS = 24;
function vector(v, name, positive = false) {
  if (!v || typeof v !== "object") throw new TypeError(name + " must be an object.");
  const out = {};
  for (const k of ["x","y","z"]) {
    const n = v[k];
    if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > 100) {
      throw new TypeError(name + " must contain bounded finite x/y/z values.");
    }
    if (positive && n <= 0) throw new TypeError(name + " must contain positive x/y/z values.");
    out[k] = n;
  }
  return out;
}
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));
}
export function validateExplodedAssembly(input) {
  if (!input || !["id","title","unit"].every(k => typeof input[k] === "string" && input[k].trim())) {
    throw new TypeError("Assembly identity, title and unit are required.");
  }
  if (!Array.isArray(input.components) || input.components.length < 1 || input.components.length > MAX_PARTS) {
    throw new RangeError("An assembly must contain between 1 and 24 components.");
  }
  const illustrative = input.geometryBasis === "illustrative_template";
  if (!illustrative && input.geometryBasis !== "source_documented") throw new TypeError("geometryBasis must be explicit.");
  const ids = new Set();
  const components = input.components.map(c => {
    if (!c || typeof c.id !== "string" || !c.id.trim() || ids.has(c.id) ||
        typeof c.label !== "string" || !c.label.trim()) throw new TypeError("Every component needs a unique id and a label.");
    ids.add(c.id);
    if (c.shape !== "box") throw new TypeError("Only explicit box primitives are supported in this release.");
    const dimensions = vector(c.dimensions, "Component dimensions", true);
    const position = vector(c.position, "Component position");
    const explode = vector(c.explode, "Component explode offset");
    if (!Array.isArray(c.sourceRefs) || c.sourceRefs.some(s => typeof s !== "string" || !s.trim())) {
      throw new TypeError("sourceRefs must be an explicit array of source identifiers.");
    }
    if (illustrative) {
      if (c.sourceRefs.length || c.verificationStatus !== "illustrative_only") {
        throw new TypeError("Illustrative templates must not imply sourced or verified geometry.");
      }
    } else if (!c.sourceRefs.length || typeof c.verificationStatus !== "string" || !c.verificationStatus.trim()) {
      throw new TypeError("Source-documented components require source references and a verification state.");
    }
    return { id:c.id,label:c.label,shape:c.shape,dimensions,position,explode,
      sourceRefs:[...c.sourceRefs],verificationStatus:c.verificationStatus,
      note:typeof c.note === "string" ? c.note : "" };
  });
  return { id:input.id,title:input.title,unit:input.unit,geometryBasis:input.geometryBasis,
    components,description:typeof input.description === "string" ? input.description : "" };
}
function project(p,yaw,pitch) {
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const x=p.x*cy-p.y*sy, y=p.x*sy+p.y*cy;
  return {x:500+x*104,y:322-(y*cp-p.z*sp)*104};
}
export function buildExplodedAssemblySvg(input, options={}) {
  const model=validateExplodedAssembly(input);
  const yaw=Number.isFinite(options.yaw)?Math.max(-Math.PI,Math.min(Math.PI,options.yaw)):-0.62;
  const pitch=Number.isFinite(options.pitch)?Math.max(-1.1,Math.min(1.1,options.pitch)):0.48;
  const spread=Number.isFinite(options.explodeScale)?Math.max(0,Math.min(2.5,options.explodeScale)):1;
  const colors=["#72d7ed","#8bd8b0","#f4bd78","#b4a4f4","#ef9eaf","#8eb8f2"];
  const edges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  const drawings=model.components.map((c,i)=>{
    const {x,y,z}=c.dimensions, o={x:c.position.x+c.explode.x*spread,y:c.position.y+c.explode.y*spread,z:c.position.z+c.explode.z*spread};
    const pts=[[0,0,0],[x,0,0],[x,y,0],[0,y,0],[0,0,z],[x,0,z],[x,y,z],[0,y,z]]
      .map(([a,b,d])=>project({x:o.x+a-x/2,y:o.y+b-y/2,z:o.z+d-z/2},yaw,pitch));
    const center=project(o,yaw,pitch), lx=Math.max(20,Math.min(980,center.x+26)), ly=Math.max(72,Math.min(570,center.y-10));
    const lines=edges.map(([a,b])=>'<line x1="'+pts[a].x.toFixed(1)+'" y1="'+pts[a].y.toFixed(1)+'" x2="'+pts[b].x.toFixed(1)+'" y2="'+pts[b].y.toFixed(1)+'"/>').join("");
    return '<g class="part" data-part-id="'+esc(c.id)+'" stroke="'+colors[i%colors.length]+'">'+lines+
      '<path class="leader" d="M '+center.x.toFixed(1)+' '+center.y.toFixed(1)+' L '+lx.toFixed(1)+' '+ly.toFixed(1)+'"/>'+
      '<text x="'+(lx+6).toFixed(1)+'" y="'+(ly-3).toFixed(1)+'">'+esc(c.label)+'</text></g>';
  }).join("");
  const status=model.geometryBasis==="illustrative_template"?"CONCEPTUAL TEMPLATE · NOT MACHINE-SPECIFIC GEOMETRY":"SOURCE-DOCUMENTED INPUT · CHECK COMPONENT STATUS";
  return '<svg xmlns="'+NS+'" viewBox="0 0 1000 620" role="img" aria-labelledby="assembly-title assembly-desc">'+
    '<title id="assembly-title">'+esc(model.title)+'</title><desc id="assembly-desc">'+esc(model.description||"Exploded assembly schematic from explicit component data.")+'</desc>'+
    '<defs><pattern id="assembly-grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="#203c55" stroke-width="1"/></pattern></defs>'+
    '<rect width="1000" height="620" fill="#081827"/><rect width="1000" height="620" fill="url(#assembly-grid)"/>'+
    '<g fill="none" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round">'+drawings+'</g>'+
    '<text class="status" x="24" y="592">'+esc(status)+'</text>'+
    '<style>.part line{stroke-width:2.5;fill:none}.part .leader{stroke-width:1.1;stroke-dasharray:3 4;opacity:.75}.part text{fill:#edf6ff;stroke:#081827;stroke-width:4px;paint-order:stroke;font:600 13px system-ui,sans-serif}.status{fill:#9db5ca;font:700 11px system-ui,sans-serif;letter-spacing:1.2px}</style></svg>';
}
export function mountExplodedAssemblyStudio(root,input) {
  if (!root || typeof root.replaceChildren!=="function") throw new TypeError("A DOM container is required.");
  const model=validateExplodedAssembly(input);
  const make=(tag,attrs={},content="")=>{const n=document.createElement(tag);Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,String(v)));if(content)n.textContent=content;return n;};
  const shell=make("section",{class:"assembly-studio","aria-label":"Exploded mechanical assembly viewer"});
  const controls=make("div",{class:"assembly-controls"}), label=make("label",{},"Explode distance");
  const slider=make("input",{type:"range",min:"0",max:"2.5",step:"0.05",value:"1","aria-label":"Explode distance"});
  label.append(slider);
  const reset=make("button",{type:"button",class:"assembly-reset"},"Reset view");controls.append(label,reset);
  const stage=make("div",{class:"assembly-stage"}), list=make("ol",{class:"assembly-parts"});
  const note=make("p",{class:"assembly-note"},model.geometryBasis==="illustrative_template"
    ?"Illustrative educational template. All dimensions are relative units; this is not a real machine assembly, manufacturing drawing or verified CAD model."
    :"Geometry is rendered only from supplied component data. Verify source, configuration and rights before reuse.");
  const render=()=>{stage.innerHTML=buildExplodedAssemblySvg(model,{explodeScale:Number(slider.value)});};
  model.components.forEach(c=>{const li=make("li");li.append(make("strong",{},c.label),make("span",{}," · "+c.verificationStatus));
    if(c.sourceRefs.length)li.append(make("small",{}," · Sources: "+c.sourceRefs.join(", ")));
    if(c.note)li.append(make("p",{},c.note));list.append(li);});
  slider.addEventListener("input",render);reset.addEventListener("click",()=>{slider.value="1";render();});
  shell.append(controls,stage,note,list);root.replaceChildren(shell);render();
  return ()=>root.replaceChildren();
}
