// Run local OCR with a small worker pool. Keep page order and skip pages with PDF text.
export async function recognizeMissingPages(pages,pageTexts,{
  createWorker,
  filterText,
  workerOptions={},
  language="nld+eng",
  concurrency=2,
  onProgress=()=>{}
}={}){
  if(!Array.isArray(pages)||!Array.isArray(pageTexts)||pages.length!==pageTexts.length||
     typeof createWorker!=="function"||typeof filterText!=="function"){
    throw new TypeError("Ongeldige OCR-invoer.");
  }
  const missing=pages.map((_,i)=>i).filter(i=>!String(pageTexts[i]||"").trim());
  if(!missing.length)return {success:0,failed:0,workerCount:0};
  const limit=Math.max(1,Math.min(2,Math.floor(Number(concurrency)||1),missing.length));
  const created=await Promise.allSettled(
    Array.from({length:limit},()=>createWorker(language,1,workerOptions))
  );
  const workers=created.filter(x=>x.status==="fulfilled").map(x=>x.value);
  if(!workers.length)throw created.find(x=>x.status==="rejected")?.reason||new Error("OCR-worker niet beschikbaar.");
  let next=0,success=0,failed=0;
  const run=async worker=>{
    while(next<missing.length){
      const index=missing[next++];
      try{
        onProgress(index,missing.length);
        const {data}=await worker.recognize(pages[index]);
        const lines=String(data?.text||"").split(/\r?\n/).map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean);
        pageTexts[index]=filterText(lines);
        if(String(pageTexts[index]||"").trim())success++;else failed++;
      }catch{failed++;}
    }
  };
  try{
    await Promise.all(workers.map(run));
    return {success,failed,workerCount:workers.length};
  }finally{
    await Promise.allSettled(workers.map(worker=>Promise.resolve().then(()=>worker.terminate?.())));
  }
}
