import { Router } from 'express';

import { activateAccount, getMyRoles, getMyStands, login, logout, me, meQrCode, register, resendActivation, updateMe } from '../controllers/auth.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { authActivateLimiter, authLoginLimiter, authRegisterLimiter, authResendLimiter } from '../middlewares/rate-limit.middleware';
import { asyncHandler } from '../utils/async-handler';

export const authRouter = Router();

authRouter.post('/register', authRegisterLimiter, asyncHandler(register));
authRouter.post('/resend-activation', authResendLimiter, asyncHandler(resendActivation));
authRouter.post('/activate', authActivateLimiter, asyncHandler(activateAccount));
authRouter.post('/login', authLoginLimiter, asyncHandler(login));
authRouter.post('/logout', asyncHandler(authMiddleware), asyncHandler(logout));
authRouter.get('/me', asyncHandler(authMiddleware), asyncHandler(me));
authRouter.get('/me/qrcode', asyncHandler(authMiddleware), asyncHandler(meQrCode));
authRouter.get('/me/roles', asyncHandler(authMiddleware), asyncHandler(getMyRoles));
authRouter.get('/me/stands', asyncHandler(authMiddleware), asyncHandler(getMyStands));
authRouter.patch('/me', asyncHandler(authMiddleware), asyncHandler(updateMe));
