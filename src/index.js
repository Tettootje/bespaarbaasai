const MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_PAGE_DATA_URL_CHARS = 3_000_000;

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
  if (typeof result?.response === "string") return result.response;
  if (typeof result?.result === "string") return result.result;
  if (typeof result?.output_text === "string") return result.output_text;
  return "";
}

function parseModelJson(text) {
  const cleaned = text.replace(/\`\`\`(?:json)?/gi, "").trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try { return JSON.parse(cleaned.slice(first, last + 1)); } catch { return null; }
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
      if (!Array.isArray(body.pages) || body.pages.length < 1 || body.pages.length > 3) {
        return json({ error: "Er kunnen maximaal 3 pagina-afbeeldingen tegelijk worden geanalyseerd." }, 400);
      }
      for (const page of body.pages) {
        if (typeof page !== "string" ||
            page.length > MAX_PAGE_DATA_URL_CHARS ||
            !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(page)) {
          return json({ error: "Een pagina-afbeelding is ongeldig of te groot." }, 400);
        }
      }

      const prompt = `Analyseer de bijgevoegde pagina('s) van een Nederlandse energierekening. Lees alleen gegevens die duidelijk zichtbaar zijn. Verzin nooit bedragen, eenheden, datums of tarieven. Als iets niet zichtbaar of onzeker is, gebruik null en zet het in missing_data. Maak onderscheid tussen maandbedrag, jaarbedrag, termijnbedrag en totaalbedrag. Let op stroom, gas, vaste leveringskosten, netbeheerkosten, belastingen, teruglevering en terugleverkosten.

Geef uitsluitend één geldig JSON-object terug, zonder markdown of extra tekst, met exact deze velden:
{
  "supplier": string|null,
  "period": string|null,
  "total_eur": number|null,
  "monthly_advance_eur": number|null,
  "electricity_kwh": number|null,
  "electricity_rate_eur_kwh": number|null,
  "gas_m3": number|null,
  "gas_rate_eur_m3": number|null,
  "fixed_costs_eur": number|null,
  "feed_in_kwh": number|null,
  "feed_in_costs_eur": number|null,
  "observations": string[],
  "missing_data": string[]
}
Gebruik getallen zonder euroteken in de numerieke velden. Als een tarief uit meerdere componenten bestaat, geef dan alleen een duidelijk expliciet leveringstarief weer. Vermeld in observations opvallende posten of onduidelijkheden, maar noem iets niet duur of goedkoop zonder vergelijking met een actuele aanbieding. Antwoord in het Nederlands.`;

      const content = [{ type: "text", text: prompt }];
      for (const page of body.pages) content.push({ type: "image_url", image_url: { url: page } });

      try {
        const result = await env.AI.run(MODEL, {
          messages: [
            { role: "system", content: "Je bent een nauwkeurige uitlezer van Nederlandse energierekeningen. Je bent voorzichtig met onzekerheid en geeft nooit verzonnen cijfers." },
            { role: "user", content }
          ],
          max_tokens: 1400,
          temperature: 0.1
        });
        const text = extractText(result);
        if (!text) return json({ error: "De AI gaf geen leesbaar resultaat terug. Probeer een scherpere foto of PDF." }, 502);
        const analysis = parseModelJson(text);
        if (!analysis) return json({ analysisText: text });
        return json({ analysis });
      } catch (error) {
        return json({ error: "De AI-analyse is tijdelijk niet beschikbaar. Probeer het later opnieuw." }, 502);
      }
    }

    return env.ASSETS.fetch(request);
  }
};
