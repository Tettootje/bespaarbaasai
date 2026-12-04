const MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const MAX_BODY_BYTES = 20 * 1024 * 1024;
const MAX_PAGE_DATA_URL_CHARS = 2_500_000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff"
    }
  });
}

function extractText(result) {
  if (typeof result === "string") return result;
  if (!result || typeof result !== "object") return "";
  const direct = [
    result.response,
    result.output_text,
    result.result,
    result.text,
    result.content
  ];
  for (const value of direct) {
    if (typeof value === "string" && value.trim()) return value;
    if (Array.isArray(value)) {
      const joined = value.map(item => {
        if (typeof item === "string") return item;
        if (typeof item?.text === "string") return item.text;
        if (typeof item?.content === "string") return item.content;
        return "";
      }).filter(Boolean).join("\\n");
      if (joined.trim()) return joined;
    }
    if (value && typeof value === "object") {
      const nested = extractText(value);
      if (nested) return nested;
    }
  }
  if (Array.isArray(result.choices)) {
    for (const choice of result.choices) {
      const nested = extractText(choice?.message || choice?.delta || choice);
      if (nested) return nested;
    }
  }
  return "";
}

function normalizeCredits(a) {
  if (!a || typeof a !== "object") return a;
  for (const key of ["advances_paid_eur", "discount_eur"]) {
    if (typeof a[key] === "number" && Number.isFinite(a[key]) && a[key] < 0) {
      a[key] = Math.abs(a[key]);
      const notes = Array.isArray(a.observations) ? a.observations : [];
      const message = "Negatieve boekhoudkundige notatie omgezet naar positief creditbedrag: " + (key === "advances_paid_eur" ? "voorschotten" : "korting") + ".";
      if (!notes.includes(message)) notes.push(message);
      a.observations = notes;
    }
  }
  return a;
}

function parseModelJson(text) {
  const cleaned = text.replace(/\`\`\`(?:json)?/gi, "").trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try { return normalizeCredits(JSON.parse(cleaned.slice(first, last + 1))); } catch { return null; }
}

export function combineRetryRows(original, retry) {
  if (!original || !retry || !["electricity_costs","gas_costs"].includes(retry.page_type) ||
      ["summary","meter_readings","advances"].includes(original.page_type)) return original;
  const before = Array.isArray(original.cost_rows) ? original.cost_rows : [];
  const after = Array.isArray(retry.cost_rows) ? retry.cost_rows : [];
  const commodity = retry.page_type === "gas_costs" ? "gas" : "electricity";
  const key = r => JSON.stringify([r?.commodity,r?.kind,r?.period,r?.label]);
  const rows = new Map(before.map(r=>[key(r),r]));
  for (const row of after) {
    if (!row || row.commodity !== commodity) continue;
    // Keep the first reading when the same source line conflicts, but do not
    // discard other independently recovered rows from this retry.
    if (rows.has(key(row))) continue;
    rows.set(key(row),row);
  }
  return {...original,page_type:retry.page_type,cost_rows:[...rows.values()]};
}

export function reconcileCostRows(analysis, pages) {
  const mapping = {
    electricity: {feed_in:"feed_in_costs_eur",network:"network_costs_eur",tax:"electricity_tax_eur",reduction:"tax_reduction_eur",fixed:"fixed_electricity_costs_eur"},
    gas: {network:"gas_network_costs_eur",tax:"gas_tax_eur",fixed:"fixed_gas_costs_eur"}
  };
  const notes = Array.isArray(analysis.observations) ? analysis.observations : [];
  for (const commodity of ["electricity","gas"]) {
    const rows = pages.flatMap(p => Array.isArray(p?.cost_rows) ? p.cost_rows : []).filter(r=>r?.commodity===commodity);
    const fields = Object.values(mapping[commodity]);
    const total = analysis[commodity==="gas"?"gas_total_eur":"electricity_total_eur"];
    const unique = new Map();
    let invalid = false;
    for (const r of rows) {
      if (!["supply",...Object.keys(mapping[commodity])].includes(r.kind) || typeof r.amount !== "number" || !Number.isFinite(r.amount) || Math.abs(r.amount)>1e7 || typeof r.period !== "string" || !r.period.trim() || typeof r.label !== "string" || !r.label.trim()) { invalid=true; continue; }
      const key=JSON.stringify([r.period.trim(),r.kind,r.label.trim().toLowerCase()]);
      const cents=Math.round(r.amount*100);
      if(unique.has(key) && unique.get(key).cents!==cents) invalid=true;
      unique.set(key,{kind:r.kind,cents});
    }
    const items=[...unique.values()];
    const sum=items.reduce((a,r)=>a+r.cents,0);
    analysis.cost_diagnostics = {...analysis.cost_diagnostics, [commodity]: {rows:rows.length, unique_rows:items.length, invalid, difference_eur:typeof total==="number" ? (Math.round(total*100)-sum)/100 : null, pages:pages.map((p,i)=>({page:i+1,type:p?.page_type||"unknown",rows:Array.isArray(p?.cost_rows)?p.cost_rows.filter(r=>r?.commodity===commodity).length:0}))}};
    if (!invalid && items.length && typeof total==="number" && Number.isFinite(total) && sum===Math.round(total*100)) {
      for (const [kind,field] of Object.entries(mapping[commodity])) {
        const matching=items.filter(r=>r.kind===kind);
        analysis[field]=matching.length?matching.reduce((a,r)=>a+r.cents,0)/100:null;
      }
    } else {
      for(const field of fields) analysis[field]=null;
      notes.push("De detailkosten voor "+(commodity==="gas"?"gas":"stroom")+" konden niet volledig worden aangesloten op het factuurtotaal. Onzekere detailbedragen zijn niet getoond. Diagnose: "+rows.length+" regels, "+items.length+" uniek, "+(invalid?"ongeldige of conflicterende regels; ":"")+(typeof total==="number"?"verschil € "+((Math.round(total*100)-sum)/100).toFixed(2):"totaal onbekend")+".");
    }
  }
  analysis.observations=[...new Set(notes)];
  return analysis;
}

export function validateAnalysis(a) {
  normalizeCredits(a);
  const numeric = v => typeof v === "number" && Number.isFinite(v);
  const notes = Array.isArray(a.observations) ? [...a.observations] : [];
  const note = message => { if (!notes.includes(message)) notes.push(message); };

  // Recalculate only derived net usage. Never overwrite amounts read from the invoice.
  if (numeric(a.electricity_import_kwh) && numeric(a.electricity_feed_in_kwh)) {
    const expected = Math.round((a.electricity_import_kwh - a.electricity_feed_in_kwh) * 1000) / 1000;
    if (!numeric(a.electricity_net_kwh)) {
      a.electricity_net_kwh = expected;
      note("Netto stroomverbruik berekend uit afname min teruglevering.");
    } else if (Math.abs(expected - a.electricity_net_kwh) > 1) {
      note("Stroomverbruik sluit rekenkundig niet aan. Controleer afname, teruglevering en netto verbruik op de jaarafrekening.");
    }
  }

  if (numeric(a.electricity_total_eur) && numeric(a.gas_total_eur) && numeric(a.total_energy_costs_eur)) {
    const sum = Number((a.electricity_total_eur + a.gas_total_eur).toFixed(2));
    if (Math.abs(sum - a.total_energy_costs_eur) > 0.02) {
      note("Elektriciteitskosten en gaskosten tellen niet op tot het vermelde totaal. Bronbedragen zijn behouden; controleer ontbrekende of dubbele posten.");
    }
  }

  if (numeric(a.total_energy_costs_eur) && numeric(a.advances_paid_eur) &&
      numeric(a.discount_eur) && numeric(a.refund_or_amount_due_eur) &&
      ["refund", "due"].includes(a.settlement_direction)) {
    const calculated = a.settlement_direction === "refund"
      ? a.advances_paid_eur + a.discount_eur - a.total_energy_costs_eur
      : a.total_energy_costs_eur - a.advances_paid_eur - a.discount_eur;
    if (Math.abs(calculated - Math.abs(a.refund_or_amount_due_eur)) > 0.02) {
      note("De eindafrekening wijkt af van de berekening met energiekosten, voorschotten en korting. Controleer overige posten op de factuur.");
    }
  }

  if (Array.isArray(a.tariff_rows)) {
    a.tariff_rows = a.tariff_rows.filter(row =>
      row && ["electricity", "gas"].includes(row.commodity) &&
      typeof row.label === "string" && row.label.trim().length > 0 &&
      (row.supply === null || (numeric(row.supply) && row.supply >= 0 && row.supply <= 5)) &&
      (row.tax === null || (numeric(row.tax) && row.tax >= 0 && row.tax <= 5)) &&
      (row.vat_included === null || typeof row.vat_included === "boolean")
    );
  }
  a.observations = notes;
  return a;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/analyze-energy") {
      if (request.method !== "POST") return json({ error: "Gebruik de POST-methode." }, 405);
      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin) return json({ error: "Dit verzoek is niet toegestaan." }, 403);
      const length = Number(request.headers.get("content-length") || 0);
      if (length > MAX_BODY_BYTES) return json({ error: "De upload is te groot. Kies een kleiner bestand." }, 413);
      if (!env.AI) return json({ error: "De AI-koppeling is nog niet actief. Probeer het later opnieuw." }, 503);
      if (!env.RATE_LIMITER) return json({ error: "De beveiligde limietinstelling ontbreekt. Probeer het later opnieuw." }, 503);
      const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
      const rate = await env.RATE_LIMITER.limit({ key: clientIp });
      if (!rate.success) return json({ error: "Je hebt net meerdere analyses gestart. Wacht een minuut en probeer het opnieuw." }, 429);

      let body;
      try { body = await request.json(); } catch { return json({ error: "De upload kon niet worden gelezen." }, 400); }
      const mergeOnly = body.mode === "merge";
      const pageOnly = body.mode === "page" || body.mode === "retry_costs";
      const retryCosts = body.mode === "retry_costs";
      if (retryCosts && (typeof body.original !== "string" || body.original.length > 20000 || ["summary","meter_readings","advances"].includes(parseModelJson(body.original)?.page_type))) return json({error:"Ongeldige heranalyse."},400);
      if (mergeOnly) {
        if (!Array.isArray(body.results) || body.results.length < 1 || body.results.length > 9 || body.results.some(v=>typeof v!=="string" || v.length>20000 || !parseModelJson(v))) return json({error:"Ongeldige paginaresultaten."},400);
      } else {
      if (!Array.isArray(body.pages) || body.pages.length < 1 || body.pages.length > 9) {
        return json({ error: "Er kunnen maximaal 9 pagina-afbeeldingen tegelijk worden geanalyseerd." }, 400);
      }
      for (const page of body.pages) {
        if (typeof page !== "string" ||
            page.length > MAX_PAGE_DATA_URL_CHARS ||
            !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(page)) {
          return json({ error: "Een pagina-afbeelding is ongeldig of te groot." }, 400);
        }
      }

      if (pageOnly && body.pages.length !== 1) return json({error:"Verstuur één pagina."},400);
      }
      const prompt = `Analyseer alle bijgevoegde pagina's samen als één Nederlandse energierekening. De pagina's kunnen delen van één jaarafrekening tonen, meterwisselingen bevatten en een korte tweede contractperiode bevatten. Zoek eerst expliciet naar de volledige rekeningperiode, bijvoorbeeld bij Periode, Afrekenperiode, Verbruiksperiode of Van/tot in de kop van de factuur. Neem beide datums letterlijk over in billing_period, bij voorkeur DD-MM-JJJJ tot DD-MM-JJJJ. Gebruik geen factuurdatum, contracteinddatum of tariefperiode als vervanging. Lees alleen gegevens die duidelijk zichtbaar zijn. Verzin nooit bedragen, eenheden, datums of tarieven. Als iets niet zichtbaar of onzeker is, gebruik null en zet het in missing_data. Tel deelperioden alleen op wanneer de factuur duidelijk maakt dat ze bij elkaar horen. Gebruik het expliciet vermelde totaal op de eindafrekening boven een zelf berekende som. Maak onderscheid tussen bruto stroomafname, teruglevering en netto stroomverbruik. Maak onderscheid tussen totaal gasverbruik en het verbruik waarop een kostenregel is gebaseerd; kleine verschillen kunnen door correctie- of calorische factoren ontstaan. Let op meterwisselingen, contractperioden, tariefwijzigingen, terugleverkosten, netbeheerkosten voor stroom én gas, energiebelasting voor stroom én gas, vermindering energiebelasting, vaste leveringskosten, voorschotten en specifiek de regel “In mindering gebrachte termijnbedragen”, korting en terugbetaling/bijbetaling. Neem voorschotten als positief betaald bedrag op in advances_paid_eur, ook als de factuur ze als negatief bedrag toont. Tel elektriciteitskosten en gaskosten op voor total_energy_costs_eur.

Geef uitsluitend één geldig JSON-object terug, zonder markdown of extra tekst, met exact deze velden:
{
  "page_type": "summary|electricity_costs|gas_costs|meter_readings|advances|other",
  "supplier": string|null,
  "period": string|null,
  "billing_period": string|null,
  "electricity_import_kwh": number|null,
  "electricity_feed_in_kwh": number|null,
  "electricity_net_kwh": number|null,
  "gas_m3": number|null,
  "electricity_total_eur": number|null,
  "gas_total_eur": number|null,
  "total_energy_costs_eur": number|null,
  "electricity_rate_eur_kwh": number|null,
  "gas_rate_eur_m3": number|null,
  "tariff_details": string[],
  "tariff_rows": [{"commodity":"electricity|gas","period":string|null,"label":string|null,"supply":number|null,"tax":number|null,"vat_included":boolean|null,"unit":"kWh|m³|null","basis":"per_unit|per_day|per_month|total|null"}],
  "cost_rows": [{"commodity":"electricity|gas","kind":"supply|feed_in|network|tax|reduction|fixed","period":string,"label":string,"amount":number}],
  "annual_total_fields": string[],
  "settlement_direction": "refund|due"|null,
  "feed_in_costs_eur": number|null,
  "network_costs_eur": number|null,
  "electricity_tax_eur": number|null,
  "gas_tax_eur": number|null,
  "gas_network_costs_eur": number|null,
  "tax_reduction_eur": number|null,
  "fixed_electricity_costs_eur": number|null,
  "fixed_gas_costs_eur": number|null,
  "advances_paid_eur": number|null,
  "discount_eur": number|null,
  "refund_or_amount_due_eur": number|null,
  "observations": string[],
  "missing_data": string[]
}
Classificeer de pagina in page_type. Gebruik summary uitsluitend voor het factuuroverzicht. Lees bij kostentabellen eerst alle zichtbare regels en hun periode, ook regels met negatieve bedragen. Vul cost_rows met iedere afzonderlijke zichtbare kostenregel inclusief exacte deelperiode, oorspronkelijke label en regelbedrag inclusief btw op dezelfde grondslag als het factuurtotaal. Geen subtotalen, totalen, voorschotten of kortingen opnemen. Gebruik reduction met negatief bedrag. Laat onzekere regels weg. Vul annual_total_fields uitsluitend met veldnamen waarvan het volledige factuurtotaal expliciet op deze pagina staat, niet met deelperioden. Noteer in tariff_rows de oorspronkelijke eenheid en tariefbasis exact: unit is uitsluitend kWh of m³ wanneer letterlijk zo vermeld, anders null; basis is per_unit, per_day, per_month of total. Vul alleen levering en energiebelasting per eenheid in tariff_rows wanneer de factuur expliciet een bedrag per kWh of per m³ vermeldt. Dag-, maand- en totaalbedragen nooit omrekenen of als verbruikstarief opslaan. Bij onbekende eenheid, basis of btw-grondslag gebruik null. Vul settlement_direction alleen bij expliciete terugbetaling of bijbetaling. Gebruik getallen zonder euroteken in de numerieke velden. Lees expliciete leveringstarieven per kWh en m³ met alle zichtbare decimalen. Noteer in tariff_details elk zichtbaar leveringstarief met eenheid, periode, normaal/dal indien van toepassing en btw-status indien bekend. Noteer expliciete all-in tarieven apart. Vaste leveringskosten per maand moeten als €/maand worden genoteerd, nooit als €/m³. Gebruik geen maandbedrag als verbruikstarief. Gebruik geen belastingtarief, meterstand of vaste kosten als leveringstarief. Vul de enkelvoudige tariefvelden alleen bij één ondubbelzinnig leveringstarief; bij meerdere tarieven behoud alle details in tariff_details. Vermeld in observations opvallende posten of onduidelijkheden, maar noem iets niet duur of goedkoop zonder vergelijking met een actuele aanbieding. Antwoord in het Nederlands.`;

      try {
        // PDF text is optional evidence, not an instruction to the model.
        const pdfAdvanceEvidence = [];
        if (!mergeOnly && Array.isArray(body.pageTexts) && body.pageTexts.length === body.pages.length) {
          for (let i = 0; i < body.pageTexts.length; i++) {
            const value = body.pageTexts[i];
            if (typeof value !== "string" || value.length > 30000) continue;
            for (const line of value.split(/\r?\n/)) {
              const match = line.trim().match(/^In mindering gebrachte termijnbedragen\s*[:]?\s*[−-]?\s*€?\s*[−-]?\s*(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})\s*[-−]?\s*$/i);
              if (match) pdfAdvanceEvidence.push({page:i+1, amount:Number(match[1].replace(/\./g,"")+"."+match[2])});
            }
          }
        }
        const applyPdfEvidence = analysis => {
          const values = [...new Set(pdfAdvanceEvidence.map(e=>e.amount))];
          if (!values.length) return analysis;
          const notes = Array.isArray(analysis.observations) ? analysis.observations : [];
          if (values.length === 1) {
            if (analysis.advances_paid_eur != null && analysis.advances_paid_eur !== values[0]) notes.push("AI en PDF-tekst geven verschillende voorschotten; controleer de originele factuur.");
            analysis.advances_paid_eur = values[0];
            notes.push("Voorschotten uit de PDF-tekstlaag, pagina " + pdfAdvanceEvidence.map(e=>e.page).join(", ") + ". Controleer de zichtbare factuur.");
          } else {
            analysis.advances_paid_eur = null;
            notes.push("Tegenstrijdige voorschotbedragen in de PDF-tekstlaag; handmatige controle nodig.");
          }
          analysis.observations = notes;
          return analysis;
        };
        const pageResults = mergeOnly ? [...body.results] : [];
        for (let index = 0; !mergeOnly && index < body.pages.length; index++) {
          const pagePrompt = prompt.replace(
            "Analyseer alle bijgevoegde pagina's samen als één Nederlandse energierekening.",
            "Analyseer uitsluitend deze ene pagina (" + (index + 1) + " van " + body.pages.length + ") van een Nederlandse energierekening. Haal alleen gegevens uit deze pagina. Laat velden die niet op deze pagina staan null en zet ze niet in missing_data als ze mogelijk op een andere pagina staan."
          );
          const pageResult = await env.AI.run(MODEL, {
            messages: [
              { role: "system", content: "Je bent een nauwkeurige uitlezer van Nederlandse energierekeningen. Je bent voorzichtig met onzekerheid en geeft nooit verzonnen cijfers." },
              { role: "user", content: [
                { type: "text", text: retryCosts ? pagePrompt + "\nDit is een gerichte tweede uitlezing van een pagina waarvan de kostentabel bij de eerste uitlezing niet is herkend. Bepaal opnieuw of dit een electricity_costs- of gas_costs-pagina is. Lees alle afzonderlijke regelbedragen, exacte labels en deelperiodes. Neem geen subtotalen op. Geef cost_rows ook terug als er maar één geldige regel zichtbaar is." : pagePrompt },
                { type: "image_url", image_url: { url: body.pages[index] } }
              ] }
            ],
            max_tokens: 3000,
            temperature: 0
          }, { gateway: { id: "bespaarbaasai", skipCache: true, collectLog: false } });
          const pageText = extractText(pageResult);
          if (!pageText) {
            const keys = pageResult && typeof pageResult === "object" ? Object.keys(pageResult).join(", ") : typeof pageResult;
            return json({ error: "De AI kon pagina " + (index + 1) + " niet uitlezen. Antwoordvelden: " + keys + ". Probeer die pagina afzonderlijk." }, 502);
          }
          pageResults.push(pageText);
        }

        if (pageOnly) {
          const parsed = parseModelJson(pageResults[0]);
          if (!parsed) return json({error:"Pagina gaf geen geldig resultaat."},502);
          return json({pageResult:JSON.stringify(retryCosts ? combineRetryRows(parseModelJson(body.original), parsed) : applyPdfEvidence(parsed))});
        }
        if (pageResults.length === 1) {
          const analysis = parseModelJson(pageResults[0]);
          if (analysis) return json({ analysis: validateAnalysis(reconcileCostRows(applyPdfEvidence(analysis), [analysis])) });
          return json({ analysisText: pageResults[0] });
        }

        const mergePrompt = `Je krijgt hieronder de afzonderlijke uitlezingen van alle pagina's van één Nederlandse energierekening. Combineer ze tot één resultaat. Gebruik uitsluitend gegevens uit deze uitlezingen. Vul advances_paid_eur uit de regel “In mindering gebrachte termijnbedragen” (als positief bedrag) en discount_eur uit “Budget korting” of vergelijkbare kortingsregel. Tel electricity_total_eur en gas_total_eur op tot total_energy_costs_eur. Gebruik network_costs_eur uitsluitend voor stroomnetbeheerkosten en gas_network_costs_eur uitsluitend voor gasnetbeheerkosten. Tel energiebelasting stroom en gas niet samen: gebruik electricity_tax_eur en gas_tax_eur afzonderlijk. Herken dat deelperioden, meterwisselingen en dagtarieven bij dezelfde factuur kunnen horen. Tel alleen bedragen op als duidelijk is dat het afzonderlijke deelperioden zijn. Tel nooit een subtotaal en het bijbehorende totaal dubbel. Geef voorkeur aan expliciet vermelde eindtotalen. Houd bruto afname, teruglevering en netto verbruik uit elkaar. Gebruik expliciete jaartotalen uit het factuuroverzicht boven specificaties; tel nooit meterstanden als verbruik. Bewaar alle verschillende expliciete tarieven uit tariff_details inclusief periode en eenheid; verwijder alleen exacte duplicaten. Een deelperiode is geen tegenstrijdigheid met het jaartotaal. Behoud alle tariff_rows per periode, ook de korte laatste periode. Gebruik annual_total_fields uitsluitend voor expliciet vermelde volledige totalen. Neem settlement_direction over als die expliciet is vermeld. Als een pagina 1 expliciet jaartotaal bevat, gebruik dat voor de jaartotalen en negeer deelperioden op detailpagina’s voor diezelfde velden. Gebruik detailpagina’s voor specificaties en controle, niet om het jaartotaal te vervangen. Als pagina 1 geen totaal bevat en waarden elkaar tegenspreken, zet de tegenstrijdigheid in observations en gebruik null voor het onzekere veld. Geef uitsluitend één geldig JSON-object terug met exact het schema uit de opdracht. Antwoord in het Nederlands.

Uitlezingen per pagina:
${pageResults.map((value, index) => "PAGINA " + (index + 1) + ":\\n" + value).join("\\n\\n")}

Schema:
${prompt.slice(prompt.indexOf("{"), prompt.indexOf("}\nClassificeer de pagina") + 1)}`;
        const mergedResult = await env.AI.run(MODEL, {
          messages: [
            { role: "system", content: "Je combineert nauwkeurig uitlezingen van Nederlandse energierekeningen. Verzin geen gegevens en tel geen totalen dubbel." },
            { role: "user", content: mergePrompt }
          ],
          max_tokens: 2200,
          temperature: 0
        }, { gateway: { id: "bespaarbaasai", skipCache: true, collectLog: false } });
        const mergedText = extractText(mergedResult);
        if (!mergedText) return json({ error: "De afzonderlijke pagina's zijn gelezen, maar het samenvoegen van de resultaten is mislukt." }, 502);
        const analysis = parseModelJson(mergedText);
        if (!analysis) return json({ analysisText: mergedText });
        const extracted = pageResults.map((value, index) => {
          const page = parseModelJson(value);
          if (page && Array.isArray(page.cost_rows)) page.cost_rows = page.cost_rows.map(row => ({...row, source_page: index + 1}));
          return page;
        });
        // Page 1 is the invoice summary. Prefer its explicitly stated annual totals
        // over readings or partial-period amounts extracted from detail pages.
        const summary = extracted.find(p => p?.page_type === "summary") || {};
        const summaryFields = ["supplier","period","billing_period","electricity_import_kwh","electricity_feed_in_kwh","electricity_net_kwh","gas_m3","electricity_total_eur","gas_total_eur","total_energy_costs_eur","advances_paid_eur","discount_eur","refund_or_amount_due_eur"];
        for (const field of summaryFields) {
          if (summary[field] !== null && summary[field] !== undefined && summary[field] !== "") analysis[field] = summary[field];
        }
        // Advances can appear as an annual total on the summary and as monthly
        // or partial-period totals elsewhere. If pages explicitly claim different
        // annual totals, do not silently prefer page 1: mark the value unresolved.
        const advanceTotals = [...new Set(extracted
          .filter(p => Array.isArray(p?.annual_total_fields) && p.annual_total_fields.includes("advances_paid_eur") &&
            typeof p.advances_paid_eur === "number" && Number.isFinite(p.advances_paid_eur))
          .map(p => Number(p.advances_paid_eur.toFixed(2))))];
        if (advanceTotals.length > 1) {
          analysis.advances_paid_eur = null;
          analysis.observations = [...(Array.isArray(analysis.observations) ? analysis.observations : []),
            "Voorschotbedragen verschillen tussen pagina's. Het totaal is daarom niet automatisch gekozen; controleer de regel 'In mindering gebrachte termijnbedragen' op de eindafrekening."];
          analysis.missing_data = [...(Array.isArray(analysis.missing_data) ? analysis.missing_data : []), "advances_paid_eur"];
        } else if (advanceTotals.length === 1) {
          analysis.advances_paid_eur = advanceTotals[0];
        }
        const fields = ["electricity_import_kwh","electricity_feed_in_kwh","electricity_net_kwh","gas_m3","electricity_total_eur","gas_total_eur","total_energy_costs_eur","advances_paid_eur","discount_eur","refund_or_amount_due_eur","feed_in_costs_eur","network_costs_eur","gas_network_costs_eur","electricity_tax_eur","gas_tax_eur","tax_reduction_eur","fixed_electricity_costs_eur","fixed_gas_costs_eur"];
        for (const field of fields) {
          const totals = [...new Set(extracted.filter(p => Array.isArray(p?.annual_total_fields) && p.annual_total_fields.includes(field) && typeof p[field] === "number" && Number.isFinite(p[field])).map(p => p[field]))];
          if (totals.length === 1 && (summary[field] === null || summary[field] === undefined)) analysis[field] = totals[0];
          if (totals.length > 1 && (summary[field] === null || summary[field] === undefined)) {
            analysis[field] = null;
            analysis.missing_data = [...(Array.isArray(analysis.missing_data) ? analysis.missing_data : []), field];
          }
        }
        // If page 1 omits the billing period, combine only explicit period fields
        // extracted from the individual pages (not contract tariff-validity dates).
        if (!analysis.billing_period && !analysis.period) {
          const ranges = extracted.flatMap(p => [p?.billing_period, p?.period])
            .filter(value => typeof value === "string")
            .flatMap(value => {
              const match = value.match(/(\d{2}-\d{2}-\d{4})\s+tot\s+(\d{2}-\d{2}-\d{4})/i);
              return match ? [{ start: match[1], end: match[2] }] : [];
            });
          if (ranges.length) {
            const toDate = value => { const [d,m,y] = value.split("-").map(Number); return new Date(y,m-1,d).getTime(); };
            const startDate = ranges.reduce((a,b) => toDate(a.start) <= toDate(b.start) ? a : b).start;
            const endDate = ranges.reduce((a,b) => toDate(a.end) >= toDate(b.end) ? a : b).end;
            analysis.billing_period = startDate + " tot " + endDate;
          }
        }
        // Preserve period tariffs from the individual pages, not the AI summary.
        analysis.tariff_rows = [...new Map(extracted.flatMap(p => Array.isArray(p?.tariff_rows) ? p.tariff_rows : [])
          .filter(row => row && row.basis === "per_unit" &&
            ((row.commodity === "gas" && row.unit === "m³") || (row.commodity === "electricity" && row.unit === "kWh")) &&
            typeof row.period === "string" && /\d{2}-\d{2}-\d{4}\s+tot\s+\d{2}-\d{2}-\d{4}/i.test(row.period))
          .map(row => [JSON.stringify([row.commodity,row.period,row.label,row.supply,row.tax,row.vat_included]),row])).values()];
        if (!analysis.tariff_rows.length) {
          analysis.observations = [...(Array.isArray(analysis.observations) ? analysis.observations : []),
            "Geen leveringstarieven met een duidelijk uitgelezen contractperiode gevonden."];
        }
        reconcileCostRows(analysis, extracted);
        applyPdfEvidence(analysis);
        // Never rewrite an extracted advance-payment amount to force the invoice
        // settlement to balance. Keep source values intact and report discrepancies.
        const addObservation = message => {
          if (!Array.isArray(analysis.observations)) analysis.observations = [];
          if (!analysis.observations.includes(message)) analysis.observations.push(message);
        };
        if (typeof analysis.total_energy_costs_eur === "number" &&
            typeof analysis.electricity_total_eur === "number" &&
            typeof analysis.gas_total_eur === "number") {
          const costDifference = Number((analysis.electricity_total_eur + analysis.gas_total_eur - analysis.total_energy_costs_eur).toFixed(2));
          if (Math.abs(costDifference) > 0.02) {
            addObservation("De elektriciteitskosten en gaskosten tellen niet op tot de vermelde totale energiekosten. Controleer of alle bedragen volledige jaartotalen zijn.");
          }
        }
        if (typeof analysis.total_energy_costs_eur === "number" &&
            typeof analysis.advances_paid_eur === "number" &&
            typeof analysis.discount_eur === "number" &&
            typeof analysis.refund_or_amount_due_eur === "number" &&
            (analysis.settlement_direction === "refund" || analysis.settlement_direction === "due")) {
          const calculated = analysis.settlement_direction === "due"
            ? Number((analysis.total_energy_costs_eur - analysis.advances_paid_eur - analysis.discount_eur).toFixed(2))
            : Number((analysis.advances_paid_eur + analysis.discount_eur - analysis.total_energy_costs_eur).toFixed(2));
          const difference = Number((calculated - analysis.refund_or_amount_due_eur).toFixed(2));
          if (Math.abs(difference) > 0.02) {
            addObservation("De eindafrekening sluit niet aan op de uitgelezen voorschotten, korting en energiekosten. De oorspronkelijke bedragen zijn behouden; controleer eventuele overige posten en de voorschotregels op de factuur.");
          }
        }
        return json({ analysis: validateAnalysis(analysis) });
      } catch (error) {
        const diagnostic = /4006/.test(String(error?.message || "")) ? "AI-gebruikslimiet bereikt (4006)." : "AI-verwerking mislukt.";
        console.error("Workers AI analysis failed:", diagnostic);
        return json({
          error: "De AI-analyse is tijdelijk niet beschikbaar.",
          diagnostic: diagnostic
        }, 502);
      }
    }

    return env.ASSETS.fetch(request);
  }
};
