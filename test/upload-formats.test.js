import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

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
 assert.match(helpers.validateUploadFiles(Array.from({length:10},(_,i)=>file(i+".jpg"))),/maximaal 9/);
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
