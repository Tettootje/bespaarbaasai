// Client-side invoice converters. Uploaded files are not executed or rendered as HTML.
const libraries={
 heic:["heic2any","https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js"],
 pako:["pako","https://cdn.jsdelivr.net/npm/pako@1.0.11/dist/pako.min.js"],
 tiff:["UTIF","https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.js"],
 word:["mammoth","https://cdn.jsdelivr.net/npm/mammoth@1.9.1/mammoth.browser.min.js"],
 sheet:["XLSX","https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"]
};
const loads=new Map();
async function library(name){
 const [key,url]=libraries[name];
 if(globalThis[key])return globalThis[key];
 if(!loads.has(name))loads.set(name,new Promise((resolve,reject)=>{
  const script=document.createElement("script");script.src=url;script.async=true;script.crossOrigin="anonymous";
  script.onload=()=>globalThis[key]?resolve(globalThis[key]):reject(Error("Converter niet beschikbaar."));
  script.onerror=()=>reject(Error("Converter kon niet worden geladen. Gebruik PDF als alternatief."));
  document.head.append(script);
 }).catch(e=>{loads.delete(name);throw e;}));
 return loads.get(name);
}
export const extension=name=>String(name||"").split(".").pop().toLowerCase();
export function checkPageCount(count,remaining){
 if(!Number.isInteger(count)||count<1)throw Error("Geen leesbare pagina's gevonden.");
 if(count>remaining)throw Error("De bestanden bevatten samen meer dan 9 analysepagina's. Er is nog geen AI-analyse gestart.");
}
export function checkZip(buffer){
 const v=new DataView(buffer);let end=-1;
 for(let i=v.byteLength-22;i>=Math.max(0,v.byteLength-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===v.byteLength){end=i;break;}
 if(end<0||v.getUint16(end+4,true)!==0||v.getUint16(end+6,true)!==0)throw Error("Ongeldig of niet-ondersteund Office-bestand.");
 const count=v.getUint16(end+10,true),length=v.getUint32(end+12,true),offset=v.getUint32(end+16,true);
 if(count<1||count>2000||offset+length>end)throw Error("Office-bestand is te complex.");
 let p=offset,total=0;
 for(let i=0;i<count;i++){
  if(p+46>offset+length||v.getUint32(p,true)!==0x02014b50)throw Error("Ongeldige Office-structuur.");
  if(v.getUint16(p+8,true)&1)throw Error("Beveiligd Office-bestand. Verwijder eerst het wachtwoord.");
  total+=v.getUint32(p+24,true);
  if(total>50000000)throw Error("Uitgepakt Office-bestand is te groot.");
  p+=46+v.getUint16(p+28,true)+v.getUint16(p+30,true)+v.getUint16(p+32,true);
 }
 if(p!==offset+length)throw Error("Ongeldige Office-inhoud.");
}
export function wrapText(value,width,measure){
 const text=String(value||"").replace(/\r\n?/g,"\n").replace(/\t/g,"    ").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"");
 if(!text.trim())throw Error("Geen leesbare tekst gevonden. Kies PDF of een afbeelding.");
 if(text.length>30000)throw Error("Het document bevat te veel tekst voor één factuuranalyse.");
 const lines=[];
 for(const raw of text.split("\n")){
  let line="";
  for(const word of raw.split(/\s+/).filter(Boolean)){
   const next=line?line+" "+word:word;
   if(measure(next)<=width){line=next;continue;}
   if(line){lines.push(line);line="";}
   for(const ch of word){if(line&&measure(line+ch)>width){lines.push(line);line="";}line+=ch;}
  }
  if(line||!raw.trim())lines.push(line);
 }
 return lines;
}
export function textPages(value,remaining){
 const canvas=document.createElement("canvas");canvas.width=1400;canvas.height=1900;
 try{
  const ctx=canvas.getContext("2d");ctx.font="27px monospace";
  const lines=wrapText(value,1280,x=>ctx.measureText(x).width),n=Math.ceil(lines.length/49);
  checkPageCount(n,remaining);const pages=[];
  for(let i=0;i<n;i++){
   ctx.fillStyle="#fff";ctx.fillRect(0,0,1400,1900);ctx.fillStyle="#111";
   for(let j=0;j<49&&49*i+j<lines.length;j++)ctx.fillText(lines[49*i+j],60,65+j*36);
   pages.push(canvas.toDataURL("image/jpeg",0.9));
  }
  return pages;
 }finally{canvas.width=0;canvas.height=0;}
}
export function xmlText(text){
 if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error("XML met aangepaste entiteiten wordt niet verwerkt.");
 const doc=new DOMParser().parseFromString(text,"application/xml");
 if(doc.getElementsByTagName("parsererror").length||!doc.documentElement)throw Error("Ongeldig XML-bestand.");
 const lines=[];let count=0;
 function visit(node,path,depth){
  if(depth>32||++count>4000)throw Error("XML-bestand is te complex.");
  const name=path.concat(node.localName);
  if(node.children.length){for(const c of node.children)visit(c,name,depth+1);return;}
  const val=(node.textContent||"").trim();
  if(val)lines.push(name.slice(-3).join(" / ")+": "+val+(node.getAttribute("currencyID")?" "+node.getAttribute("currencyID"):"")+(node.getAttribute("unitCode")?" "+node.getAttribute("unitCode"):""));
 }
 visit(doc.documentElement,[],0);
 return lines.join("\n");
}
async function tiffPages(file,remaining){
 await library("pako");const UTIF=await library("tiff"),buffer=await file.arrayBuffer();
 const ifds=UTIF.decode(buffer).filter(i=>Number(i.t256?.[0])>0&&Number(i.t257?.[0])>0&&!(Number(i.t254?.[0]||0)&5));
 checkPageCount(ifds.length,remaining);const pages=[];
 for(const ifd of ifds){
  const w=Number(ifd.t256[0]),h=Number(ifd.t257[0]);
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w*h>25000000||Number(ifd.t274?.[0]||1)!==1)throw Error("TIFF-afmetingen of oriëntatie niet ondersteund. Gebruik PDF.");
  UTIF.decodeImage(buffer,ifd);const rgba=UTIF.toRGBA8(ifd);
  if(rgba.length!==w*h*4)throw Error("TIFF-pagina is onleesbaar.");
  const source=document.createElement("canvas"),dest=document.createElement("canvas");
  try{
   source.width=w;source.height=h;source.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba),w,h),0,0);
   const scale=Math.min(1,1400/w,1900/h);dest.width=Math.max(1,Math.round(w*scale));dest.height=Math.max(1,Math.round(h*scale));
   const ctx=dest.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,dest.width,dest.height);ctx.drawImage(source,0,0,dest.width,dest.height);
   pages.push(dest.toDataURL("image/jpeg",0.85));
  }finally{source.width=source.height=dest.width=dest.height=0;}
 }
 return pages;
}
async function documentText(file,ext){
 if(ext==="txt"||ext==="csv")return file.text();
 if(ext==="xml"||ext==="ubl")return xmlText(await file.text());
 const buffer=await file.arrayBuffer();
 if(ext==="docx"||ext==="xlsx"||ext==="ods")checkZip(buffer);
 if(ext==="docx"){
  const mammoth=await library("word");
  return (await mammoth.extractRawText({arrayBuffer:buffer})).value;
 }
 if(["xlsx","xls","ods"].includes(ext)){
  const XLSX=await library("sheet"),book=XLSX.read(buffer,{type:"array",sheetRows:1001,cellHTML:false,cellFormula:false,cellStyles:false,bookVBA:false});
  if(book.SheetNames.length>20)throw Error("Te veel werkbladen.");
  return book.SheetNames.map(name=>{
   const sheet=book.Sheets[name];
   if(sheet["!fullref"]&&sheet["!fullref"]!==sheet["!ref"])throw Error("Werkblad bevat te veel rijen.");
   if(!sheet["!ref"])return "";
   const range=XLSX.utils.decode_range(sheet["!ref"]);
   if(range.e.r-range.s.r>1000||range.e.c-range.s.c>100)throw Error("Werkblad is te groot.");
   return "Werkblad: "+name+"\n"+XLSX.utils.sheet_to_csv(sheet,{FS:" | ",blankrows:false});
  }).join("\n\n");
 }
 throw Error("Dit documentformaat wordt niet ondersteund.");
}
export async function convertFile(file,remaining,{image,pdf},depth=0){
 if(file.size===0||file.size>10*1024*1024)throw Error("Bestand is leeg of groter dan 10 MB.");
 const ext=extension(file.name);
 const result=(pages,pageTexts=pages.map(()=>""),notes=[])=>({pages,pageTexts,notes});
 if(ext==="pdf")return {...await pdf(file,remaining),notes:[]};
 if(["jpg","jpeg","png","webp","bmp","gif","avif"].includes(ext)){checkPageCount(1,remaining);return result([await image(file)]);}
 if(["heic","heif"].includes(ext)){
  checkPageCount(1,remaining);
  try{return result([await image(file)],["HEIC: één zichtbaar beeld verwerkt."]);}catch{}
  const heic=await library("heic");
  const converted=await heic({blob:file,toType:"image/jpeg",quality:0.9,multiple:true});
  const blobs=Array.isArray(converted)?converted:[converted];
  checkPageCount(blobs.length,remaining);const pages=[];
  for(const blob of blobs)pages.push(await image(new File([blob],"heic.jpg",{type:"image/jpeg"})));
  return result(pages);
 }
 if(ext==="tif"||ext==="tiff")return result(await tiffPages(file,remaining));
 if(ext==="eml"){
  if(depth)throw Error("Geneste e-mailbijlagen worden niet verwerkt.");
  const PostalMime=(await import("https://cdn.jsdelivr.net/npm/postal-mime@2.4.3/+esm")).default;
  const mail=await new PostalMime().parse(await file.arrayBuffer());
  const attachments=(mail.attachments||[]).filter(a=>a.disposition!=="inline"&&!a.contentId);
  if(attachments.length){
   checkPageCount(attachments.length,remaining);const pages=[],pageTexts=[],notes=[];
   for(const a of attachments){
    if(!a.filename)throw Error("Naam van e-mailbijlage ontbreekt.");
    const converted=await convertFile(new File([a.content],a.filename,{type:a.mimeType}),remaining-pages.length,{image,pdf},depth+1);
    pages.push(...converted.pages);pageTexts.push(...converted.pageTexts);notes.push(...converted.notes);
   }
   return result(pages,pageTexts,["Alleen bijlagen uit de e-mail verwerkt; controleer dat zij bij dezelfde rekening horen.",...notes]);
  }
  if(!mail.text?.trim())throw Error("E-mail bevat alleen HTML of geen leesbare tekst. Gebruik PDF.");
  return result(textPages(mail.text,remaining),undefined,["Platte e-mailtekst verwerkt."]);
 }
 const value=await documentText(file,ext);
 return result(textPages(value,remaining),undefined,["Tekstweergave van "+ext.toUpperCase()+"; afbeeldingen, opmaak en niet-berekende formules worden niet overgenomen. Controleer het origineel."]);
}
