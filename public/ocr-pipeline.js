export function needsGasOcr(value){
 const text=String(value||"");
 return /(?:^|\n)\s*=?\s*Totaal gas\b/im.test(text)&&/omschrijving|enkel|regiotoeslag/i.test(text)&&!completeDualVatGas(text);
}
export function completeDualVatGas(value){
 const lines=String(value||"").split(/\r?\n/);
 const money=l=>[...l.matchAll(/€\s*[-−]?\s*\d[\d.]*,\d{2,6}/g)].length;
 return /bedrag\s+incl/i.test(value)&&lines.some(l=>/^\s*Enkel\b/i.test(l)&&money(l)===4)&&lines.some(l=>/^\s*[=]?\s*Totaal gas\b/i.test(l)&&money(l)===2)&&lines.filter(l=>/^\s*(?:Vaste leveringskosten|CO.{0,4}investeringsbijdrage|Regiotoeslag|Energiebelasting|[+]?\s*Netbeheerkosten)\b/i.test(l)).every(l=>money(l)===4);
}
export function needsElectricityOcr(value){
 const text=String(value||"");
 return /(?:^|\n)\s*=?\s*Totaal elektriciteit\b/im.test(text)&&/omschrijving|enkel|teruglevering/i.test(text)&&!completeDualVatElectricity(text);
}
export function completeDualVatElectricity(value){
 const lines=String(value||"").split(/\r?\n/);
 const money=l=>[...l.matchAll(/€\s*[-−]?\s*\d[\d.]*,\d{2,6}/g)].length;
 return /bedrag\s+incl/i.test(value)&&lines.some(l=>/^\s*Enkel\b/i.test(l)&&money(l)===4)&&lines.some(l=>/^\s*[=]?\s*Totaal elektriciteit\b/i.test(l)&&money(l)===2)&&lines.filter(l=>/^\s*(?:Vaste (?:terugleverings)?kosten|Terugleververgoeding|Vergoeding voor teruglevering|Energiebelasting|Vermindering energiebelasting|Heffingskorting energiebelasting|Belastingvermindering energiebelasting|Teruggave energiebelasting|[+]?\s*Netbeheerkosten)\b/i.test(l)).every(l=>money(l)===4);
}
// Run local OCR with a small worker pool. Keep page order and skip pages with PDF text.
export async function recognizeMissingPages(pages,pageTexts,{
  createWorker,
  filterText,
  workerOptions={},
  language="nld+eng",
  concurrency=2,
  onProgress=()=>{},
  cropForRetry=null
}={}){
  if(!Array.isArray(pages)||!Array.isArray(pageTexts)||pages.length!==pageTexts.length||
     typeof createWorker!=="function"||typeof filterText!=="function"){
    throw new TypeError("Ongeldige OCR-invoer.");
  }
  const missing=pages.map((_,i)=>i).filter(i=>!String(pageTexts[i]||"").trim()||needsGasOcr(pageTexts[i])||needsElectricityOcr(pageTexts[i]));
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
        let filtered=filterText(lines);
        const costRows=value=>String(value||"").split(/\r?\n/).filter(line=>/^(?:Enkel\b|Vaste (?:terugleverings)?kosten\b|CO.{0,4}investeringsbijdrage\b|Regiotoeslag\b|Energiebelasting\b|Opslag Duurzame Energie\b|Vermindering energiebelasting\b|\+?\s*Netbeheerkosten\b)/i.test(line.trim())).length;
        if(typeof cropForRetry==="function"&&/specificatie|omschrijving/i.test(filtered)&&/totaal\s+(?:gas|elektriciteit)/i.test(filtered)&&(costRows(filtered)<5||(/levering\s+gas/i.test(filtered)&&!completeDualVatGas(filtered)))){
          try{
            const cropped=await cropForRetry(pages[index]);
            if(cropped){
              try{await worker.setParameters?.({tessedit_pageseg_mode:4});}catch{}
              const retry=await worker.recognize(cropped);
              try{await worker.setParameters?.({tessedit_pageseg_mode:3});}catch{}
              const retryLines=String(retry?.data?.text||"").split(/\r?\n/).map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean);
              const retryFiltered=filterText(retryLines);
              if(costRows(retryFiltered)>costRows(filtered)||(!completeDualVatGas(filtered)&&completeDualVatGas(retryFiltered))){
                const tableLine=/^(?:specificatie|omschrijving|aantal\b|prijs\b|bedrag\b|levering\b|teruglevering\b|enkel\b|vaste\b|CO.{0,4}investeringsbijdrage\b|regiotoeslag\b|energiebelasting\b|opslag\b|klimaattransitie\b|vermindering energiebelasting\b|\+?\s*netbeheerkosten\b|[+=]?\s*totaal\b|waarvan btw\b)/i;
                filtered=filterText([...lines.filter(line=>!tableLine.test(String(line||"").trim())),...retryLines]);
              }
            }
          }catch{
            try{await worker.setParameters?.({tessedit_pageseg_mode:3});}catch{}
          }
        }
        const previous=String(pageTexts[index]||"").trim();
        pageTexts[index]=[...new Set([previous,filtered].filter(Boolean))].join("\n---PDF-LAYOUT---\n");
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
