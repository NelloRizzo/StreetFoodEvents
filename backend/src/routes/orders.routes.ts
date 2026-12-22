import { Router } from 'express';

import {
    cancelOrder,
    cancelOrderItems,
    createOrder,
    deleteEventOrders,
    deleteStandOrders,
    getEventReport,
    getOrderById,
    getOrderReceipt,
    getOrderReceiptQrCode,
    getOrderTrack,
    getStandDisplayOrders,
    getStandKioskRecent,
    getStandReport,
    getGiftStats,
    listMyStationOrders,
    listOrders,
    markItemReady,
    markStationReady,
    payOrder,
    resetEventOrders,
    resetOrderCounter,
    updateOrderStatus
} from '../controllers/orders.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const ordersRouter = Router();

ordersRouter.get('/:orderId/receipt', asyncHandler(getOrderReceipt));
ordersRouter.get('/:orderId/track', asyncHandler(getOrderTrack));
ordersRouter.get('/stand/:standId/ordersqueue', asyncHandler(getStandDisplayOrders));
ordersRouter.get('/stand/:standId/kiosk-recent', asyncHandler(getStandKioskRecent));

ordersRouter.use(asyncHandler(authMiddleware));

ordersRouter.get('/:orderId/receipt-qrcode', asyncHandler(getOrderReceiptQrCode));

ordersRouter.delete('/event/:eventId', asyncHandler(hasRole('platform-admin')), asyncHandler(deleteEventOrders));
ordersRouter.delete('/stand/:standId', asyncHandler(deleteStandOrders));
ordersRouter.post('/event/:eventId/reset', asyncHandler(hasRole('platform-admin')), asyncHandler(resetEventOrders));
// SEC-21: letture/mutazioni ordini con scoping nel controller (stand/evento/cliente proprietario).
ordersRouter.get('/', asyncHandler(listOrders));
ordersRouter.get('/gift-stats', asyncHandler(getGiftStats));
ordersRouter.get('/my-station', asyncHandler(listMyStationOrders));
ordersRouter.get('/report/stand/:standId', asyncHandler(getStandReport));
ordersRouter.get('/report/event/:eventId', asyncHandler(hasRole(['platform-admin', 'event-admin', 'event-cashier'], { eventParam: 'eventId' })), asyncHandler(getEventReport));
ordersRouter.post('/', asyncHandler(createOrder));
ordersRouter.get('/:orderId', asyncHandler(getOrderById));
ordersRouter.patch('/:orderId/status', asyncHandler(updateOrderStatus));
ordersRouter.post('/:orderId/cancel', asyncHandler(cancelOrder));
ordersRouter.patch('/:orderId/cancel-items', asyncHandler(cancelOrderItems));
ordersRouter.post('/:orderId/pay', asyncHandler(payOrder));
ordersRouter.patch('/:orderId/mark-station-ready', asyncHandler(markStationReady));
ordersRouter.patch('/:orderId/mark-item-ready', asyncHandler(markItemReady));
ordersRouter.post('/reset-counter', asyncHandler(resetOrderCounter));
