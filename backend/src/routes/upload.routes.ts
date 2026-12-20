import { Router } from 'express';

import {
    deleteDocumentHandler,
    deleteGalleryHandler,
    deleteImageHandler,
    uploadDocumentHandler,
    uploadGalleryHandler,
    uploadImageHandler
} from '../controllers/upload.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { hasAnyActiveRole, hasRole } from '../middlewares/role.middleware';
import { multerDocumentUpload, multerImageUpload } from '../middlewares/upload.middleware';
import { uploadDocumentBuffer, uploadImageBuffer } from '../services/cloudinary-upload.service';
import { asyncHandler } from '../utils/async-handler';

const typeFolderMap: Record<string, string> = {
    stand: 'stands',
    event: 'events',
    product: 'products',
    user: 'users',
    poi: 'pois',
    /* Sezione dedicata alle immagini del blog (cover e immagini nel corpo
     * delle notizie): tengere fuori da 'events' per non mischiare i media
     * editoriali con quelli degli eventi. */
    blog: 'blog'
};

function resolveFolder(req: import('express').Request): string {
    const type = req.query.type as string | undefined;
    return (type && typeFolderMap[type]) || 'uploads';
}

export const uploadRouter = Router();

uploadRouter.use(asyncHandler(authMiddleware));

// POST: accessibile a qualsiasi utente con un ruolo attivo assegnato (D4).
// Il guard va PRIMA di multer: un utente senza ruoli non deve poter caricare
// file su Cloudinary nemmeno per poi essere respinto.
uploadRouter.post(
    '/image',
    asyncHandler(hasAnyActiveRole()),
    multerImageUpload.single('image'),
    asyncHandler(async (req, res, next) => {
        if (!req.file) {
            res.status(400).json({ message: 'image is required' });
            return;
        }

        req.uploadedImage = await uploadImageBuffer(req.file, resolveFolder(req));
        next();
    }),
    asyncHandler(uploadImageHandler)
);

uploadRouter.post(
    '/gallery',
    asyncHandler(hasAnyActiveRole()),
    multerImageUpload.array('images', 10),
    asyncHandler(async (req, res, next) => {
        const files = req.files as Express.Multer.File[] | undefined;

        if (!files?.length) {
            res.status(400).json({ message: 'images are required' });
            return;
        }

        const folder = resolveFolder(req);
        req.uploadedGallery = await Promise.all(
            files.map((file) => uploadImageBuffer(file, folder))
        );
        next();
    }),
    asyncHandler(uploadGalleryHandler)
);

// Il regolamento PDF e' configurazione dell'evento: event-admin o platform-admin.
uploadRouter.post(
    '/document',
    asyncHandler(hasRole(['event-admin', 'platform-admin'])),
    multerDocumentUpload.single('document'),
    asyncHandler(async (req, res, next) => {
        if (!req.file) {
            res.status(400).json({ message: 'document is required' });
            return;
        }

        req.uploadedDocument = await uploadDocumentBuffer(req.file, resolveFolder(req));
        next();
    }),
    asyncHandler(uploadDocumentHandler)
);

// DELETE: SEC-21 D4 - immagini solo platform-admin, documenti anche event-admin.
// Non c'e' un eventParam nel path (si cancellano per publicId), quindi lo scope
// evento non puo' essere verificato qui.
uploadRouter.delete('/image', asyncHandler(hasRole('platform-admin')), asyncHandler(deleteImageHandler));
uploadRouter.delete('/gallery', asyncHandler(hasRole('platform-admin')), asyncHandler(deleteGalleryHandler));
uploadRouter.delete(
    '/document',
    asyncHandler(hasRole(['event-admin', 'platform-admin'])),
    asyncHandler(deleteDocumentHandler)
);
