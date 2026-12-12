import { Router } from 'express';
import { z } from 'zod';
import { requireRoles } from "../auth/auth.js";
import { encryptMetaToken, decryptMetaToken, sendMetaTestEvent } from "./conversions.js";
import { audit, HttpError, run, transaction } from "../db.js";
const settingsSchema = z.object({ pixelId: z.string().trim().regex(/^(?:[0-9]{5,30})?$/), enabled: z.boolean(),
    accessToken: z.string().trim().min(10).max(4096).regex(/^[!-~]+$/).optional(),
    disconnect: z.boolean().optional(),
})
    .refine(({ pixelId, enabled }) => !enabled || Boolean(pixelId), { message: 'Enter a Meta Pixel ID before enabling tracking.', path: ['pixelId'] });
export function createMetaRouter(db, secret) {
    const router = Router();
    const administrator = requireRoles('admin');
    function settings() {
        const row = db.prepare('SELECT pixel_id, enabled, conversions_token FROM meta_marketing WHERE id = 1').get();
        return { pixelId: typeof row?.pixel_id === 'string' ? row.pixel_id : '', enabled: row?.enabled === 1, storedToken: typeof row?.conversions_token === 'string' ? row.conversions_token : null };
    }
    function adminSettings() {
        const { pixelId, enabled, storedToken } = settings();
        return { pixelId, enabled, tokenSaved: Boolean(storedToken), conversionsAvailable: Boolean(secret) };
    }
    router.get('/marketing/meta', (_req, res) => {
        const current = settings();
        res.set('Cache-Control', 'no-store').json({ pixelId: current.enabled ? current.pixelId : '' });
    });
    router.get('/admin/marketing/meta', administrator, (_req, res) => res.json(adminSettings()));
    router.put('/admin/marketing/meta', administrator, (req, res) => {
        const { pixelId, enabled, accessToken, disconnect } = settingsSchema.parse(req.body);
        if (accessToken && (!secret || !pixelId || disconnect)) {
            throw new HttpError(400, 'Set a dataset ID and configure credential storage before saving a token.');
        }
        transaction(db, () => {
            const current = settings();
            if (current.storedToken && current.pixelId !== pixelId && !accessToken && !disconnect) {
                throw new HttpError(409, 'Enter a token for the new dataset or disconnect Conversions API.');
            }
            const token = disconnect ? null : accessToken ? encryptMetaToken(accessToken, secret, pixelId) : current.storedToken;
            run(db, `INSERT INTO meta_marketing (id, pixel_id, enabled, conversions_token) VALUES (1, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET pixel_id = excluded.pixel_id, enabled = excluded.enabled, conversions_token = excluded.conversions_token`, pixelId, Number(enabled), token);
            audit(db, { actorId: req.user.id, action: 'update', entity: 'meta_marketing', entityId: 1, details: { enabled } });
        });
        res.json(adminSettings());
    });
    router.post('/admin/marketing/meta/test', administrator, async (req, res) => {
        const { testCode } = z.object({ testCode: z.string().trim().regex(/^[A-Za-z0-9_-]{4,64}$/) }).parse(req.body);
        const { pixelId, storedToken } = settings();
        if (!secret || !pixelId || !storedToken)
            throw new HttpError(409, 'Save the dataset ID and access token first.');
        await sendMetaTestEvent(pixelId, decryptMetaToken(storedToken, secret, pixelId), testCode);
        res.json({ accepted: true });
    });
    return router;
}
