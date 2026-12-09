(function(root){
"use strict";
let packs=[["java","Java","java"],["python","Python","py,pyw"],["javascript","JavaScript","js,mjs,cjs"],["html","HTML","html,htm"],["css","CSS","css"],["cpp","C++","cpp,cc,cxx,hpp,hh,hxx"],["c","C","c,h"],["lua","Lua","lua"],["rust","Rust","rs"],["go","Go","go"],["ruby","Ruby","rb"],["typescript","TypeScript","ts,tsx"],["sql","SQL","sql"]].map(([id,name,extensions])=>({id,name,extensions,installed:id==="java"}));
function forFile(path){const s=String(path||"");if(!s.includes("."))return null;return packs.find(p=>p.extensions.split(",").includes(s.split(".").pop().toLowerCase()))||null;}
function modeFor(path){const p=forFile(path);return p?.installed?(p.mode||(p.id==="java"?"text/x-java":null)):null;}
async function request(method,body){const fetcher=root.LarkNet?root.LarkNet.fetch:root.fetch;const res=await fetcher("/api/extensions",{method,headers:{"X-Lark":"1","Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});const data=await res.json();if(!res.ok||!data.ok)throw Error(data.error||"Extensions unavailable");packs=data.packs;return packs;}
const refresh=()=>request("GET");
const kw={
python:"and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield",
javascript:"async await break case catch class const continue default delete do else export extends false finally for function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield interface type enum",
lua:"and break do else elseif end false for function goto if in local nil not or repeat return then true until while",
rust:"as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while",
go:"break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil",
ruby:"alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true unless until when while yield",
sql:"select from where join inner left right outer on group by having order asc desc insert into values update set delete create table alter drop null not and or as distinct union limit offset"};
if(root.CodeMirror)for(const id of [...Object.keys(kw),"css","html"]){
 const words=new Set((kw[id]||"").split(" "));
 root.CodeMirror.defineMode("lark-"+id,()=>({startState:()=>({block:false}),token(stream,state){
 if(state.block){while(!stream.eol()){if(stream.match("*/")){state.block=false;break;}stream.next();}return "comment";}
 if(stream.eatSpace())return null;
 if(["javascript","rust","go","css"].includes(id)&&stream.match("/*")){state.block=true;return "comment";}
 if((["python","ruby"].includes(id)&&stream.match("#"))||(["lua","sql"].includes(id)&&stream.match("--"))||(["javascript","rust","go"].includes(id)&&stream.match("//"))){stream.skipToEnd();return "comment";}
 if(id==="html"&&stream.match(/<\/?[a-z][\w:-]*|\/?>/i))return "tag";
 const q=stream.peek();if(q==="'"||q==='"'||(id==="javascript"&&q?.charCodeAt(0)===96)){stream.next();let esc=false;while(!stream.eol()){const c=stream.next();if(!esc&&c===q)break;esc=!esc&&c==="\\";}return "string";}
 if(stream.match(/^(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?)/))return "number";
 if(id==="css"&&stream.match(/^[-\w]+(?=\s*:)/))return "property";
 if(stream.match(/^[A-Za-z_$][\w$]*/))return words.has(id==="sql"?stream.current().toLowerCase():stream.current())?"keyword":null;
 stream.next();return null;}}));
}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;}
function dialog(title){const d=el("dialog","lark-extension-dialog"),h=el("header","lark-extension-heading"),close=el("button","","Close");close.type="button";close.onclick=()=>d.close();h.append(el("h2","",title),close);d.append(h);document.body.append(d);d.addEventListener("close",()=>d.remove(),{once:true});return d;}
async function open(query="",changed=()=>{}){
 await refresh();const d=dialog("Lark Extensions"),controls=el("div","lark-extension-controls"),search=el("input"),filter=el("select"),rows=el("div"),status=el("p","lark-extension-muted");
 search.type="search";search.placeholder="Search languages";search.value=query;search.setAttribute("aria-label","Search languages");
 for(const [v,t] of [["all","Discover"],["installed","Installed"]]){const o=el("option","",t);o.value=v;filter.append(o);}filter.setAttribute("aria-label","Filter extensions");
 controls.append(search,filter);status.setAttribute("role","status");d.append(el("p","lark-extension-muted","Official language packs. Install enables editing and available tools; runtimes are installed separately."),controls,status,rows);
 function draw(){rows.replaceChildren();const found=packs.filter(p=>(filter.value!=="installed"||p.installed)&&(p.name+" "+p.extensions).toLowerCase().includes(search.value.toLowerCase().trim()));
 if(!found.length)rows.append(el("p","","No matching languages."));
 for(const p of found){const row=el("div","lark-extension-row"),info=el("div","lark-extension-info"),button=el("button","",p.builtIn?"Built in":p.installed?"Remove":"Install");
 const capability=p.kind==="builtin"?"Built-in Java tools":p.kind==="preview"?"Basic editing · Static preview":p.kind==="edit"?"Basic editing":"Basic editing · Run/Stop · Output";
 info.append(el("strong","",p.name),el("small","lark-extension-muted",capability),el("small","lark-extension-muted",p.installed&&!p.ready?p.help:p.installed?"Enabled":"Official language pack"));
 button.type="button";button.disabled=p.builtIn;button.onclick=async()=>{button.disabled=true;status.textContent="";try{await request("POST",{id:p.id,installed:!p.installed});changed();draw();}catch(e){status.textContent=e.message;button.disabled=false;}};
 row.append(el("span","lark-extension-icon",p.id==="cpp"?"C++":p.id.slice(0,3).toUpperCase()),info,button);rows.append(row);}}
 search.oninput=draw;filter.onchange=draw;draw();d.showModal();
}
function preview(path,files){
 const target=files.find(f=>f.path===path);if(!target)throw Error("Open a saved file.");
 const css=/\.css$/i.test(path),folder=path.includes("/")?path.slice(0,path.lastIndexOf("/")+1):"";
 const html=css?files.find(f=>f.path===folder+"index.html")||files.find(f=>f.path.startsWith(folder)&&/\.html?$/i.test(f.path)):target;
 // Parse in a detached template (no resource fetching); remove active elements and URLs.
 const template=document.createElement("template");template.innerHTML=html?.content||"<h1>CSS preview</h1><p>Sample paragraph</p><button>Sample button</button>";
 const content=template.content;
 content.querySelectorAll("script,iframe,object,embed,base,meta,link,form,svg,math,template").forEach(n=>{
 if(n.tagName==="LINK"&&n.getAttribute("rel")?.toLowerCase()==="stylesheet"){const href=n.getAttribute("href")||"",dir=html?.path.includes("/")?html.path.slice(0,html.path.lastIndexOf("/")+1):"",local=files.find(f=>f.path===dir+href.replace(/^\.\//,"")&&/\.css$/i.test(f.path));if(local){const style=document.createElement("style");style.textContent=local.content.replace(/<\/style/gi,"<\\/style");n.replaceWith(style);return;}}n.remove();});
 content.querySelectorAll("*").forEach(n=>Array.from(n.attributes).forEach(a=>{if(/^on/i.test(a.name)||["href","src","srcset","action","formaction","ping","poster","background"].includes(a.name.toLowerCase()))n.removeAttribute(a.name);}));
 if(css){const style=document.createElement("style");style.textContent=target.content.replace(/<\/style/gi,"<\\/style");content.append(style);}
 const d=dialog("Static preview · "+path),frame=el("iframe","lark-extension-preview");frame.setAttribute("sandbox","");frame.title="Static HTML/CSS preview";
 frame.srcdoc="<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">"+template.innerHTML;
 d.append(el("p","lark-extension-muted","Scripts and external resources disabled. Run JavaScript separately with Node.js."),frame);d.showModal();
}
root.LarkExtensions={forFile,modeFor,refresh,open,preview};
})(typeof window==="undefined"?globalThis:window);
