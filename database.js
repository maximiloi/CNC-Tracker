const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'tools.db'));

// ============================================
// ТАБЛИЦЫ
// ============================================

// Фрезы в работе (справочник)
db.exec(`
  CREATE TABLE IF NOT EXISTS tools (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL,
    tool_type TEXT NOT NULL,
    start_date TEXT,
    status TEXT DEFAULT 'active',
    total_meters REAL DEFAULT 0,
    last_used TEXT,
    notes TEXT,
    warehouse_item_id INTEGER REFERENCES warehouse(id)
  )
`);

// Миграция для существующей базы — добавляем колонку если её нет
try {
  db.prepare('SELECT warehouse_item_id FROM tools LIMIT 1').get();
} catch (e) {
  db.exec(
    'ALTER TABLE tools ADD COLUMN warehouse_item_id INTEGER REFERENCES warehouse(id)',
  );
}

// Журнал запусков
db.exec(`
  CREATE TABLE IF NOT EXISTS runs_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_date TEXT,
    tap_file TEXT,
    file_hash TEXT,
    tool_ref_id INTEGER REFERENCES tools(id),
    tool_label TEXT,
    meters_per_run REAL,
    runs_count INTEGER,
    total_meters_added REAL
  )
`);

// Избранные файлы
db.exec(`
  CREATE TABLE IF NOT EXISTS favorites (
    file_hash TEXT PRIMARY KEY,
    filename TEXT,
    total_runs INTEGER DEFAULT 0,
    last_used TEXT
  )
`);

// Склад
db.exec(`
  CREATE TABLE IF NOT EXISTS warehouse (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    article TEXT,
    tool_type TEXT NOT NULL,
    quantity INTEGER DEFAULT 0,
    url TEXT,
    price REAL DEFAULT 0,
    min_stock INTEGER DEFAULT 2,
    notes TEXT,
    created_at TEXT
  )
`);

// ============================================
// ЭКСПОРТ МЕТОДОВ
// ============================================

module.exports = {
  db,

  // === ФРЕЗЫ (справочник) ===

  // Добавление фрезы ВРУЧНУЮ (не со склада)
  addTool(label, toolType, startDate, notes = '') {
    const result = db
      .prepare(
        `
      INSERT INTO tools (label, tool_type, start_date, status, total_meters, notes, warehouse_item_id)
      VALUES (?, ?, ?, 'active', 0, ?, NULL)
    `,
      )
      .run(label, toolType, startDate, notes);
    return result.lastInsertRowid;
  },

  // Добавление фрезы СО СКЛАДА (с автоматическим списанием)
  addToolFromWarehouse(
    label,
    toolType,
    startDate,
    warehouseItemId,
    notes = '',
  ) {
    const transaction = db.transaction(() => {
      // Проверяем наличие на складе
      const warehouseItem = db
        .prepare('SELECT * FROM warehouse WHERE id = ?')
        .get(warehouseItemId);

      if (!warehouseItem) {
        throw new Error('Позиция на складе не найдена');
      }

      if (warehouseItem.quantity <= 0) {
        throw new Error('На складе нет доступных фрез этой позиции');
      }

      // Списываем со склада
      db.prepare(
        'UPDATE warehouse SET quantity = quantity - 1 WHERE id = ?',
      ).run(warehouseItemId);

      // Добавляем фрезу в работу
      const result = db
        .prepare(
          `
        INSERT INTO tools (label, tool_type, start_date, status, total_meters, notes, warehouse_item_id)
        VALUES (?, ?, ?, 'active', 0, ?, ?)
      `,
        )
        .run(label, toolType, startDate, notes, warehouseItemId);

      return result.lastInsertRowid;
    });

    return transaction();
  },

  getAllTools() {
    return db
      .prepare(
        `
      SELECT * FROM tools 
      ORDER BY 
        CASE status 
          WHEN 'active' THEN 1 
          WHEN 'finished' THEN 2 
          WHEN 'retired' THEN 3 
        END,
        tool_type, start_date DESC
    `,
      )
      .all();
  },

  getActiveTools() {
    return db
      .prepare(
        `
      SELECT * FROM tools WHERE status = 'active' ORDER BY tool_type, label
    `,
      )
      .all();
  },

  getToolById(id) {
    return db.prepare('SELECT * FROM tools WHERE id = ?').get(id);
  },

  retireTool(id, reason = '') {
    db.prepare(
      `
      UPDATE tools SET status = 'retired', 
        notes = COALESCE(notes, '') || ' | Списана ' || date('now') || ': ' || ?
      WHERE id = ?
    `,
    ).run(reason, id);
  },

  addMetersToTool(toolId, meters) {
    const now = new Date().toISOString();
    db.prepare(
      `
      UPDATE tools SET total_meters = total_meters + ?, last_used = ?
      WHERE id = ?
    `,
    ).run(meters, now, toolId);

    const tool = db
      .prepare('SELECT total_meters FROM tools WHERE id = ?')
      .get(toolId);
    return tool.total_meters;
  },

  resetToolMeters(id) {
    const now = new Date().toISOString();
    db.prepare(
      `
      UPDATE tools SET total_meters = 0, start_date = ?
      WHERE id = ?
    `,
    ).run(now.split('T')[0], id);
  },
  // Пометить фрезу как "закончилась" (полный износ)
  finishTool(id, reason = '') {
    db.prepare(
      `
      UPDATE tools SET status = 'finished', 
        notes = COALESCE(notes, '') || ' | Закончилась ' || date('now') || ': ' || ?
      WHERE id = ?
    `,
    ).run(reason, id);
  },

  // Получить статистику износа для прогноза
  getToolUsageStats(toolId, days = 14) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffStr = cutoff.toISOString();

    const stats = db
      .prepare(
        `
      SELECT 
        COALESCE(SUM(total_meters_added), 0) as total_meters,
        COUNT(DISTINCT DATE(run_date)) as active_days
      FROM runs_log 
      WHERE tool_ref_id = ? AND run_date > ?
    `,
      )
      .get(toolId, cutoffStr);

    return {
      totalMeters: stats.total_meters,
      activeDays: stats.active_days,
      metersPerDay:
        stats.active_days > 0 ? stats.total_meters / stats.active_days : 0,
    };
  },

  // Получить историю запусков для аналитики
  getRecentRuns(days = 14) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);

    return db
      .prepare(
        `
      SELECT * FROM runs_log 
      WHERE run_date > ?
      ORDER BY run_date DESC
    `,
      )
      .all(cutoff.toISOString());
  },

  // === ЖУРНАЛ ЗАПУСКОВ ===

  logRun(tapFile, fileHash, toolRefId, toolLabel, meters, repeats) {
    const totalAdded = meters * repeats;
    const now = new Date().toISOString();
    db.prepare(
      `
      INSERT INTO runs_log 
      (run_date, tap_file, file_hash, tool_ref_id, tool_label, meters_per_run, runs_count, total_meters_added)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      now,
      tapFile,
      fileHash,
      toolRefId,
      toolLabel,
      meters,
      repeats,
      totalAdded,
    );
  },

  getFileHistory(fileHash) {
    return db
      .prepare(
        `
      SELECT * FROM runs_log WHERE file_hash = ? ORDER BY run_date DESC
    `,
      )
      .all(fileHash);
  },

  // === ИЗБРАННОЕ ===

  updateFavorite(fileHash, filename, runs) {
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT total_runs FROM favorites WHERE file_hash = ?')
      .get(fileHash);
    if (existing) {
      db.prepare(
        'UPDATE favorites SET total_runs = ?, last_used = ? WHERE file_hash = ?',
      ).run(existing.total_runs + runs, now, fileHash);
    } else {
      db.prepare(
        'INSERT INTO favorites (file_hash, filename, total_runs, last_used) VALUES (?, ?, ?, ?)',
      ).run(fileHash, filename, runs, now);
    }
  },

  // === СКЛАД ===

  addWarehouseItem(data) {
    const result = db
      .prepare(
        `
      INSERT INTO warehouse (name, article, tool_type, quantity, url, price, min_stock, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        data.name,
        data.article || '',
        data.tool_type,
        data.quantity || 0,
        data.url || '',
        data.price || 0,
        data.min_stock || 2,
        data.notes || '',
        new Date().toISOString(),
      );
    return result.lastInsertRowid;
  },

  getWarehouseItems() {
    return db
      .prepare(
        `
      SELECT * FROM warehouse ORDER BY tool_type, name
    `,
      )
      .all();
  },

  updateWarehouseQuantity(id, delta) {
    db.prepare(
      `
      UPDATE warehouse SET quantity = MAX(0, quantity + ?) WHERE id = ?
    `,
    ).run(delta, id);
    return db.prepare('SELECT quantity FROM warehouse WHERE id = ?').get(id)
      .quantity;
  },

  updateWarehouseItem(id, data) {
    db.prepare(
      `
      UPDATE warehouse SET 
        name = ?, article = ?, tool_type = ?, quantity = ?,
        url = ?, price = ?, min_stock = ?, notes = ?
      WHERE id = ?
    `,
    ).run(
      data.name,
      data.article || '',
      data.tool_type,
      data.quantity,
      data.url || '',
      data.price || 0,
      data.min_stock || 2,
      data.notes || '',
      id,
    );
  },

  deleteWarehouseItem(id) {
    db.prepare('DELETE FROM warehouse WHERE id = ?').run(id);
  },

  getLowStockItems() {
    return db
      .prepare(
        `
      SELECT * FROM warehouse WHERE quantity <= min_stock ORDER BY quantity
    `,
      )
      .all();
  },
};
