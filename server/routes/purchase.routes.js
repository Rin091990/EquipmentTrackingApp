const express = require('express');
const client = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const { withTransaction } = require('../networkHistory');
const { recordItemHistory } = require('../itemHistory');
const { readPurchaseInput } = require('../purchaseInfo');
const { ALERTS_SQL, readSettings, buildAlerts } = require('../equipmentAlerts');
const { parsePurchaseFile, planPurchaseImport } = require('../purchaseImport');

const router = express.Router();

const changedBy = (req) => req.user?.username || 'admin';

// Purchase details can be set for equipment in any status (also available or scrapped).
router.patch('/equipment/:id/purchase', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { values, error } = readPurchaseInput(req.body);
    if (error) return res.status(400).json({ error });

    const row = await withTransaction(async (db) => {
      const current = await db.query('SELECT * FROM forms WHERE id = $1 FOR UPDATE', [req.params.id]);
      const before = current.rows[0];
      if (!before) return null;

      const updated = await db.query(
        `UPDATE forms SET purchase_date = $1, warranty_until = $2, supplier = $3
         WHERE id = $4 RETURNING *`,
        [values.purchase_date, values.warranty_until, values.supplier, before.id]
      );
      await recordItemHistory(db, before, updated.rows[0], changedBy(req));
      return updated.rows[0];
    });

    if (!row) return res.status(404).json({ error: 'הרשומה לא נמצאה' });
    res.json({ message: 'פרטי הרכישה נשמרו', row });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ?warrantyDays=60&ageYears=4
router.get('/equipment-alerts', requireAuth, async (req, res) => {
  try {
    const result = await client.query(ALERTS_SQL);
    res.json(buildAlerts(result.rows, readSettings(req.query)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Excel with serial / inventory number + purchase date / warranty until / supplier.
// Without ?apply=1 returns a preview; with it, updates the matched items with history.
router.post(
  '/equipment/purchase-import',
  requireAuth,
  requireAdmin,
  express.raw({
    type: [
      'application/octet-stream',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
    ],
    limit: '8mb',
  }),
  async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'לא נבחר קובץ Excel' });
      }
      const parsed = parsePurchaseFile(req.body);
      if (parsed.error) return res.status(400).json({ error: parsed.error });

      const apply = req.query.apply === '1' || req.query.apply === 'true';

      const plan = await withTransaction(async (db) => {
        // Locked when applying, so the preview the user saw is what gets written.
        const equipment = await db.query(`SELECT * FROM forms ORDER BY id${apply ? ' FOR UPDATE' : ''}`);
        const planned = planPurchaseImport(parsed.rows, equipment.rows);
        if (!apply) return planned;

        const byId = new Map(equipment.rows.map((row) => [row.id, row]));
        for (const item of planned.items.filter((entry) => entry.action === 'update')) {
          const before = byId.get(item.equipmentId);
          const updated = await db.query(
            `UPDATE forms SET purchase_date = $1, warranty_until = $2, supplier = $3
             WHERE id = $4 RETURNING *`,
            [item.values.purchase_date, item.values.warranty_until, item.values.supplier, before.id]
          );
          await recordItemHistory(db, before, updated.rows[0], changedBy(req));
        }
        return planned;
      });

      res.json({
        applied: apply,
        sheetName: parsed.sheetName,
        columns: parsed.columns,
        ...plan,
        message: apply ? `עודכנו פרטי רכישה ל-${plan.summary.update} פריטים` : undefined,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

module.exports = router;
