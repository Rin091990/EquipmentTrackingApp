const express = require('express');
const client = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const { withTransaction } = require('../networkHistory');
const { recordItemHistory } = require('../itemHistory');
const { releaseEquipmentPoints } = require('../equipmentRelease');
const {
  EXPECTED_RESULTS,
  normalizeSerial,
  normalizedColumn,
  needsLocationUpdate,
  buildCountView,
  toCount,
  scanMessage,
} = require('../inventoryCounts');

const router = express.Router();

const changedBy = (req) => req.user?.username || 'admin';

const trimOrNull = (value) => {
  const text = String(value ?? '').trim();
  return text || null;
};

const MAX_SCAN_LENGTH = 100;

// Thrown inside a transaction to answer with a status and message.
class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const sendError = (res, err) => {
  if (err instanceof RequestError) return res.status(err.status).json({ error: err.message });
  return res.status(500).json({ error: err.message });
};

const ITEM_ORDER = 'ORDER BY registered_office NULLS LAST, employee_name NULLS LAST, id';

const loadCountView = async (db, countId) => {
  const count = await db.query('SELECT * FROM inventory_counts WHERE id = $1', [countId]);
  if (count.rows.length === 0) return null;
  const items = await db.query(
    `SELECT * FROM inventory_count_items WHERE count_id = $1 ${ITEM_ORDER}`,
    [countId]
  );
  return buildCountView(count.rows[0], items.rows);
};

// Locks the count row so concurrent scans of the same count run one after the other.
const lockOpenCount = async (db, countId) => {
  const result = await db.query('SELECT * FROM inventory_counts WHERE id = $1 FOR UPDATE', [countId]);
  const count = result.rows[0];
  if (!count) throw new RequestError(404, 'הספירה לא נמצאה');
  if (count.status !== 'open') throw new RequestError(400, 'הספירה כבר הסתיימה');
  return count;
};

const lockItem = async (db, countId, itemId) => {
  const result = await db.query(
    'SELECT * FROM inventory_count_items WHERE id = $1 AND count_id = $2 FOR UPDATE',
    [itemId, countId]
  );
  if (result.rows.length === 0) throw new RequestError(404, 'הפריט לא נמצא בספירה');
  return result.rows[0];
};

// ---------- Counts ----------

router.get('/inventory-counts', requireAuth, async (req, res) => {
  try {
    const result = await client.query(
      `SELECT c.*,
              COUNT(i.id) FILTER (WHERE i.result = ANY($1::text[]))::int AS expected,
              COUNT(i.id) FILTER (WHERE i.result = 'found')::int AS found,
              COUNT(i.id) FILTER (WHERE i.result = 'missing')::int AS missing,
              COUNT(i.id) FILTER (WHERE i.result = 'pending')::int AS pending,
              COUNT(i.id) FILTER (WHERE i.result IN ('unexpected', 'unknown'))::int AS extra
       FROM inventory_counts c
       LEFT JOIN inventory_count_items i ON i.count_id = c.id
       GROUP BY c.id
       ORDER BY c.started_at DESC, c.id DESC`,
      [EXPECTED_RESULTS]
    );
    res.json(
      result.rows.map((row) => ({
        ...toCount(row),
        summary: {
          expected: row.expected,
          found: row.found,
          missing: row.missing,
          pending: row.pending,
          extra: row.extra,
        },
      }))
    );
  } catch (err) {
    sendError(res, err);
  }
});

// Starts a count: snapshots the active equipment registered in the building (or office).
router.post('/inventory-counts', requireAuth, requireAdmin, async (req, res) => {
  try {
    const building = trimOrNull(req.body?.building);
    const office = trimOrNull(req.body?.office);
    if (!building) return res.status(400).json({ error: 'יש לבחור מבנה לספירה' });

    const view = await withTransaction(async (db) => {
      const open = await db.query(
        `SELECT id FROM inventory_counts
         WHERE status = 'open' AND building = $1 AND office IS NOT DISTINCT FROM $2
         LIMIT 1`,
        [building, office]
      );
      if (open.rows.length > 0) {
        throw new RequestError(409, 'כבר יש ספירה פתוחה למקום הזה. אפשר להמשיך אותה.');
      }

      const created = await db.query(
        `INSERT INTO inventory_counts (building, office, started_by)
         VALUES ($1, $2, $3) RETURNING *`,
        [building, office, changedBy(req)]
      );
      const count = created.rows[0];

      const snapshot = await db.query(
        `INSERT INTO inventory_count_items
           (count_id, equipment_id, result, category, manufacturer, model, serial_number,
            inventory_serial, employee_name, registered_building, registered_office,
            registered_status)
         SELECT $1, f.id, 'pending', f.category, f.manufacturer, f.model, f.serial_number,
                f.inventory_serial, NULLIF(TRIM(f.name), ''), TRIM(f.building),
                TRIM(f.office), f.status
         FROM forms f
         WHERE f.status = 'active' AND TRIM(f.building) = $2
           AND ($3::varchar IS NULL OR TRIM(f.office) = $3)
         RETURNING id`,
        [count.id, building, office]
      );
      if (snapshot.rows.length === 0) {
        throw new RequestError(400, `אין ציוד פעיל רשום ב${office ? `משרד ${office} ב` : ''}מבנה ${building}`);
      }

      return loadCountView(db, count.id);
    });

    res.status(201).json({ message: `הספירה התחילה: ${view.summary.expected} פריטים צפויים`, count: view });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/inventory-counts/:id', requireAuth, async (req, res) => {
  try {
    const view = await loadCountView(client, req.params.id);
    if (!view) return res.status(404).json({ error: 'הספירה לא נמצאה' });
    res.json(view);
  } catch (err) {
    sendError(res, err);
  }
});

// Only an open count can be cancelled.
router.delete('/inventory-counts/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    await withTransaction(async (db) => {
      await lockOpenCount(db, req.params.id);
      await db.query('DELETE FROM inventory_counts WHERE id = $1', [req.params.id]);
    });
    res.json({ message: 'הספירה בוטלה' });
  } catch (err) {
    sendError(res, err);
  }
});

// Items not found by now are marked missing.
router.post('/inventory-counts/:id/finish', requireAuth, requireAdmin, async (req, res) => {
  try {
    const view = await withTransaction(async (db) => {
      await lockOpenCount(db, req.params.id);
      await db.query(
        `UPDATE inventory_count_items SET result = 'missing'
         WHERE count_id = $1 AND result = 'pending'`,
        [req.params.id]
      );
      await db.query(
        `UPDATE inventory_counts
         SET status = 'done', finished_by = $1, finished_at = current_timestamp
         WHERE id = $2`,
        [changedBy(req), req.params.id]
      );
      return loadCountView(db, req.params.id);
    });
    res.json({ message: 'הספירה הסתיימה', count: view });
  } catch (err) {
    sendError(res, err);
  }
});

// ---------- Scanning ----------

// body: { value: serial or inventory number, office: where the item is now }
router.post('/inventory-counts/:id/scan', requireAuth, requireAdmin, async (req, res) => {
  try {
    const value = trimOrNull(req.body?.value);
    const normalized = normalizeSerial(value);
    if (!normalized || value.length > MAX_SCAN_LENGTH) {
      return res.status(400).json({ error: 'יש לסרוק או להקליד סיריאל' });
    }

    const result = await withTransaction(async (db) => {
      const count = await lockOpenCount(db, req.params.id);
      const office = trimOrNull(req.body?.office) || count.office;
      if (!office) throw new RequestError(400, 'יש לבחור באיזה משרד נמצא הפריט');
      if (count.office && office !== count.office) {
        throw new RequestError(400, `הספירה היא של משרד ${count.office} בלבד`);
      }
      const by = changedBy(req);

      // 1. Already part of this count (expected, or scanned before).
      const inCount = await db.query(
        `SELECT * FROM inventory_count_items
         WHERE count_id = $1
           AND (${normalizedColumn('serial_number')} = $2
             OR ${normalizedColumn('inventory_serial')} = $2
             OR ${normalizedColumn('scanned_value')} = $2)
         ORDER BY id LIMIT 1 FOR UPDATE`,
        [count.id, normalized]
      );
      const existing = inCount.rows[0];
      if (existing) {
        const again = ['found', 'unexpected', 'unknown'].includes(existing.result) &&
          existing.found_office === office;
        const nextResult = EXPECTED_RESULTS.includes(existing.result) ? 'found' : existing.result;
        const updated = await db.query(
          `UPDATE inventory_count_items
           SET result = $1, found_office = $2, checked_by = $3, checked_at = current_timestamp
           WHERE id = $4 RETURNING *`,
          [nextResult, office, by, existing.id]
        );
        const row = updated.rows[0];
        let outcome = 'already';
        if (!again) {
          if (nextResult !== 'found') outcome = existing.result;
          else outcome = needsLocationUpdate(count, row) ? 'misplaced' : 'found';
        }
        return { count, row, outcome };
      }

      // 2. In the system but not expected here (another office / building, available, scrapped).
      const equipment = await db.query(
        `SELECT * FROM forms
         WHERE ${normalizedColumn('serial_number')} = $1
            OR ${normalizedColumn('inventory_serial')} = $1
         ORDER BY id LIMIT 1`,
        [normalized]
      );
      const form = equipment.rows[0];
      if (form) {
        const inserted = await db.query(
          `INSERT INTO inventory_count_items
             (count_id, equipment_id, result, category, manufacturer, model, serial_number,
              inventory_serial, employee_name, registered_building, registered_office,
              registered_status, found_office, scanned_value, checked_by, checked_at)
           VALUES ($1, $2, 'unexpected', $3, $4, $5, $6, $7, NULLIF(TRIM($8), ''),
                   NULLIF(TRIM($9), ''), NULLIF(TRIM($10), ''), $11, $12, $13, $14,
                   current_timestamp)
           RETURNING *`,
          [
            count.id,
            form.id,
            form.category,
            form.manufacturer,
            form.model,
            form.serial_number,
            form.inventory_serial,
            form.name,
            form.building,
            form.office,
            form.status,
            office,
            value,
            by,
          ]
        );
        return { count, row: inserted.rows[0], outcome: 'unexpected' };
      }

      // 3. Not in the system at all.
      const inserted = await db.query(
        `INSERT INTO inventory_count_items
           (count_id, result, found_office, scanned_value, checked_by, checked_at)
         VALUES ($1, 'unknown', $2, $3, $4, current_timestamp)
         RETURNING *`,
        [count.id, office, value, by]
      );
      return { count, row: inserted.rows[0], outcome: 'unknown' };
    });

    const view = await loadCountView(client, req.params.id);
    const item = view.items.find((entry) => entry.id === result.row.id);
    res.json({
      outcome: result.outcome,
      message: scanMessage(result.outcome, item, value),
      item,
      count: view,
    });
  } catch (err) {
    sendError(res, err);
  }
});

// Marks an expected item by hand: { result: 'found' | 'pending', office? }.
router.patch('/inventory-counts/:id/items/:itemId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = req.body?.result;
    if (!['found', 'pending'].includes(result)) {
      return res.status(400).json({ error: 'סטטוס לא תקין' });
    }

    await withTransaction(async (db) => {
      const count = await lockOpenCount(db, req.params.id);
      const item = await lockItem(db, count.id, req.params.itemId);
      if (!EXPECTED_RESULTS.includes(item.result)) {
        throw new RequestError(400, 'אפשר לסמן ידנית רק פריט שהיה צפוי בספירה');
      }
      if (result === 'found') {
        const office = trimOrNull(req.body?.office) || item.registered_office;
        await db.query(
          `UPDATE inventory_count_items
           SET result = 'found', found_office = $1, checked_by = $2, checked_at = current_timestamp
           WHERE id = $3`,
          [office, changedBy(req), item.id]
        );
      } else {
        await db.query(
          `UPDATE inventory_count_items
           SET result = 'pending', found_office = NULL, checked_by = NULL, checked_at = NULL
           WHERE id = $1`,
          [item.id]
        );
      }
    });

    res.json({ count: await loadCountView(client, req.params.id) });
  } catch (err) {
    sendError(res, err);
  }
});

// Removes a scan that was not expected (scanned by mistake).
router.delete('/inventory-counts/:id/items/:itemId', requireAuth, requireAdmin, async (req, res) => {
  try {
    await withTransaction(async (db) => {
      const count = await lockOpenCount(db, req.params.id);
      const item = await lockItem(db, count.id, req.params.itemId);
      if (EXPECTED_RESULTS.includes(item.result)) {
        throw new RequestError(400, 'פריט שהיה צפוי לא נמחק מהספירה. אפשר לבטל את הסימון שלו.');
      }
      await db.query('DELETE FROM inventory_count_items WHERE id = $1', [item.id]);
    });
    res.json({ count: await loadCountView(client, req.params.id) });
  } catch (err) {
    sendError(res, err);
  }
});

// Moves the equipment to where it was found (count building, found office). Same rules as
// an office change in edit: it stays with its employee, and the old office's wall points keep
// their port with a note.
router.post(
  '/inventory-counts/:id/items/:itemId/apply-location',
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const outcome = await withTransaction(async (db) => {
        const countResult = await db.query('SELECT * FROM inventory_counts WHERE id = $1', [
          req.params.id,
        ]);
        const count = countResult.rows[0];
        if (!count) throw new RequestError(404, 'הספירה לא נמצאה');
        const item = await lockItem(db, count.id, req.params.itemId);
        if (!needsLocationUpdate(count, item)) {
          throw new RequestError(400, 'אין מיקום לעדכן עבור הפריט הזה');
        }

        const formResult = await db.query('SELECT * FROM forms WHERE id = $1 FOR UPDATE', [
          item.equipment_id,
        ]);
        const before = formResult.rows[0];
        if (!before) throw new RequestError(404, 'פריט הציוד כבר לא קיים במערכת');
        const unchanged =
          before.status === item.registered_status &&
          String(before.building ?? '').trim() === String(item.registered_building ?? '') &&
          String(before.office ?? '').trim() === String(item.registered_office ?? '');
        if (!unchanged) {
          throw new RequestError(409, 'הרישום של הפריט השתנה מאז שנספר. כדאי לבדוק אותו ידנית.');
        }

        const released = await releaseEquipmentPoints(db, [before], {
          changedBy: changedBy(req),
          employeeLeft: true,
        });
        const updated = await db.query(
          'UPDATE forms SET building = $1, office = $2 WHERE id = $3 RETURNING *',
          [count.building, item.found_office, before.id]
        );
        await recordItemHistory(db, before, updated.rows[0], changedBy(req));
        await db.query(
          'UPDATE inventory_count_items SET location_applied_at = current_timestamp WHERE id = $1',
          [item.id]
        );
        return { released, office: item.found_office };
      });

      const points = outcome.released.length;
      res.json({
        message: `המיקום עודכן למשרד ${outcome.office}${points > 0 ? ` · ${points} נקודות בקיר שוחררו (הפורט נשמר)` : ''}`,
        releasedPoints: outcome.released,
        count: await loadCountView(client, req.params.id),
      });
    } catch (err) {
      sendError(res, err);
    }
  }
);

module.exports = router;
