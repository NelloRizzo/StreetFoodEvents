import type { NextFunction, Request, Response } from 'express';
import { Types } from 'mongoose';

import { RoleModel } from '@/models/role.model';
import {
    getScopeAssignments,
    getStandEventIds,
    type ScopeAssignment
} from '@/services/authorization-scope.service';

type RoleInput = string | string[];

type HasRoleOptions = {
    eventParam?: string;
    standParam?: string;
};

/**
 * Gate "almeno un ruolo attivo assegnato" (SEC-21 D4): usato sulle scritture
 * upload condivise da piu' strumenti admin, dove non esiste un evento nello
 * path e non ha senso scegliere uno slug specifico.
 *
 * GOTCHA: non basta contare le righe in UserRole: una riga puo' avere `roleId`
 * disattivato/cancellato o una finestra startsAt/endsAt non valida. Si usa la
 * stessa fonte unica di verifica delle assegnazioni correnti degli altri guard.
 */
export function hasAnyActiveRole() {
    return async function hasAnyActiveRoleMiddleware(
        req: Request,
        res: Response,
        next: NextFunction
    ) {
        if (!req.user) {
            return res.status(401).json({ message: 'Authentication required' });
        }

        /* `findOne` qui sarebbe sbagliato: se la prima assegnazione ha il ruolo
         * disattivato ma la seconda e' attiva, l'utente DEVE passare. */
        const assignments = await getScopeAssignments(req.user.id);

        if (assignments.length === 0) {
            return res.status(403).json({ message: 'Insufficient role' });
        }

        return next();
    };
}

/**
 * SEC-22: verifica di scope stretto per ogni assegnazione corrente.
 *
 * - `platform-admin` (slug esplicito) e' l'UNICO wildcard: puo' avere
 *   `eventId`/`standId` null e agire su qualunque evento/stand.
 * - Per tutti gli altri ruoli, `null`/assente NON e' wildcard: lo scope
 *   assegnato deve coincidere con quello richiesto dalla route.
 * - Su una route con `standParam` ma senza `eventParam`, un ruolo di scope
 *   event (es. event-admin) e' ammesso solo se lo stand appartiene a uno degli
 *   eventi assegnati (derivato da `Stand.eventIds`).
 */
function matchesScope(
    assignment: ScopeAssignment,
    params: { eventId: string | null; standId: string | null; standEventIds: string[] }
): boolean {
    if (assignment.slug === 'platform-admin') return true;

    // Ruoli di piattaforma (writer, blog-admin) non hanno contesto evento/stand.
    if (assignment.scope === 'platform') {
        return !params.eventId && !params.standId;
    }

    if (params.eventId) {
        /* Con eventId nel path lo scope evento e' stretto; per un ruolo stand
         * l'eventId dell'assegnazione, se presente, deve coincidere. */
        if (assignment.scope === 'event' && assignment.eventId !== params.eventId) {
            return false;
        }
        if (
            assignment.scope === 'stand'
            && assignment.eventId
            && assignment.eventId !== params.eventId
        ) {
            return false;
        }
        /* Su una route con entrambi gli scope, lo stand deve appartenere
         * all'evento del path: ne' un ruolo stand puo' essere usato su un altro
         * evento ne' un ruolo evento puo' toccare uno stand di un altro evento. */
        if (
            params.standId
            && !params.standEventIds.includes(params.eventId)
        ) {
            return false;
        }
    }

    if (params.standId) {
        if (assignment.scope === 'stand') {
            return assignment.standId === params.standId;
        }
        if (assignment.scope === 'event') {
            return Boolean(
                assignment.eventId && params.standEventIds.includes(assignment.eventId)
            );
        }
        return false;
    }

    // Senza scope nel path, un'assegnazione evento/stand deve comunque avere
    // il proprio id compilato (niente wildcard null per i non-platform-admin).
    if (assignment.scope === 'event') return Boolean(assignment.eventId);
    if (assignment.scope === 'stand') return Boolean(assignment.standId);
    return false;
}

export function hasRole(
    roles: RoleInput,
    options: HasRoleOptions = {}
) {
    const requiredRoles = Array.isArray(roles) ? roles : [roles];

    return async function hasRoleMiddleware(
        req: Request,
        res: Response,
        next: NextFunction
    ) {
        if (!req.user) {
            return res.status(401).json({
                message: 'Authentication required'
            });
        }

        const eventId = (options.eventParam
            ? req.params[options.eventParam]
            : null) ?? null;

        const standId = (options.standParam
            ? req.params[options.standParam]
            : null) ?? null;

        /* Un parametro di scope malformato non puo' autorizzare nessuno, quindi
         * si risponde 400 e si esce: senza questo controllo il valore grezzo
         * finirebbe nella query e Mongoose solleverebbe una CastError, con un
         * 500 invece di un 400. Vale per ogni route con eventParam/standParam. */
        if (eventId && !Types.ObjectId.isValid(eventId)) {
            return res.status(400).json({ message: 'Invalid event id' });
        }

        if (standId && !Types.ObjectId.isValid(standId)) {
            return res.status(400).json({ message: 'Invalid stand id' });
        }

        /* Un event-admin puo' fare TUTTO sul proprio evento: e' il ruolo di
         * gestione dell'evento, quindi soddisfa anche i guard dei ruoli piu'
         * specifici (exchange-admin, contest-admin, photo-admin, ...).
         * Vale solo con eventParam, cosi' non si estende ad altri eventi.
         * NOTA: platform-admin NON viene aggiunto qui, perche' alcune route lo
         * escludono esplicitamente (es. approvazione adesioni) e devono
         * continuare a farlo. */
        const allowedSlugs = options.eventParam
            ? [...requiredRoles, 'event-admin']
            : requiredRoles;

        /* Si risolvono per PRIMI gli slug/id dei ruoli ammessi e attivi, poi si
         * leggono TUTTE le assegnazioni correnti (startsAt/endsAt inclusi): il
         * vecchio `findOne` + populate-match poteva dare falso 403 quando la
         * prima riga aveva un ruolo non ammesso ma una seconda era valida. */
        const allowedRoles = await RoleModel.find({
            slug: { $in: allowedSlugs },
            isActive: true
        }).select('slug').lean();
        const allowedSlugSet = new Set(allowedRoles.map((role) => role.slug));

        if (allowedSlugSet.size === 0) {
            return res.status(403).json({ message: 'Insufficient role' });
        }

        const assignments = await getScopeAssignments(req.user.id);
        const standEventIds = standId ? await getStandEventIds(standId) : [];

        const authorized = assignments.some(
            (assignment) =>
                allowedSlugSet.has(assignment.slug)
                && matchesScope(assignment, { eventId, standId, standEventIds })
        );

        if (!authorized) {
            return res.status(403).json({
                message: 'Insufficient role'
            });
        }

        return next();
    };
}
