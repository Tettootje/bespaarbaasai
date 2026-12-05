// Shared semantic classification; no supplier identity required.
export function classifyInvoiceCost(row, commodity) {
    const label = String(row?.label || "").normalize("NFKC").toLowerCase().replace(/\s+/g," ").trim();
    if (/^(gasverbruik|stroomverbruik|meterstand(?:en)?|afname|teruglevering)(?:\s|$)/.test(label)&&!/^teruglevering\s+kosten\b/.test(label)) return null;
    if (/prijsplafond|welkomstbonus|welkomstkorting|termijnbedrag|voorschot|^subtotaal|^totaal\b|^btw\b/i.test(label)) return null;
    if (/vermindering|heffingskorting|belastingvermindering|teruggave energiebelasting/.test(label)) return commodity === "electricity" && typeof row.amount === "number" && row.amount <= 0 ? "reduction" : null;
    // Classify only invoice cost labels. A feed-in reimbursement is income,
    // not a cost, and must never be added to feed_in_costs_eur.
    if (/terugleververgoeding|vergoeding\s+(?:voor\s+)?teruglever/.test(label)) return commodity==="electricity" && typeof row.amount==="number" && row.amount<=0 ? "feed_in_credit" : null;
    if (/terugleverkosten|terugleveringskosten|kosten\s+teruglevering|teruglevering\s+kosten/.test(label)) return commodity==="electricity" ? "feed_in" : null;
    if (/netbeheer|netwerkkosten|netwerk\s+tarief|netwerktarief|aansluitkosten|capaciteitstarief|distributiesysteembeheer|transportkosten|transporttarief|systeembeheerkosten/.test(label)) return "network";
    if (/energiebelasting|overheidsheffing|belasting/.test(label)) return "tax";
    if (/vaste leveringskosten|vaste vergoeding leverancier|abonnementskosten levering|vastrecht|vaste kosten|vast bedrag levering/.test(label)) return "fixed";
    if (/beursprijs|inkoopvergoeding|leveringstarief|leveringskosten|levering stroom|levering elektriciteit|levering gas|normaal.*tarief|enkel.*tarief|daltarief|gastarief|stroomtarief/.test(label)) return "supply";
    const allowed = commodity==="gas" ? ["supply","network","tax","fixed"] : ["supply","feed_in","network","tax","reduction","fixed"];
    return allowed.includes(row?.kind) ? row.kind : null;
  }
