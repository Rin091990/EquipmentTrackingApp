const express = require('express');
const XLSX = require('xlsx');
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
// ?dateOrder=dmy|mdy forces how D/M/YYYY dates are read (default: from the file).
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
      const parsed = parsePurchaseFile(req.body, { dateOrder: req.query.dateOrder });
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
        dateOrder: parsed.dateOrder,
        dateOrderSource: parsed.dateOrderSource,
        columns: parsed.columns,
        ...plan,
        message: apply ? `עודכנו פרטי רכישה ל-${plan.summary.update} פריטים` : undefined,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

// List of a manufacturer's equipment to check on the manufacturer's bulk warranty lookup
// (e.g. Lenovo). First sheet: the serials (and machine type when the model looks like one);
// second sheet: our details, to recognize the items. ?manufacturer=lenovo&all=1
const MACHINE_TYPE = /^([0-9]{2}[A-Z0-9]{2})(?:[A-Z0-9]{6})?$/i;

router.get('/equipment/warranty-lookup-export', requireAuth, requireAdmin, async (req, res) => {
  try {
    const manufacturer = String(req.query.manufacturer || 'lenovo').trim();
    const all = req.query.all === '1' || req.query.all === 'true';
    const result = await client.query(
      `SELECT id, NULLIF(TRIM(name), '') AS name, NULLIF(TRIM(building), '') AS building,
              NULLIF(TRIM(office), '') AS office, category, manufacturer, model,
              TRIM(serial_number) AS serial_number, inventory_serial, status, warranty_until
       FROM forms
       WHERE status IN ('active', 'available')
         AND manufacturer ILIKE $1
         AND NULLIF(TRIM(serial_number), '') IS NOT NULL
         AND ($2::boolean OR warranty_until IS NULL)
       ORDER BY id`,
      [`%${manufacturer.replace(/[\\%_]/g, '\\$&')}%`, all]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({
        error: all
          ? `אין ציוד פעיל או פנוי של ${manufacturer} עם סיריאל`
          : `לכל הציוד של ${manufacturer} כבר יש תאריך אחריות`,
      });
    }

    const machineType = (model) => String(model || '').trim().match(MACHINE_TYPE)?.[1]?.toUpperCase() || '';
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        result.rows.map((row) => ({ 'Serial Number': row.serial_number, 'Machine Type': machineType(row.model) }))
      ),
      'Serial Numbers'
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        result.rows.map((row) => ({
          סיריאל: row.serial_number,
          אינוונטר: row.inventory_serial || '',
          יצרן: row.manufacturer || '',
          דגם: row.model || '',
          עובד: row.status === 'available' ? 'ציוד פנוי' : row.name || '',
          מבנה: row.building || '',
          משרד: row.office || '',
          'אחריות עד': row.warranty_until || '',
        }))
      ),
      'פרטים'
    );

    res.setHeader('Content-Disposition', `attachment; filename=warranty-lookup-${encodeURIComponent(manufacturer)}.xlsx`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
