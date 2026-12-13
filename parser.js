const fs = require('fs');
const crypto = require('crypto');

/**
 * Парсит .tap файл (формат Mach3) и разделяет на траектории по смене инструмента.
 * Возвращает объект: { T1: { name, meters }, T2: {...} }
 */
function parseTapFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n');

  const toolpaths = {};
  let currentTool = null;
  let currentName = 'Неизвестный инструмент';
  let lastX = null,
    lastY = null;
  let isMetric = true;

  for (const line of lines) {
    const trimmed = line.trim();

    // Пропускаем пустые строки и комментарии
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('(')) {
      // Пытаемся извлечь название инструмента из комментария
      const toolMatch = trimmed.match(/(TOOL|ФРЕЗА)\s*[:#]?\s*(.+)/i);
      if (toolMatch) {
        currentName = toolMatch[2].trim();
      }
      continue;
    }

    // Убираем комментарии из строки
    const cleanLine = trimmed.split('(')[0].split(';')[0].trim();
    const parts = cleanLine.split(/\s+/);

    // Единицы измерения
    if (parts.includes('G20')) isMetric = false;
    if (parts.includes('G21')) isMetric = true;

    // Смена инструмента (T1, T2, T3...)
    for (const part of parts) {
      if (part.startsWith('T') && /^\d+$/.test(part.slice(1))) {
        currentTool = `T${part.slice(1)}`;
        if (!toolpaths[currentTool]) {
          toolpaths[currentTool] = {
            name: currentName,
            meters: 0,
          };
        }
        lastX = null;
        lastY = null;
        break;
      }
    }

    // Если инструмент не определен — создаем дефолтный
    if (!currentTool) {
      currentTool = 'T0';
      toolpaths[currentTool] = {
        name: currentName,
        meters: 0,
      };
    }

    // Рабочие перемещения G1 / G01
    if (parts.includes('G1') || parts.includes('G01')) {
      let x = lastX,
        y = lastY;

      for (const part of parts) {
        if (part.startsWith('X')) {
          const val = parseFloat(part.slice(1));
          if (!isNaN(val)) x = val;
        }
        if (part.startsWith('Y')) {
          const val = parseFloat(part.slice(1));
          if (!isNaN(val)) y = val;
        }
      }

      if (x !== null && y !== null && lastX !== null && lastY !== null) {
        const dist = Math.sqrt((x - lastX) ** 2 + (y - lastY) ** 2);
        toolpaths[currentTool].meters += dist;
      }

      lastX = x;
      lastY = y;
    }

    // Дуги G2/G3 (упрощенный расчет)
    else if (parts.includes('G2') || parts.includes('G3')) {
      let x = lastX,
        y = lastY;

      for (const part of parts) {
        if (part.startsWith('X')) {
          const val = parseFloat(part.slice(1));
          if (!isNaN(val)) x = val;
        }
        if (part.startsWith('Y')) {
          const val = parseFloat(part.slice(1));
          if (!isNaN(val)) y = val;
        }
      }

      if (x !== null && y !== null && lastX !== null && lastY !== null) {
        // Грубая оценка: прямая × 1.2 (дуга длиннее хорды)
        const dist = Math.sqrt((x - lastX) ** 2 + (y - lastY) ** 2) * 1.2;
        toolpaths[currentTool].meters += dist;
      }

      lastX = x;
      lastY = y;
    }

    // Холостые перемещения G0 — сбрасываем координаты
    else if (parts.includes('G0') || parts.includes('G00')) {
      lastX = null;
      lastY = null;
    }
  }

  // Конвертируем в метры
  for (const toolId in toolpaths) {
    let meters = toolpaths[toolId].meters;
    if (!isMetric) {
      meters *= 25.4; // дюймы → мм
    }
    toolpaths[toolId].meters = meters / 1000; // мм → метры
  }

  return toolpaths;
}

/**
 * Вычисляет MD5-хэш файла
 */
function fileHash(filePath) {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('md5').update(content).digest('hex');
}

module.exports = { parseTapFile, fileHash };
