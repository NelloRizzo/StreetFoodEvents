import { Router } from 'express';

import {
    bulkDeleteTickets,
    bulkSetInPlay,
    claimDrawnTicket,
    createDraw,
    createTickets,
    deleteAllTickets,
    deleteDraw,
    deleteTicket,
    drawQrCode,
    extractTicket,
    getActiveDraw,
    listDrawHistory,
    listDraws,
    listTickets,
    registerTicket,
    resetDraw,
    updateDraw,
    updateTicket
} from '../controllers/draws.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const drawsRouter = Router();

/* Pubblica: la slideshow mostra l'estrazione attiva e l'ultimo biglietto
 * estratto. Nessun elenco di biglietti esce da qui. */
drawsRouter.get('/active', asyncHandler(getActiveDraw));

/* Pubblica: il visitatore registra il proprio biglietto (lo ammette al
 * sorteggio) nell'estrazione attiva. Nessuna identita' richiesta. */
drawsRouter.post('/register', asyncHandler(registerTicket));

/* Pubblica: QR della pagina /lotteria, usato anche dalla slideshow in fase registrazione. */
drawsRouter.get('/lottery-qrcode', asyncHandler(drawQrCode));

/* QR della pagina pubblica /lotteria, stampato dal pannello admin. */
drawsRouter.get(
    '/qrcode',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(drawQrCode)
);

drawsRouter.get(
    '/manage',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(listDraws)
);

drawsRouter.post(
    '/',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(createDraw)
);

drawsRouter.patch(
    '/:drawId',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(updateDraw)
);

drawsRouter.delete(
    '/:drawId',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(deleteDraw)
);

drawsRouter.post(
    '/:drawId/draw',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(extractTicket)
);

/* Il visitatore ha ritirato il premio: il codice sparisce dalle pagine
 * pubbliche (resta nello snapshot admin finché non arriva un'altra
 * estrazione o un azzeramento). */
drawsRouter.post(
    '/:drawId/claim-drawn',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(claimDrawnTicket)
);

drawsRouter.get(
    '/:drawId/history',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(listDrawHistory)
);

drawsRouter.post(
    '/:drawId/reset',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(resetDraw)
);

drawsRouter.get(
    '/:drawId/tickets',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(listTickets)
);

drawsRouter.post(
    '/:drawId/tickets',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(createTickets)
);

/* Registrata prima del PATCH/DELETE su `/:ticketId` per chiarezza: è un
 * segmento statico e non deve mai essere interpretato come id. */
drawsRouter.post(
    '/:drawId/tickets/bulk-in-play',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(bulkSetInPlay)
);

drawsRouter.patch(
    '/:drawId/tickets/:ticketId',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(updateTicket)
);

/* Bulk-delete dei selezionati: registrata prima delle rotte su `/:ticketId`
 * per chiarezza, come `bulk-in-play` (segmento statico, mai un id). */
drawsRouter.post(
    '/:drawId/tickets/bulk-delete',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(bulkDeleteTickets)
);

/* Delete-all dell'intera tiratura dell'estrazione. */
drawsRouter.delete(
    '/:drawId/tickets',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(deleteAllTickets)
);

drawsRouter.delete(
    '/:drawId/tickets/:ticketId',
    asyncHandler(authMiddleware),
    asyncHandler(hasRole(['platform-admin'])),
    asyncHandler(deleteTicket)
);
