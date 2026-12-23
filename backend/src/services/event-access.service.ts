import { StandModel } from '@/models/stand.model';
import { getScopeAssignments } from '@/services/authorization-scope.service';

export type EventAccess = {
    /** true se l'utente ha il ruolo `platform-admin` (slug esplicito). */
    isPlatform: boolean;
    /** eventId dei ruoli di scope event. */
    fromEventRoles: string[];
    /** eventId derivati dagli stand su cui l'utente ha un ruolo. */
    fromStandRoles: string[];
    /** true se l'utente ha almeno un ruolo di scope event. */
    hasEventRole: boolean;
};

/**
 * Quali eventi "vede" un utente nel pannello di gestione.
 *
 * Un event-admin (o qualunque ruolo di scope event) vede SOLO gli eventi su cui
 * ha ruoli: chi non ha ruoli su un evento non deve vederselo elencato da
 * nessuna parte. Solo `platform-admin` (slug esplicito, non qualunque ruolo di
 * scope platform come writer/blog-admin) vede tutto. Le assegnazioni scadute,
 * future o con ruolo disattivato non contano.
 */
export async function getEventAccess(userId: string): Promise<EventAccess> {
    const assignments = await getScopeAssignments(userId);

    const isPlatform = assignments.some((a) => a.slug === 'platform-admin');

    const fromEventRoles = [...new Set(
        assignments
            .filter((a) => a.scope === 'event' && a.eventId)
            .map((a) => a.eventId!)
    )];

    const standIds = [...new Set(
        assignments
            .filter((a) => a.scope === 'stand' && a.standId)
            .map((a) => a.standId!)
    )];

    let fromStandRoles: string[] = [];
    if (standIds.length > 0) {
        const stands = await StandModel.find({ _id: { $in: standIds } }).select('eventIds');
        fromStandRoles = [...new Set(stands.flatMap((s) => (s.eventIds ?? []).map((id) => id.toString())))];
    }

    return {
        isPlatform,
        fromEventRoles,
        fromStandRoles,
        hasEventRole: fromEventRoles.length > 0
    };
}

/** Tutti gli eventId visibili all'utente (unione ruoli evento + ruoli stand). */
export async function getAccessibleEventIds(userId: string): Promise<string[]> {
    const access = await getEventAccess(userId);
    if (access.isPlatform) return [];
    return [...new Set([...access.fromEventRoles, ...access.fromStandRoles])];
}
