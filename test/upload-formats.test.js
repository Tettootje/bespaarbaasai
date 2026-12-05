import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {extension,checkPageCount,checkZip,wrapText,convertFile,rtfText,jsonText,zipText,documentText} from "../public/invoice-formats.js";

const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
const start=html.indexOf("const MAX_UPLOAD_PAGES=");
const end=html.indexOf("function selectFiles(",start);
assert.ok(start>=0&&end>start);
const helpers=vm.runInNewContext(html.slice(start,end)+"\n({uploadKind,validateUploadFiles})");
const file=(name,size=100)=>({name,size});

test("supports common raster formats and PDF including uppercase file extensions",()=>{
 for(const extension of ["jpg","JPEG","png","webp","BMP","gif","AVIF","heic","HEIF"]){
   assert.equal(helpers.uploadKind(file("invoice."+extension)),"image");
 }
 assert.equal(helpers.uploadKind(file("invoice.PDF")),"pdf");
});
test("permits mixed PDFs and images from the same invoice",()=>{
 assert.equal(helpers.validateUploadFiles([file("one.pdf"),file("two.webp"),file("three.pdf")]),null);
});
test("rejects unsupported, empty and oversized files without partially accepting a selection",()=>{
 assert.match(helpers.validateUploadFiles([file("valid.pdf"),file("invalid.svg")]),/niet ondersteund/);
 assert.match(helpers.validateUploadFiles([file("empty.pdf",0)]),/leeg/);
 assert.match(helpers.validateUploadFiles([file("large.jpg",10*1024*1024+1)]),/groter/);
 assert.match(helpers.validateUploadFiles(Array.from({length:12},(_,i)=>file(i+".jpg"))),/maximaal 11/);
});
test("frontend can decode an image with native image bitmap and releases resources",async()=>{
 const start=html.indexOf("async function imageToDataUrl(file)");
 const end=html.indexOf("async function pdfToDataUrls(",start);
 let closed=false,white=false,drawn=false;
 const canvas={width:0,height:0,getContext:()=>({fillStyle:"",fillRect:()=>{white=true;},drawImage:()=>{drawn=true;}}),toDataURL:()=> "data:image/jpeg;base64,AA=="};
 const ctx={createImageBitmap:async()=>({width:2000,height:3000,close:()=>{closed=true;}}),document:{createElement:()=>canvas}};
 const decode=vm.runInNewContext(html.slice(start,end)+"\nimageToDataUrl",ctx);
 assert.equal(await decode(file("invoice.webp")),"data:image/jpeg;base64,AA==");
 assert.ok(closed&&white&&drawn);
 assert.equal(canvas.width,0);
});
test("unsupported image decoding returns a useful fallback instead of sending a bad image",async()=>{
 const start=html.indexOf("async function imageToDataUrl(file)");
 const end=html.indexOf("async function pdfToDataUrls(",start);
 let revoked=false;
 class BadImage{set src(value){this.onerror(new Error("unsupported"));}}
 const ctx={createImageBitmap:async()=>{throw Error("unsupported");},Image:BadImage,URL:{createObjectURL:()=>"blob:mock",revokeObjectURL:()=>{revoked=true;}}};
 const decode=vm.runInNewContext(html.slice(start,end)+"\nimageToDataUrl",ctx);
 await assert.rejects(decode(file("invoice.heic")),/kan niet worden geopend/);
 assert.ok(revoked);
});

test("recognizes additional invoice document formats",()=>{
 for(const ext of ["tif","tiff","DOCX","xls","xlsx","ods","csv","txt","eml","xml","ubl"])
  assert.equal(helpers.uploadKind(file("invoice."+ext)),"document");
 assert.equal(helpers.uploadKind(file("invoice.doc")),null);
 assert.equal(extension("Invoice.HEIC"),"heic");
});
test("rejects oversized conversions and malformed Office archives",()=>{
 assert.doesNotThrow(()=>checkPageCount(11,11));
 assert.throws(()=>checkPageCount(12,11),/meer dan 11/);
 assert.throws(()=>checkPageCount(0,11),/Geen leesbare/);
 assert.throws(()=>checkZip(new ArrayBuffer(30)),/Office/);
});
test("text layout preserves words and does not truncate oversized documents",()=>{
 assert.deepEqual(wrapText("abcd efgh\n123456789",5,s=>s.length),["abcd","efgh","12345","6789"]);
 assert.throws(()=>wrapText("x".repeat(30001),80,s=>s.length),/te veel tekst/);
});
test("expanded converter keeps existing PDF and picture adapters",async()=>{
 const img=async()=> "data:image/jpeg;base64,AA==";
 const pdf=async()=>({pages:["p1","p2"],pageTexts:["a","b"],total:2});
 assert.deepEqual(await convertFile(file("invoice.png"),1,{image:img,pdf}),{pages:["data:image/jpeg;base64,AA=="],pageTexts:[""],notes:[]});
 assert.deepEqual(await convertFile(file("invoice.pdf"),2,{image:img,pdf}),{pages:["p1","p2"],pageTexts:["a","b"],total:2,notes:[]});
 await assert.rejects(convertFile(file("invoice.jpg"),0,{image:img,pdf}),/meer dan 11/);
});
test("HEIC converter fallback preserves multiple returned images and enforces page limit",async()=>{
 const original=globalThis.heic2any,oldFile=globalThis.File;
 try{
  globalThis.File=class {constructor(parts,name,options){this.name=name;this.type=options.type;}};
  globalThis.heic2any=async()=>[new Blob(["1"]),new Blob(["2"])];
  const image=async f=>{if(f.name.endsWith(".heic"))throw Error("unsupported");return "jpeg";};
  const converted=await convertFile(file("invoice.heic"),2,{image});
  assert.deepEqual(converted.pages,["jpeg","jpeg"]);
  await assert.rejects(convertFile(file("invoice.heic"),1,{image}),/meer dan 11/);
 }finally{if(original===undefined)delete globalThis.heic2any;else globalThis.heic2any=original;if(oldFile===undefined)delete globalThis.File;else globalThis.File=oldFile;}
});

test("recognizes RTF ODT PPTX HTML JSON and Markdown in upload control",()=>{
 for(const ext of ["rtf","odt","pptx","html","htm","json","md"])
  assert.equal(helpers.uploadKind(file("invoice."+ext)),"document");
});
test("extracts RTF paragraphs and Unicode without executing embedded objects",()=>{
 const value=rtfText(String.raw`{\rtf1\ansi Invoice\par Totaal: \u8364? 125,50\par {\pict\bin4 xxxx}Einde}`);
 assert.match(value,/Invoice/);assert.match(value,/€ 125,50/);assert.match(value,/Einde/);assert.doesNotMatch(value,/xxxx/);
});
test("flattens structured JSON invoice data and rejects malformed JSON",()=>{
 assert.match(jsonText('{"invoice":{"total":123.45,"currency":"EUR"},"lines":[{"name":"Gas","amount":50}]}'),/invoice \/ total: 123.45/);
 assert.throws(()=>jsonText("{bad json"),/Ongeldig JSON/);
});
test("extracts ODT and PPTX text from safe XML ZIP entries",async()=>{
 const oldZip=globalThis.JSZip,oldParser=globalThis.DOMParser;
 const files={
  "content.xml":"odt",
  "ppt/slides/slide2.xml":"two",
  "ppt/slides/slide1.xml":"one"
 };
 globalThis.JSZip={loadAsync:async()=>({files:Object.fromEntries(Object.keys(files).map(name=>[name,{name,dir:false,_data:{uncompressedSize:100}}])),file:name=>({async:async()=>files[name]})})};
 globalThis.DOMParser=class{parseFromString(xml){return {documentElement:{},getElementsByTagName:name=>name==="parsererror"?[]:name==="*"?[{namespaceURI:xml==="odt"?"urn:oasis:names:tc:opendocument:xmlns:text:1.0":"http://schemas.openxmlformats.org/drawingml/2006/main",localName:"p",textContent:xml==="odt"?"ODT factuur":"Slide "+xml}]:[]}}};
 try{
  assert.equal(await zipText(new ArrayBuffer(1),"odt"),"ODT factuur");
  assert.equal(await zipText(new ArrayBuffer(1),"pptx"),"Slide one\n\nSlide two");
 }finally{if(oldZip===undefined)delete globalThis.JSZip;else globalThis.JSZip=oldZip;if(oldParser===undefined)delete globalThis.DOMParser;else globalThis.DOMParser=oldParser;}
});

function minimalZip(name="word/document.xml",size=20){
 const enc=new TextEncoder(),n=enc.encode(name),cdLen=46+n.length,end=cdLen,total=end+22;
 const b=new ArrayBuffer(total),v=new DataView(b),u=new Uint8Array(b);
 v.setUint32(0,0x02014b50,true);v.setUint32(24,size,true);v.setUint16(28,n.length,true);u.set(n,46);
 v.setUint32(end,0x06054b50,true);v.setUint16(end+8,1,true);v.setUint16(end+10,1,true);v.setUint32(end+12,cdLen,true);v.setUint32(end+16,0,true);v.setUint16(end+20,0,true);
 return b;
}
test("extracts DOCX text through Mammoth after archive safety checks",async()=>{
 const old=globalThis.mammoth;let called=false;
 globalThis.mammoth={extractRawText:async({arrayBuffer})=>{called=arrayBuffer.byteLength>0;return {value:"Budget Thuis factuur\nTotaal € 100,00"};}};
 try{
  const file={name:"factuur.docx",size:100,arrayBuffer:async()=>minimalZip()};
  assert.match(await documentText(file,"docx"),/Totaal € 100,00/);assert.ok(called);
 }finally{if(old===undefined)delete globalThis.mammoth;else globalThis.mammoth=old;}
});
test("extracts Excel and ODS sheet text with bounded rows and columns",async()=>{
 const old=globalThis.XLSX;let options;
 globalThis.XLSX={read:(buffer,opts)=>{options=opts;return {SheetNames:["Factuur"],Sheets:{Factuur:{"!ref":"A1:B2"}}};},utils:{decode_range:()=>({s:{r:0,c:0},e:{r:1,c:1}}),sheet_to_csv:()=> "Omschrijving | Bedrag\nGas | 123.45"}};
 try{
  const file={name:"factuur.xlsx",size:100,arrayBuffer:async()=>minimalZip("xl/workbook.xml")};
  const text=await documentText(file,"xlsx");
  assert.match(text,/Gas \| 123.45/);assert.equal(options.sheetRows,1001);assert.equal(options.cellFormula,false);
 }finally{if(old===undefined)delete globalThis.XLSX;else globalThis.XLSX=old;}
});
test("refuses Office ZIP bombs before passing the archive to a document parser",async()=>{
 const buffer=minimalZip("word/document.xml",50000001);
 const file={name:"factuur.docx",size:100,arrayBuffer:async()=>buffer};
 await assert.rejects(documentText(file,"docx"),/te groot/);
});
