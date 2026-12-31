const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isDateOnly(raw: string | undefined): boolean {
    return raw !== undefined && DATE_ONLY_RE.test(raw);
}

export type DateWindow = { from: Date; to: Date };

/**
 * Fine giornata (23:59:59.999) in UTC. Usa `setUTCHours` e non `setHours`:
 * i documenti sono in UTC e Render gira in UTC, mentre su una macchina in
 * Europe/Rome le 23:59 locali sarebbero le 21:59:59Z e taglierebbero fuori
 * gli ordini dell'ultima serata (es. 22:30 UTC = 00:30 locali).
 */
export function endOfUtcDay(date: Date): Date {
    const d = new Date(date.getTime());
    d.setUTCHours(23, 59, 59, 999);
    return d;
}

/**
 * Istante di chiusura di un evento. Un `endDate` a mezzanotte UTC esatta
 * arriva da `<input type="date">` (inizio dell'ultimo giorno, non ora di
 * chiusura): la chiusura e' la fine di quel giorno UTC. Un `endDate` con
 * orario esplicito non-mezzanotte viene rispettato cosi' com'e'.
 */
export function eventCloseBoundary(endDate: Date): Date {
    const atUtcMidnight =
        endDate.getUTCHours() === 0 &&
        endDate.getUTCMinutes() === 0 &&
        endDate.getUTCSeconds() === 0 &&
        endDate.getUTCMilliseconds() === 0;
    return atUtcMidnight ? endOfUtcDay(endDate) : new Date(endDate.getTime());
}

/**
 * Finestra temporale di default = periodo dell'evento, con `from`/`to` come
 * override. `from` assente usa `event.startDate` cosi' com'e'; un `to`
 * "date-only" (o assente) viene portato a fine giornata UTC, altrimenti un
 * report senza `to` escluderebbe gli ordini del giorno stesso.
 *
 * Estratto da `getVisitorEstimate` perché ora serve anche alle analisi: due
 * copie di questa logica divergono (una con un fix, l'altra no) e i due report
 * devono concordare sullo stesso periodo.
 */
export function resolveDateWindow(
    event: { startDate: Date; endDate: Date },
    fromRaw: string | undefined,
    toRaw: string | undefined
): DateWindow {
    const parsedFrom = fromRaw && !Number.isNaN(new Date(fromRaw).getTime()) ? new Date(fromRaw) : null;
    const parsedTo = toRaw && !Number.isNaN(new Date(toRaw).getTime()) ? new Date(toRaw) : null;

    const from: Date = parsedFrom ?? (event.startDate ? new Date(event.startDate) : new Date(0));
    const toBase: Date = parsedTo ?? new Date(event.endDate.getTime());
    const to: Date = !parsedTo || isDateOnly(toRaw) ? endOfUtcDay(toBase) : toBase;

    return { from, to };
}

export { isDateOnly };
