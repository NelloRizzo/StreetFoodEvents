import { Router } from 'express';

import {
  createUserRole,
  deleteUserRole,
  listManageableUsers,
  listUserRoles,
  toggleUserRole,
} from '../controllers/user-roles.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasRole } from '../middlewares/role.middleware';
import { asyncHandler } from '../utils/async-handler';

export const userRolesRouter = Router();

userRolesRouter.use(asyncHandler(authMiddleware));
userRolesRouter.use(asyncHandler(hasRole(['platform-admin', 'event-admin'])));

userRolesRouter.get('/users', asyncHandler(listManageableUsers));
userRolesRouter.get('/', asyncHandler(listUserRoles));
userRolesRouter.post('/', asyncHandler(createUserRole));
userRolesRouter.patch('/:userRoleId/toggle', asyncHandler(toggleUserRole));
userRolesRouter.delete('/:userRoleId', asyncHandler(deleteUserRole));
