const express = require('express');
const XLSX = require('xlsx');
const client = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const { withTransaction } = require('../networkHistory');
const { recordItemHistory } = require('../itemHistory');
const { releaseEquipmentPoints } = require('../equipmentRelease');
const { readPurchaseInput } = require('../purchaseInfo');

const router = express.Router();

const getExcelValue = (row, keys) => {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return String(value).trim();
    }
  }

  return '';
};

const normalizeImportedCategory = (value) => {
  const normalized = String(value || '').trim().toLowerCase();
  if (['computer', 'מחשב'].includes(normalized)) return 'computer';
  if (['phone', 'פלאפון', 'טלפון'].includes(normalized)) return 'phone';
  return '';
};

const normalizeImportedStatus = (value) => {
  const normalized = String(value || '').trim().toLowerCase();
  if (['scrapped', 'נגרט', 'גרוט'].includes(normalized)) return 'scrapped';
  return 'active';
};

const purchaseValues = (values) => [values.purchase_date, values.warranty_until, values.supplier];

const buildImportedRecord = (row) => {
  const category = normalizeImportedCategory(getExcelValue(row, ['קטגוריה', 'category']));

  return {
    name: getExcelValue(row, ['שם עובד', 'name']),
    email: getExcelValue(row, ['דוא"ל', 'דואל', 'email']),
    building: getExcelValue(row, ['מבנה', 'building']),
    office: getExcelValue(row, ['משרד', 'office']),
    category,
    manufacturer: getExcelValue(row, ['יצרן', 'manufacturer']),
    model: getExcelValue(row, ['דגם', 'model']),
    color: getExcelValue(row, ['צבע', 'color']),
    storage: getExcelValue(row, ['אחסון', 'מקום', 'storage']),
    serialNumber: getExcelValue(row, ['סיריאל', 'serial', 'serial_number']),
    inventorySerial: getExcelValue(row, ['אינוונטר', 'inventory', 'inventory_serial']),
    status: normalizeImportedStatus(getExcelValue(row, ['סטטוס', 'status'])),
    purchaseDate: row['תאריך רכישה'] ?? row.purchase_date ?? '',
    warrantyUntil: row['אחריות עד'] ?? row.warranty_until ?? '',
    supplier: getExcelValue(row, ['ספק', 'supplier']),
  };
};

const validateImportedRecord = (record) => {
  if (
    !record.name ||
    !record.email ||
    !record.building ||
    !record.office ||
    !record.category ||
    !record.manufacturer ||
    !record.model ||
    !record.storage ||
    !record.serialNumber
  ) {
    return 'חסרים נתוני חובה';
  }

  if (record.category === 'phone' && !record.color) {
    return 'חסר צבע לפלאפון';
  }

  if (record.category === 'computer' && !record.inventorySerial) {
    return 'חסר אינוונטר למחשב';
  }

  return readPurchaseInput(record).error || '';
};

router.post(
  '/import-excel',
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
      if (!req.body || req.body.length === 0) {
        return res.status(400).json({ error: 'לא נבחר קובץ Excel' });
      }

      const workbook = XLSX.read(req.body, { type: 'buffer' });
      const firstSheetName = workbook.SheetNames[0];

      if (!firstSheetName) {
        return res.status(400).json({ error: 'קובץ Excel ריק' });
      }

      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], {
        defval: '',
      });

      if (rows.length === 0) {
        return res.status(400).json({ error: 'לא נמצאו שורות לייבוא' });
      }

      const imported = [];
      const errors = [];
      const txClient = await client.connect();

      try {
        await txClient.query('BEGIN');

      for (const [index, row] of rows.entries()) {
        const record = buildImportedRecord(row);
        const validationError = validateImportedRecord(record);

        if (validationError) {
          errors.push({ row: index + 2, error: validationError });
          continue;
        }

        const result = await txClient.query(
          `INSERT INTO forms
            (name, email, building, office, category, manufacturer, model, color, storage, serial_number, inventory_serial, status,
             purchase_date, warranty_until, supplier)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
           RETURNING *`,
          [
            record.name,
            record.email,
            record.building,
            record.office,
            record.category,
            record.manufacturer,
            record.model,
            record.category === 'computer' ? 'שחור' : record.color,
            record.storage,
            record.serialNumber,
            record.category === 'computer' ? record.inventorySerial : null,
            record.status,
            ...purchaseValues(readPurchaseInput(record).values),
          ]
        );

        imported.push(result.rows[0]);
      }

        await txClient.query('COMMIT');
      } catch (err) {
        await txClient.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        txClient.release();
      }

      if (imported.length === 0) {
        return res.status(400).json({
          error: 'לא יובאו רשומות',
          importedCount: 0,
          failedCount: errors.length,
          errors,
        });
      }

      res.status(201).json({
        message: `יובאו ${imported.length} רשומות בהצלחה`,
        importedCount: imported.length,
        failedCount: errors.length,
        errors,
        rows: imported,
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  }
);

router.post('/submit', requireAuth, requireAdmin, async (req, res) => {
  try {
    const {
      name,
      email,
      building,
      office,
      category,
      manufacturer,
      model,
      color,
      storage,
      serialNumber,
      inventorySerial,
      status = 'active',
    } = req.body;

    if (
      !name ||
      !email ||
      !building ||
      !office ||
      !category ||
      !manufacturer ||
      !model ||
      !storage ||
      !serialNumber ||
      !['active', 'scrapped'].includes(status)
    ) {
      return res.status(400).json({ error: 'חסרים נתונים!' });
    }

    if (category === 'phone' && !color) {
      return res.status(400).json({ error: 'חסר צבע לפלאפון!' });
    }

    if (category === 'computer' && !inventorySerial) {
      return res.status(400).json({ error: 'חסר אינוונטר למחשב!' });
    }

    const purchase = readPurchaseInput(req.body);
    if (purchase.error) return res.status(400).json({ error: purchase.error });

    await client.query(
      `INSERT INTO forms
        (name, email, building, office, category, manufacturer, model, color, storage, serial_number, inventory_serial, status,
         purchase_date, warranty_until, supplier)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        name,
        email,
        building,
        office,
        category,
        manufacturer,
        model,
        category === 'computer' ? 'שחור' : color,
        storage,
        serialNumber,
        category === 'computer' ? inventorySerial : null,
        status,
        ...purchaseValues(purchase.values),
      ]
    );
    res.status(201).json({ message: '✅ נשמר בהצלחה!' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/data', requireAuth, async (req, res) => {
  try {
    const result = await client.query('SELECT * FROM forms ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/history/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await client.query(
      `SELECT *
       FROM item_history
       WHERE item_id = $1
       ORDER BY created_at DESC`,
      [id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const changedBy = (req) => req.user?.username || 'admin';

const trimOrNull = (value) => {
  const text = String(value ?? '').trim();
  return text || null;
};

const releasedMessage = (released) =>
  released.length > 0 ? ` · ${released.length} נקודות בקיר שוחררו (הפורט נשמר)` : '';

router.put('/update/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, building, office, inventorySerial, status = 'active' } = req.body;

    if (!name || !email || !building || !office || !['active', 'scrapped'].includes(status)) {
      return res.status(400).json({ error: 'חסרים נתונים לעדכון!' });
    }

    const current = await client.query('SELECT * FROM forms WHERE id = $1', [id]);

    if (current.rowCount === 0) {
      return res.status(404).json({ error: 'הרשומה לא נמצאה' });
    }

    const currentRow = current.rows[0];

    if (currentRow.status === 'available') {
      return res.status(400).json({ error: 'ציוד פנוי משויך לעובד דרך "שיוך לעובד"' });
    }

    if (currentRow.category === 'computer' && !inventorySerial) {
      return res.status(400).json({ error: 'חסר אינוונטר למחשב!' });
    }

    const { row, released } = await withTransaction(async (db) => {
      // Scrapped equipment is no longer on the network. Equipment that moved to another
      // building / office stays with its employee, but the wall points of the office it left
      // keep their port with a note ("היה מחובר: מחשב"); the new office's point is linked later.
      const scrapped = currentRow.status !== 'scrapped' && status === 'scrapped';
      const moved =
        currentRow.status !== 'scrapped' &&
        (String(currentRow.building ?? '').trim() !== String(building).trim() ||
          String(currentRow.office ?? '').trim() !== String(office).trim());
      const releasedPoints =
        scrapped || moved
          ? await releaseEquipmentPoints(db, [currentRow], {
              changedBy: changedBy(req),
              // The employee left the old office if nothing else of theirs remains there.
              employeeLeft: moved,
            })
          : [];

      const result = await db.query(
        `UPDATE forms
         SET name = $1,
             email = $2,
             building = $3,
             office = $4,
             status = $5,
             inventory_serial = CASE WHEN category = 'computer' THEN $6 ELSE inventory_serial END
         WHERE id = $7
         RETURNING *`,
        [name, email, building, office, status, inventorySerial, id]
      );
      const updatedRow = result.rows[0];
      await recordItemHistory(db, currentRow, updatedRow, changedBy(req));
      return { row: updatedRow, released: releasedPoints };
    });

    res.json({
      message: `השינויים נשמרו בהצלחה!${releasedMessage(released)}`,
      row,
      releasedPoints: released,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Equipment returned by an employee (usually when leaving): it becomes available, without
// owner or location, and its wall points keep the port with a note on what was connected.
router.post('/equipment/return', requireAuth, requireAdmin, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
    if (ids.length === 0 || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
      return res.status(400).json({ error: 'לא נבחר ציוד להחזרה' });
    }

    const current = await client.query('SELECT * FROM forms WHERE id = ANY($1::int[])', [ids]);
    if (current.rows.length !== new Set(ids).size) {
      return res.status(404).json({ error: 'חלק מהציוד לא נמצא' });
    }
    const notActive = current.rows.find((row) => row.status !== 'active');
    if (notActive) {
      return res.status(400).json({ error: 'אפשר להחזיר רק ציוד פעיל שמשויך לעובד' });
    }

    const { rows, released } = await withTransaction(async (db) => {
      const releasedPoints = await releaseEquipmentPoints(db, current.rows, {
        changedBy: changedBy(req),
        employeeLeft: true,
      });
      const updatedRows = [];
      for (const before of current.rows) {
        const result = await db.query(
          `UPDATE forms
           SET status = 'available', name = NULL, email = NULL, building = NULL, office = NULL
           WHERE id = $1
           RETURNING *`,
          [before.id]
        );
        updatedRows.push(result.rows[0]);
        await recordItemHistory(db, before, result.rows[0], changedBy(req));
      }
      return { rows: updatedRows, released: releasedPoints };
    });

    res.json({
      message: `${rows.length} פריטים הוחזרו לציוד הפנוי${releasedMessage(released)}`,
      rows,
      releasedPoints: released,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Assigns an available item to an employee.
router.post('/equipment/:id/assign', requireAuth, requireAdmin, async (req, res) => {
  try {
    const name = trimOrNull(req.body?.name);
    const email = trimOrNull(req.body?.email);
    const building = trimOrNull(req.body?.building);
    const office = trimOrNull(req.body?.office);
    if (!name || !email || !building || !office) {
      return res.status(400).json({ error: 'יש למלא שם עובד, דוא"ל, מבנה ומשרד' });
    }

    const current = await client.query('SELECT * FROM forms WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) {
      return res.status(404).json({ error: 'הרשומה לא נמצאה' });
    }
    const before = current.rows[0];
    if (before.status !== 'available') {
      return res.status(400).json({ error: 'אפשר לשייך רק ציוד פנוי' });
    }

    const row = await withTransaction(async (db) => {
      const result = await db.query(
        `UPDATE forms
         SET status = 'active', name = $1, email = $2, building = $3, office = $4
         WHERE id = $5
         RETURNING *`,
        [name, email, building, office, before.id]
      );
      await recordItemHistory(db, before, result.rows[0], changedBy(req));
      return result.rows[0];
    });

    res.json({ message: `הציוד שויך ל${name}`, row });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Marks an item (available or active) as scrapped.
router.post('/equipment/:id/scrap', requireAuth, requireAdmin, async (req, res) => {
  try {
    const current = await client.query('SELECT * FROM forms WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) {
      return res.status(404).json({ error: 'הרשומה לא נמצאה' });
    }
    const before = current.rows[0];
    if (before.status === 'scrapped') {
      return res.status(400).json({ error: 'הציוד כבר מסומן כגרוט' });
    }

    const { row, released } = await withTransaction(async (db) => {
      const releasedPoints = await releaseEquipmentPoints(db, [before], {
        changedBy: changedBy(req),
      });
      const result = await db.query(
        `UPDATE forms SET status = 'scrapped' WHERE id = $1 RETURNING *`,
        [before.id]
      );
      await recordItemHistory(db, before, result.rows[0], changedBy(req));
      return { row: result.rows[0], released: releasedPoints };
    });

    res.json({
      message: `הציוד סומן כגרוט${releasedMessage(released)}`,
      row,
      releasedPoints: released,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/delete/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const current = await client.query('SELECT * FROM forms WHERE id = $1', [id]);
    if (current.rowCount === 0) {
      return res.json({ message: '✅ נמחק בהצלחה!' });
    }

    const released = await withTransaction(async (db) => {
      const releasedPoints = await releaseEquipmentPoints(db, current.rows, {
        changedBy: changedBy(req),
      });
      await db.query('DELETE FROM forms WHERE id = $1', [id]);
      return releasedPoints;
    });
    res.json({ message: `✅ נמחק בהצלחה!${releasedMessage(released)}`, releasedPoints: released });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
