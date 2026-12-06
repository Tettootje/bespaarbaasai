// Read signed amounts consistently, including invoice-style trailing minus signs.
function readMoneyColumns(line,precision=6){
 const pattern=/(?:([-−])\s*)?(?:€|EUR)\s*([-−])?\s*(\d[\d.]*,\d{2,6})(?!\d)(?:\s*([-−])(?!\s*(?:€|EUR)))?/gi;
 const values=[];
 for(const m of line.matchAll(pattern)){
  if(m[3].split(",")[1].length>precision)continue;
  const signs=[m[1],m[2],m[4]].filter(Boolean).length;
  if(signs>1)return [];
  values.push(Number(m[3].replace(/\./g,"").replace(",","."))*(signs?-1:1));
 }
 return values;
}
export function needsGasOcr(value){
 const layouts=String(value||"").split("\n---PDF-LAYOUT---\n");
 const candidates=layouts.filter(t=>/(?:^|\n)\s*=?\s*Totaal gas\b/im.test(t)&&/omschrijving|enkel|regiotoeslag/i.test(t));
 return candidates.length>0&&!candidates.some(completeDualVatGas);
}
export function completeDualVatGas(value){
 const lines=String(value||"").split(/\r?\n/);
 const money=l=>readMoneyColumns(l).length;
 return /bedrag\s+incl/i.test(value)&&lines.some(l=>/^\s*Enkel\b/i.test(l))&&lines.filter(l=>/^\s*Enkel\b/i.test(l)).every(l=>money(l)===4)&&lines.some(l=>/^\s*[=]?\s*Totaal gas\b/i.test(l)&&money(l)===2)&&lines.filter(l=>/^\s*(?:Vaste leveringskosten|CO.{0,4}investeringsbijdrage|Regiotoeslag|Energiebelasting|[+]?\s*Netbeheerkosten)\b/i.test(l)).every(l=>money(l)===4);
}
// Only retry electricity tables that explicitly advertise both VAT columns.
export function needsElectricityOcr(value){
 const layouts=String(value||"").split("\n---PDF-LAYOUT---\n");
 const candidates=layouts.filter(t=>/(?:^|\n)\s*=?\s*Totaal (?:elektriciteit|stroom)\b/im.test(t)&&/prijs\s*excl\.?\s*btw.*prijs\s*incl\.?\s*btw.*bedrag\s*excl\.?\s*btw.*bedrag\s*incl\.?\s*btw/i.test(t));
 return candidates.length>0&&!candidates.some(completeDualVatElectricity);
}
// Meter readings are evidence, not dual-VAT cost rows.
function isElectricityMeterRow(line){
 return /^\s*(?:Normaal|Dal|Laag|Enkel)(?:\s*\(teruglevering\))?\s+[\d.,]+\s+[\d.,]+\s+[-−]?[\d.,]+\s*kWh\s*$/i.test(line);
}
export function completeDualVatElectricity(t){
  if(!/prijs\s*excl\.?\s*btw.*prijs\s*incl\.?\s*btw.*bedrag\s*excl\.?\s*btw.*bedrag\s*incl\.?\s*btw/i.test(t))return false;
  const lines=t.split(/\r?\n/);
  const money=l=>readMoneyColumns(l).length;
  const rows=lines.filter(l=>!isElectricityMeterRow(l)&&/^\s*(?:Enkel|Normaal|Dal|Laag|Vaste leveringskosten|Energiebelasting|Vermindering energiebelasting|Terugleverkosten|Vaste terugleverings?kosten|\+?\s*Netbeheerkosten)\b/i.test(l));
  return rows.length>0&&rows.some(l=>/^\s*(?:Enkel|Normaal|Dal|Laag)\b/i.test(l))&&rows.every(l=>money(l)===4)&&lines.some(l=>/^\s*=?\s*Totaal (?:elektriciteit|stroom)\b/i.test(l)&&money(l)===2);
}
// Compare recognized row labels and their multiplicity before replacing a table.
function preservesCostRows(original,retry){
 const counts=value=>{
  const result=new Map();
  for(const line of String(value||"").split(/\r?\n/)){
   if(isElectricityMeterRow(line))continue;
   const m=line.trim().match(/^(Enkel|Normaal|Dal|Laag|CO.{0,4}investeringsbijdrage|Regiotoeslag|Opslag Duurzame Energie|Vaste leveringskosten|Energiebelasting|Vermindering energiebelasting|Terugleverkosten|Vaste terugleverings?kosten|\+?\s*Netbeheerkosten)\b/i);
   if(m){const key=m[1].toLowerCase().replace(/^\+\s*/,"");result.set(key,(result.get(key)||0)+1);}
  }
  return result;
 };
 const before=counts(original),after=counts(retry);
 return [...before].every(([key,count])=>(after.get(key)||0)>=count);
}
// Compare explicit totals without assuming which VAT column a single amount represents.
function preservesRecognizedTotals(original,retry){
 const read=value=>{
  const result=new Map();
  for(const line of String(value||"").split(/\r?\n/)){
   const m=line.match(/^\s*=?\s*Totaal\s+(gas|elektriciteit|stroom)\b/i);
   if(!m)continue;
   const key=m[1].toLowerCase()==="gas"?"gas":"electricity";
   const amounts=readMoneyColumns(line,2).map(x=>Math.round(x*100));
   if(amounts.length){if(!result.has(key))result.set(key,[]);result.get(key).push(amounts);}
  }
  return result;
 };
 const before=read(original),after=read(retry);
 return [...before].every(([key,rows])=>rows.every(amounts=>(after.get(key)||[]).some(candidate=>amounts.length===1?candidate.includes(amounts[0]):candidate.length===amounts.length&&amounts.every((v,i)=>candidate[i]===v))));
}
// A complete row has four monetary columns. Preserve its exact values on retry.
function preservesCompleteCostAmounts(original,retry){
 const read=value=>{
  const result=new Map();
  for(const line of String(value||"").split(/\r?\n/)){
   const m=line.trim().match(/^(Enkel|Normaal|Dal|Laag|CO.{0,4}investeringsbijdrage|Regiotoeslag|Opslag Duurzame Energie|Vaste leveringskosten|Energiebelasting|Vermindering energiebelasting|Terugleverkosten|Vaste terugleverings?kosten|\+?\s*Netbeheerkosten)\b/i);
   if(!m)continue;
   const amounts=readMoneyColumns(line);
   if(amounts.length!==4)continue;
   const key=m[1].toLowerCase().replace(/^\+\s*/,"");
   const signature=JSON.stringify([key,amounts]);
   result.set(signature,(result.get(signature)||0)+1);
  }
  return result;
 };
 const before=read(original),after=read(retry);
 return [...before].every(([key,count])=>(after.get(key)||0)>=count);
}
export function needsInvoiceOcr(value){
 return !String(value||"").trim()||needsGasOcr(value)||needsElectricityOcr(value);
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
  const missing=pages.map((_,i)=>i).filter(i=>needsInvoiceOcr(pageTexts[i]));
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
        const costRows=value=>String(value||"").split(/\r?\n/).filter(line=>!isElectricityMeterRow(line)&&/^(?:Enkel\b|Normaal\b|Dal\b|Laag\b|Vaste (?:leverings|terugleverings)?kosten\b|CO.{0,4}investeringsbijdrage\b|Regiotoeslag\b|Energiebelasting\b|Opslag Duurzame Energie\b|Vermindering energiebelasting\b|\+?\s*Netbeheerkosten\b)/i.test(line.trim())).length;
        if(typeof cropForRetry==="function"&&/specificatie|omschrijving/i.test(filtered)&&/totaal\s+(?:gas|elektriciteit|stroom)/i.test(filtered)&&(costRows(filtered)<5||(/levering\s+gas/i.test(filtered)&&!completeDualVatGas(filtered))||needsElectricityOcr(filtered))){
          try{
            const cropped=await cropForRetry(pages[index]);
            if(cropped){
              try{await worker.setParameters?.({tessedit_pageseg_mode:4});}catch{}
              const retry=await worker.recognize(cropped);
              try{await worker.setParameters?.({tessedit_pageseg_mode:3});}catch{}
              const retryLines=String(retry?.data?.text||"").split(/\r?\n/).map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean);
              const retryFiltered=filterText(retryLines);
              if(preservesCompleteCostAmounts(filtered,retryFiltered)&&preservesRecognizedTotals(filtered,retryFiltered)&&preservesCostRows(filtered,retryFiltered)&&((!needsElectricityOcr(filtered)&&costRows(retryFiltered)>costRows(filtered))||(!needsElectricityOcr(filtered)&&!completeDualVatGas(filtered)&&completeDualVatGas(retryFiltered))||(needsElectricityOcr(filtered)&&completeDualVatElectricity(retryFiltered)))){
                const tableLine=/^(?:specificatie|omschrijving|aantal\b|prijs\b|bedrag\b|levering\b|teruglevering\b|enkel\b|normaal\b|dal\b|laag\b|terugleverkosten\b|vaste\b|CO.{0,4}investeringsbijdrage\b|regiotoeslag\b|energiebelasting\b|opslag\b|klimaattransitie\b|vermindering energiebelasting\b|\+?\s*netbeheerkosten\b|[+=]?\s*totaal\b|waarvan btw\b)/i;
                const originalMeters=lines.filter(isElectricityMeterRow);
                const preserved=lines.filter(line=>isElectricityMeterRow(line)||!tableLine.test(String(line||"").trim()));
                // Keep the full-page meter evidence; a crop must not duplicate or replace it.
                filtered=filterText([...preserved,...retryLines.filter(line=>!isElectricityMeterRow(line)||!originalMeters.length)]);
              }
            }
          }catch{
            try{await worker.setParameters?.({tessedit_pageseg_mode:3});}catch{}
          }
        }
        const previous=String(pageTexts[index]||"").trim();
        pageTexts[index]=[...new Set([previous,filtered].filter(Boolean))].join("\n---PDF-LAYOUT---\n");
        if(typeof filtered==="string"&&filtered.trim())success++;else failed++;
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
