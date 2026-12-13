const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('./database');
const { parseTapFile, fileHash } = require('./parser');
const { showNotification } = require('./notifications');

const app = express();
const PORT = 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Создаем папку для загрузок
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const upload = multer({ dest: 'uploads/' });

// ============================================
// ЛИМИТЫ ИЗНОСА
// ============================================

function loadLimits() {
  const limitsPath = path.join(__dirname, 'limits.json');
  const defaultLimits = {
    '2mm_up': 400,
    '2mm_down': 300,
    '3mm_up': 800,
    '3mm_down': 600,
    '4mm_up': 1000,
    '4mm_down': 750,
    '4mm_comp': 850,
    '135V': 300,
  };

  if (fs.existsSync(limitsPath)) {
    return JSON.parse(fs.readFileSync(limitsPath, 'utf-8'));
  }
  fs.writeFileSync(limitsPath, JSON.stringify(defaultLimits, null, 2));
  return defaultLimits;
}

// ============================================
// ФРЕЗЫ (справочник)
// ============================================

app.get('/api/tools', (req, res) => {
  const tools = db.getAllTools();
  const limits = loadLimits();

  const enriched = tools.map((tool) => {
    const limit = limits[tool.tool_type] || 500;
    const percent = (tool.total_meters / limit) * 100;
    return {
      ...tool,
      limit,
      percent,
      status_color:
        tool.status === 'retired'
          ? 'retired'
          : percent >= 100
            ? 'critical'
            : percent >= 80
              ? 'warning'
              : 'ok',
    };
  });

  res.json(enriched);
});

app.get('/api/tools/active', (req, res) => {
  res.json(db.getActiveTools());
});

app.post('/api/tools', (req, res) => {
  const { label, tool_type, start_date, notes, warehouse_item_id } = req.body;

  if (!label || !tool_type) {
    return res.status(400).json({ error: 'Нужны имя и тип фрезы' });
  }

  try {
    let id;
    const date = start_date || new Date().toISOString().split('T')[0];

    if (warehouse_item_id) {
      // Добавляем со склада (с автоматическим списанием)
      id = db.addToolFromWarehouse(
        label,
        tool_type,
        date,
        warehouse_item_id,
        notes || '',
      );
    } else {
      // Добавляем вручную
      id = db.addTool(label, tool_type, date, notes || '');
    }

    res.json({ success: true, id });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/tools/:id/retire', (req, res) => {
  db.retireTool(req.params.id, req.body.reason || '');
  res.json({ success: true });
});

app.post('/api/tools/:id/reset', (req, res) => {
  db.resetToolMeters(req.params.id);
  res.json({ success: true });
});

// ============================================
// ЗАГРУЗКА .tap ФАЙЛОВ
// ============================================

app.post('/api/upload', upload.single('tapfile'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Файл не загружен' });
    }

    const toolpaths = parseTapFile(req.file.path);

    res.json({
      success: true,
      filename: req.file.originalname,
      filepath: req.file.path,
      toolpaths,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// УЧЕТ ЗАПУСКОВ
// ============================================

app.post('/api/account', (req, res) => {
  try {
    const { filename, selections, runsCount } = req.body;
    const limits = loadLimits();
    const results = [];
    const warnings = [];

    const filePath = path.join(__dirname, 'uploads', filename);
    const fhash = fs.existsSync(filePath)
      ? fileHash(filePath)
      : 'unknown_' + Date.now();

    for (const sel of selections) {
      const { toolRefId, meters } = sel;
      const tool = db.getToolById(toolRefId);

      if (!tool) continue;

      const totalAdded = meters * runsCount;
      const newTotal = db.addMetersToTool(toolRefId, totalAdded);
      db.logRun(filename, fhash, toolRefId, tool.label, meters, runsCount);
      db.updateFavorite(fhash, filename, runsCount);

      const limit = limits[tool.tool_type] || 500;
      const percent = (newTotal / limit) * 100;

      results.push({
        toolLabel: tool.label,
        toolType: tool.tool_type,
        added: totalAdded,
        total: newTotal,
        limit,
        percent,
      });

      if (percent >= 100) {
        warnings.push(
          `🚨 ${tool.label}: ${newTotal.toFixed(1)}м / ${limit}м — ЗАМЕНИТЕ!`,
        );
      }
    }

    if (warnings.length > 0) {
      showNotification('⚠️ ТРЕБУЕТСЯ ЗАМЕНА ФРЕЗ', warnings.join('\n'), true);
    }

    res.json({ success: true, results, warnings });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// ОТЧЕТЫ
// ============================================

app.get('/api/report', (req, res) => {
  const tools = db.getActiveTools();
  const limits = loadLimits();

  const report = tools.map((tool) => {
    const limit = limits[tool.tool_type] || 500;
    const percent = (tool.total_meters / limit) * 100;
    return {
      toolId: tool.id,
      toolLabel: tool.label,
      toolType: tool.tool_type,
      startDate: tool.start_date,
      totalMeters: tool.total_meters,
      limit,
      percent,
      status: percent >= 100 ? 'critical' : percent >= 80 ? 'warning' : 'ok',
    };
  });

  res.json(report);
});

// ============================================
// СКЛАД
// ============================================

app.get('/api/warehouse', (req, res) => {
  const items = db.getWarehouseItems();

  const enriched = items.map((item) => ({
    ...item,
    is_low: item.quantity <= item.min_stock,
    is_empty: item.quantity === 0,
  }));

  res.json(enriched);
});

app.post('/api/warehouse', (req, res) => {
  const { name, tool_type } = req.body;

  if (!name || !tool_type) {
    return res.status(400).json({ error: 'Нужны название и тип фрезы' });
  }

  const id = db.addWarehouseItem(req.body);
  res.json({ success: true, id });
});

app.post('/api/warehouse/:id/quantity', (req, res) => {
  const delta = parseInt(req.body.delta) || 0;
  const newQty = db.updateWarehouseQuantity(req.params.id, delta);
  res.json({ success: true, quantity: newQty });
});

app.put('/api/warehouse/:id', (req, res) => {
  db.updateWarehouseItem(req.params.id, req.body);
  res.json({ success: true });
});

app.delete('/api/warehouse/:id', (req, res) => {
  db.deleteWarehouseItem(req.params.id);
  res.json({ success: true });
});

app.get('/api/warehouse/low-stock', (req, res) => {
  res.json(db.getLowStockItems());
});

// ============================================
// НАСТРОЙКИ (лимиты)
// ============================================

app.get('/api/limits', (req, res) => {
  res.json(loadLimits());
});

app.post('/api/limits', (req, res) => {
  const limitsPath = path.join(__dirname, 'limits.json');
  fs.writeFileSync(limitsPath, JSON.stringify(req.body, null, 2));
  res.json({ success: true });
});

// ============================================
// ЗАПУСК СЕРВЕРА
// ============================================

app.listen(PORT, () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════════════╗');
  console.log('║           🔧 CNC TRACKER v2.0                        ║');
  console.log('╠══════════════════════════════════════════════════════╣');
  console.log(`║   📊 Откройте в браузере: http://localhost:${PORT}      ║`);
  console.log('║   🛑 Остановка: Ctrl+C                               ║');
  console.log('╚══════════════════════════════════════════════════════╝');
  console.log('');
});
