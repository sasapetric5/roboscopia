export const quarantinePanelHtml = `<!doctype html>
<html lang="sr">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Roboscopia · Karantin</title>
<style>
:root{color-scheme:dark;--bg:#07111f;--panel:#10233a;--line:#29435e;--text:#edf5ff;--muted:#9db0c7;--cyan:#68e0e8;--blue:#54a9ff}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 70% 0%,#123456 0,transparent 42%),var(--bg);color:var(--text);font:15px/1.6 system-ui,sans-serif}
main{width:min(1000px,calc(100% - 32px));margin:42px auto}.top{display:flex;justify-content:space-between;align-items:center;gap:18px;border-bottom:1px solid var(--line);padding-bottom:20px}
.brand{font-weight:850;letter-spacing:.12em}.eyebrow{color:var(--cyan);font-size:11px;letter-spacing:.18em;text-transform:uppercase}
h1{font-size:clamp(30px,5vw,46px);line-height:1.1;margin:12px 0}.muted{color:var(--muted)}
button{border:1px solid var(--line);background:#16304b;color:var(--text);padding:10px 14px;border-radius:8px;cursor:pointer;font:inherit}
button.primary{background:linear-gradient(100deg,#2585df,#36b5d1);color:#04101c;border:0;font-weight:750}
button.danger{border-color:#8d4851;background:#40202b}button:disabled{opacity:.5;cursor:not-allowed}
#status{margin:22px 0;padding:14px;border:1px solid var(--line);border-radius:10px;background:#0c1b2d}
.item{margin:14px 0;padding:20px;border:1px solid var(--line);border-radius:12px;background:linear-gradient(145deg,#10233a,#0b192a)}
.item h2{font-size:19px;margin:0 0 6px}.meta{font-size:12px;color:var(--muted);overflow-wrap:anywhere}
.gates{display:flex;gap:8px;flex-wrap:wrap;margin:15px 0}.gate{font-size:11px;padding:4px 8px;border:1px solid #287b6e;border-radius:20px;color:#9ce8db}
.reason{font-size:13px;color:#c0cede;overflow-wrap:anywhere}.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
textarea{width:100%;min-height:72px;background:#071525;border:1px solid var(--line);border-radius:8px;color:var(--text);padding:10px;font:inherit;margin-top:12px}
.empty{padding:30px;text-align:center;border:1px dashed var(--line);border-radius:12px;color:var(--muted)}
footer{margin-top:40px;color:var(--muted);font-size:12px;border-top:1px solid var(--line);padding-top:16px}
@media(max-width:560px){main{margin:24px auto}.top{align-items:flex-start;flex-direction:column}}
</style></head>
<body><main>
<header class="top"><div><div class="brand">◆ ROBOSCOPIA</div><div class="eyebrow">Zaštićeni vlasnički panel</div></div><button id="refresh">Osveži red</button></header>
<h1>Karantin · izuzeci za vlasnika</h1>
<p class="muted">Prikazuju se samo kandidati koji su pravno podobni za objavljivanje (prošli su proveru prava na sadržaj i medije), ali su zadržani zbog drugih prepreka. Rutinske provere se obavljaju automatski.</p>
<div id="status" role="status" aria-live="polite">Učitavanje…</div><section id="items" aria-live="polite"></section>
<footer>Odluke vlasnika ne odobravaju objavljivanje i ne mogu zaobići nijednu obaveznu proveru. Svaka odluka se beleži u zaseban neizmenjivi dnevnik.</footer>
</main>
<script>
const statusNode=document.getElementById("status"),itemsNode=document.getElementById("items");
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
const labels={request_automated_recheck:"Zatraži automatsku ponovnu proveru",keep_quarantined:"Zadrži u karantinu",reject_candidate:"Odbaci kandidata"};
async function load(){statusNode.textContent="Učitavanje karantinskog reda…";itemsNode.replaceChildren();try{
 const r=await fetch("/owner/api/quarantine",{headers:{Accept:"application/json"},cache:"no-store"});
 const data=await r.json();if(!r.ok)throw new Error(data.code||"API_ERROR");
 statusNode.textContent="Dostupni izuzeci za vlasnički pregled: "+data.items.length;
 if(!data.items.length){itemsNode.append(el("div","empty","Trenutno nema kandidata koji ispunjavaju oba pravna uslova i istovremeno imaju drugi razlog za karantin."));return}
 for(const item of data.items){const card=el("article","item"),title=el("h2","",item.candidateId);card.append(title,el("div","meta","Odluka: "+item.decisionId+" · Klasa: "+item.quarantineClass));
 const gates=el("div","gates");for(const g of item.gates||[]){if(["publication_rights","media_rights"].includes(g.name))gates.append(el("span","gate",g.name+": "+g.status))}
 card.append(gates);if(item.reasonCodes?.length)card.append(el("p","reason","Razlozi: "+item.reasonCodes.join(", ")));
 const note=el("textarea");note.placeholder="Obrazloženje tvoje odluke (obavezno)";note.setAttribute("aria-label","Obrazloženje odluke");
 const actions=el("div","actions");for(const action of item.ownerReview.actions){const b=el("button",action==="reject_candidate"?"danger":action==="request_automated_recheck"?"primary":"",labels[action]);b.addEventListener("click",()=>decide(item,action,note,b));actions.append(b)}
 card.append(note,actions);itemsNode.append(card)}
 }catch(e){statusNode.textContent="Panel nije mogao da učita podatke: "+e.message;itemsNode.append(el("p","muted","Proveri Access prijavu i pokušaj ponovo."))}}
async function decide(item,action,note,button){if(!note.value.trim()){note.focus();statusNode.textContent="Unesi kratko obrazloženje pre slanja odluke.";return}
 button.disabled=true;try{const r=await fetch("/owner/api/quarantine",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({candidateId:item.candidateId,decisionId:item.decisionId,action,note:note.value})});
 const data=await r.json();if(!r.ok)throw new Error(data.code||"DECISION_FAILED");
 statusNode.textContent=action==="request_automated_recheck"?"Zahtev za ponovnu proveru je zabeležen u dnevniku. Izvršavanje čeka povezivanje procesora ponovne provere.":"Odluka je zabeležena u neizmenjivom dnevniku.";
 await load()}catch(e){statusNode.textContent="Odluka nije prihvaćena: "+e.message;button.disabled=false}}
document.getElementById("refresh").addEventListener("click",load);load();
</script></body></html>`;
