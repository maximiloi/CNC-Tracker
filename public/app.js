// ============================================
// КОНСТАНТЫ
// ============================================

const TOOL_TYPE_NAMES = {
  '2mm_up': '2мм стружка вверх',
  '2mm_down': '2мм стружка вниз',
  '3mm_up': '3мм стружка вверх',
  '3mm_down': '3мм стружка вниз',
  '4mm_up': '4мм стружка вверх',
  '4mm_down': '4мм стружка вниз',
  '4mm_comp': '4мм компрессия',
  '135V': 'V-фреза 135°',
};

// Кэш активных фрез для выбора при загрузке файла
let activeToolsCache = [];
let warehouseCache = [];

// ============================================
// ПЕРЕКЛЮЧЕНИЕ ВКЛАДОК
// ============================================

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document
      .querySelectorAll('.tab')
      .forEach((t) => t.classList.remove('active'));
    document
      .querySelectorAll('.tab-content')
      .forEach((c) => c.classList.remove('active'));

    tab.classList.add('active');
    document.getElementById(tab.dataset.tab).classList.add('active');

    if (tab.dataset.tab === 'dashboard') loadReport();
    if (tab.dataset.tab === 'tools') loadAllTools();
    if (tab.dataset.tab === 'warehouse') loadWarehouse();
    if (tab.dataset.tab === 'purchases') loadForecast();
    if (tab.dataset.tab === 'settings') loadLimits();
  });
});

// ============================================
// ДАШБОРД
// ============================================

async function loadReport() {
  const response = await fetch('/api/report');
  const tools = await response.json();

  const container = document.getElementById('tools-report');
  container.innerHTML = '';

  if (tools.length === 0) {
    container.innerHTML =
      '<p style="text-align: center; color: #999; grid-column: 1/-1;">Нет активных фрез. Добавьте первую во вкладке "Мои фрезы"!</p>';
    return;
  }

  // Группируем по типу
  const grouped = {};
  tools.forEach((tool) => {
    if (!grouped[tool.toolType]) grouped[tool.toolType] = [];
    grouped[tool.toolType].push(tool);
  });

  Object.keys(grouped)
    .sort()
    .forEach((type) => {
      const header = document.createElement('h3');
      header.style.gridColumn = '1 / -1';
      header.style.marginTop = '20px';
      header.textContent = `🔧 ${TOOL_TYPE_NAMES[type] || type}`;
      container.appendChild(header);

      grouped[type].forEach((tool) => {
        const card = document.createElement('div');
        card.className = `tool-card status-${tool.status}`;

        const startDate = new Date(tool.startDate).toLocaleDateString('ru-RU');

        card.innerHTML = `
        <div class="tool-name">${tool.toolLabel}</div>
        <div class="tool-meta">📅 Установлена: ${startDate}</div>
        <div class="progress-bar">
          <div class="progress-fill ${tool.status}" style="width: ${Math.min(tool.percent, 100)}%">
            ${tool.percent.toFixed(0)}%
          </div>
        </div>
        <div class="tool-stats">
          <span>${tool.totalMeters.toFixed(1)}м / ${tool.limit}м</span>
        </div>
      `;

        container.appendChild(card);
      });
    });
}

// ============================================
// МОИ ФРЕЗЫ
// ============================================

let warehouseForToolsCache = [];

// Загрузка склада для выбора при добавлении фрезы
async function loadWarehouseForToolSelect() {
  const response = await fetch('/api/warehouse');
  const items = await response.json();

  // Только позиции с остатком > 0
  warehouseForToolsCache = items.filter((i) => i.quantity > 0);

  const select = document.getElementById('tool-from-warehouse');
  select.innerHTML = '';

  if (warehouseForToolsCache.length === 0) {
    select.innerHTML =
      '<option value="">— На складе нет доступных фрез —</option>';
    document.getElementById('warehouse-hint').textContent =
      '💡 Добавьте позиции во вкладке "Склад" или выберите "Ввести вручную"';
    return;
  }

  // Группируем по типу для удобства
  const grouped = {};
  warehouseForToolsCache.forEach((item) => {
    if (!grouped[item.tool_type]) grouped[item.tool_type] = [];
    grouped[item.tool_type].push(item);
  });

  select.innerHTML = '<option value="">— Выберите фрезу —</option>';

  for (const [type, items] of Object.entries(grouped)) {
    const optgroup = document.createElement('optgroup');
    optgroup.label = TOOL_TYPE_NAMES[type] || type;

    items.forEach((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = `${item.name} (остаток: ${item.quantity})`;
      option.dataset.toolType = item.tool_type;
      option.dataset.name = item.name;
      optgroup.appendChild(option);
    });

    select.appendChild(optgroup);
  }

  document.getElementById('warehouse-hint').textContent = '';
}

// Переключение источника (склад / вручную)
document.querySelectorAll('input[name="tool-source"]').forEach((radio) => {
  radio.addEventListener('change', (e) => {
    const isWarehouse = e.target.value === 'warehouse';

    document.getElementById('warehouse-select-block').style.display =
      isWarehouse ? 'block' : 'none';
    document.getElementById('manual-type-block').style.display = isWarehouse
      ? 'none'
      : 'block';

    // Переключаем обязательность полей
    document.getElementById('tool-from-warehouse').required = isWarehouse;
    document.getElementById('tool-type').required = !isWarehouse;

    if (isWarehouse) {
      loadWarehouseForToolSelect();
    }
  });
});

// Автозаполнение названия при выборе со склада
document
  .getElementById('tool-from-warehouse')
  .addEventListener('change', (e) => {
    const selectedOption = e.target.options[e.target.selectedIndex];
    const labelInput = document.getElementById('tool-label');

    if (selectedOption.value) {
      // Предлагаем название на основе позиции склада
      if (!labelInput.value || labelInput.value.includes('Фреза')) {
        labelInput.value = selectedOption.dataset.name || '';
      }

      // Показываем подсказку
      const item = warehouseForToolsCache.find(
        (i) => i.id === parseInt(selectedOption.value),
      );
      if (item) {
        document.getElementById('warehouse-hint').textContent =
          `📦 После добавления на складе останется: ${item.quantity - 1} шт.`;
      }
    } else {
      document.getElementById('warehouse-hint').textContent = '';
    }
  });

// Добавление новой фрезы
document
  .getElementById('add-tool-form')
  .addEventListener('submit', async (e) => {
    e.preventDefault();

    const source = document.querySelector(
      'input[name="tool-source"]:checked',
    ).value;
    const label = document.getElementById('tool-label').value;
    const start_date = document.getElementById('tool-date').value;
    const notes = document.getElementById('tool-notes').value;

    const payload = { label, start_date, notes };

    if (source === 'warehouse') {
      const warehouseSelect = document.getElementById('tool-from-warehouse');
      const warehouseItemId = parseInt(warehouseSelect.value);

      if (!warehouseItemId) {
        alert('Выберите фрезу со склада!');
        return;
      }

      // Берем тип из выбранной позиции склада
      const selectedOption =
        warehouseSelect.options[warehouseSelect.selectedIndex];
      payload.tool_type = selectedOption.dataset.toolType;
      payload.warehouse_item_id = warehouseItemId;
    } else {
      payload.tool_type = document.getElementById('tool-type').value;
    }

    const response = await fetch('/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const result = await response.json();

    if (result.success) {
      const message =
        source === 'warehouse'
          ? '✅ Фреза добавлена в работу и списана со склада!'
          : '✅ Фреза добавлена в работу!';
      alert(message);

      document.getElementById('add-tool-form').reset();
      document.getElementById('tool-date').value = new Date()
        .toISOString()
        .split('T')[0];
      document.querySelector(
        'input[name="tool-source"][value="warehouse"]',
      ).checked = true;
      document.getElementById('warehouse-select-block').style.display = 'block';
      document.getElementById('manual-type-block').style.display = 'none';

      loadWarehouseForToolSelect();
      loadAllTools();
    } else {
      alert('Ошибка: ' + result.error);
    }
  });

async function loadAllTools() {
  const response = await fetch('/api/tools');
  const tools = await response.json();

  const container = document.getElementById('all-tools-list');
  container.innerHTML = '';

  if (tools.length === 0) {
    container.innerHTML =
      '<p style="text-align: center; color: #999;">Список пуст. Добавьте первую фрезу!</p>';
    return;
  }

  tools.forEach((tool) => {
    const item = document.createElement('div');
    item.className = `tool-list-item status-${tool.status_color}`;

    const startDate = new Date(tool.start_date).toLocaleDateString('ru-RU');

    // Бейдж статуса
    let statusBadge = '';
    if (tool.status === 'active') {
      statusBadge = '<span class="badge badge-active">Активна</span>';
    } else if (tool.status === 'finished') {
      statusBadge = '<span class="badge badge-finished">Закончилась</span>';
    } else {
      statusBadge = '<span class="badge badge-retired">Списана</span>';
    }

    // Бейдж источника
    const sourceBadge = tool.warehouse_item_id
      ? '<span class="badge badge-warehouse">📦 Со склада</span>'
      : '<span class="badge badge-manual">✏️ Вручную</span>';

    const typeName = TOOL_TYPE_NAMES[tool.tool_type] || tool.tool_type;

    // Действия только для активных фрез
    let actionsHtml = '';
    if (tool.status === 'active') {
      actionsHtml = `
        <div class="tool-list-actions">
          <button class="btn btn-small" onclick="resetTool(${tool.id})">🔄 Сброс</button>
          <button class="btn btn-small btn-warning" onclick="finishTool(${tool.id})">⚠️ Закончилась</button>
          <button class="btn btn-small btn-danger" onclick="retireTool(${tool.id})">📦 Списать</button>
        </div>
      `;
    }

    item.innerHTML = `
      <div class="tool-list-info">
        <div class="tool-list-name">${tool.label} ${statusBadge} ${sourceBadge}</div>
        <div class="tool-list-meta">
          ${typeName} | 📅 С ${startDate} | 
          ${tool.total_meters.toFixed(1)}м / ${tool.limit}м (${tool.percent.toFixed(0)}%)
        </div>
        ${tool.notes ? `<div class="tool-list-notes">📝 ${tool.notes}</div>` : ''}
      </div>
      ${actionsHtml}
    `;

    container.appendChild(item);
  });
}

// Пометить фрезу как "закончилась"
async function finishTool(id) {
  const reason = prompt('Комментарий (опционально):', 'Полный износ');
  if (reason === null) return;

  await fetch(`/api/tools/${id}/finish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });

  alert('Фреза помечена как "закончилась". Не забудьте взять новую со склада!');
  loadAllTools();
  loadReport();
}

// Сброс пробега
async function resetTool(id) {
  if (!confirm('Сбросить пробег фрезы? (например, после переточки)')) return;

  await fetch(`/api/tools/${id}/reset`, { method: 'POST' });
  loadAllTools();
  loadReport();
}

// Списание фрезы
async function retireTool(id) {
  const reason = prompt('Причина списания (опционально):');
  if (reason === null) return;

  await fetch(`/api/tools/${id}/retire`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });

  loadAllTools();
  loadReport();
}

// ============================================
// УЧЕТ ЗАПУСКОВ
// ============================================

async function loadActiveTools() {
  const response = await fetch('/api/tools/active');
  const tools = await response.json();

  // Получаем лимиты для отображения в выборе
  const limitsResponse = await fetch('/api/limits');
  const limits = await limitsResponse.json();

  activeToolsCache = tools.map((tool) => ({
    ...tool,
    limit: limits[tool.tool_type] || 500,
  }));

  return activeToolsCache;
}

document.getElementById('upload-form').addEventListener('submit', async (e) => {
  e.preventDefault();

  const fileInput = document.getElementById('tap-file');
  const runsCount = document.getElementById('runs-count').value;

  if (!fileInput.files[0]) {
    alert('Выберите файл!');
    return;
  }

  const formData = new FormData();
  formData.append('tapfile', fileInput.files[0]);

  const response = await fetch('/api/upload', {
    method: 'POST',
    body: formData,
  });

  const result = await response.json();

  if (result.success) {
    await loadActiveTools();
    showAnalysisResult(result, runsCount);
  } else {
    alert('Ошибка: ' + result.error);
  }
});

function showAnalysisResult(result, runsCount) {
  const container = document.getElementById('toolpaths-list');
  container.innerHTML = '';

  const toolpaths = result.toolpaths;
  const toolpathCount = Object.keys(toolpaths).length;

  // Проверяем, есть ли траектории
  if (toolpathCount === 0) {
    container.innerHTML = `
      <div class="info-box info-red">
        ❌ В файле не найдено траекторий. Проверьте, что файл содержит G-код.
      </div>
    `;
    document.getElementById('analysis-result').style.display = 'block';
    return;
  }

  // Проверяем, есть ли активные фрезы
  if (activeToolsCache.length === 0) {
    container.innerHTML = `
      <div class="info-box info-red">
        ❌ <strong>Нет активных фрез!</strong><br>
        Сначала добавьте фрезу во вкладке "🔧 Мои фрезы" 
        (можно взять со склада или ввести вручную).
      </div>
    `;
    document.getElementById('analysis-result').style.display = 'block';
    return;
  }

  // Информация о файле
  const fileInfo = document.createElement('div');
  fileInfo.className = 'file-info-box';
  fileInfo.innerHTML = `
    <div class="file-info-item">
      📄 <strong>Файл:</strong> ${result.filename}
    </div>
    <div class="file-info-item">
      🔁 <strong>Запусков:</strong> ${runsCount}
    </div>
    <div class="file-info-item">
      🛠️ <strong>Траекторий найдено:</strong> ${toolpathCount}
    </div>
  `;
  container.appendChild(fileInfo);

  // Для каждой траектории создаем блок выбора фрезы
  let toolpathIndex = 0;
  for (const [toolId, data] of Object.entries(toolpaths)) {
    toolpathIndex++;

    const item = document.createElement('div');
    item.className = 'toolpath-item';

    // Автоподбор фрезы по типу из имени файла
    const detected = detectToolType(toolId, data.name, result.filename);
    const suggestedTool = activeToolsCache.find(
      (t) => t.tool_type === detected.toolType,
    );

    // Собираем опции с индикацией состояния
    const options = activeToolsCache
      .map((tool) => {
        const selected =
          suggestedTool && suggestedTool.id === tool.id ? 'selected' : '';
        const typeName = TOOL_TYPE_NAMES[tool.tool_type] || tool.tool_type;

        const limit = tool.limit || 500;
        const percent = (tool.total_meters / limit) * 100;

        let statusMark = '🟢';
        let statusText = 'норма';
        if (percent >= 100) {
          statusMark = '🔴';
          statusText = 'ТРЕБУЕТ ЗАМЕНЫ';
        } else if (percent >= 80) {
          statusMark = '🟡';
          statusText = 'скоро замена';
        }

        return `<option value="${tool.id}" ${selected}>
        ${statusMark} ${tool.label} — ${typeName} — ${tool.total_meters.toFixed(0)}/${limit}м (${percent.toFixed(0)}%, ${statusText})
      </option>`;
      })
      .join('');

    item.innerHTML = `
      <div class="toolpath-header">
        <span class="toolpath-badge">Траектория ${toolpathIndex}</span>
        <span class="toolpath-id">${toolId}</span>
      </div>
      
      <div class="toolpath-details">
        <div class="toolpath-detail">
          <span class="detail-label">Название:</span>
          <span class="detail-value">${data.name}</span>
        </div>
        <div class="toolpath-detail">
          <span class="detail-label">📏 Длина траектории:</span>
          <span class="detail-value"><strong>${data.meters.toFixed(2)} м</strong></span>
        </div>
        <div class="toolpath-detail">
          <span class="detail-label">➕ Будет добавлено:</span>
          <span class="detail-value"><strong>${(data.meters * runsCount).toFixed(2)} м</strong> (${data.meters.toFixed(2)}м × ${runsCount} запусков)</span>
        </div>
      </div>
      
      <div class="form-group" style="margin-top: 15px; margin-bottom: 0;">
        <label>🔧 Какая фреза использовалась:</label>
        <select id="tool-select-${toolId}" class="tool-select">
          <option value="">— Не учитывать эту траекторию —</option>
          ${options}
        </select>
      </div>
      
      ${
        suggestedTool
          ? `
        <div class="auto-suggestion">
          💡 Автоматически выбрана фреза "${suggestedTool.label}" на основе имени файла. 
          Измените при необходимости.
        </div>
      `
          : ''
      }
    `;

    container.appendChild(item);
  }

  // Показываем блок
  document.getElementById('analysis-result').style.display = 'block';

  // Прокручиваем к блоку
  document
    .getElementById('analysis-result')
    .scrollIntoView({ behavior: 'smooth' });

  // Обработчик подтверждения
  document.getElementById('confirm-account').onclick = async () => {
    const selections = [];

    for (const [toolId, data] of Object.entries(toolpaths)) {
      const select = document.getElementById(`tool-select-${toolId}`);
      const toolRefId = select.value;

      if (toolRefId) {
        selections.push({
          toolRefId: parseInt(toolRefId),
          meters: data.meters,
        });
      }
    }

    if (selections.length === 0) {
      alert('⚠️ Выберите хотя бы одну фрезу!');
      return;
    }

    const response = await fetch('/api/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: result.filename,
        selections,
        runsCount: parseInt(runsCount),
      }),
    });

    const accountResult = await response.json();

    if (accountResult.success) {
      let message = '✅ Учтено!\n\n';
      accountResult.results.forEach((r) => {
        message += `${r.toolLabel}: +${r.added.toFixed(2)}м → ${r.total.toFixed(1)}м (${r.percent.toFixed(0)}%)\n`;
      });

      if (accountResult.warnings.length > 0) {
        message += '\n⚠️ ВНИМАНИЕ:\n' + accountResult.warnings.join('\n');
      }

      alert(message);

      resetUploadForm();
      document.querySelector('[data-tab="dashboard"]').click();
    }
  };

  // Обработчик отмены
  document.getElementById('cancel-analysis').onclick = () => {
    resetUploadForm();
  };
}

// Сброс формы загрузки
function resetUploadForm() {
  document.getElementById('upload-form').reset();
  document.getElementById('runs-count').value = '1';
  document.getElementById('analysis-result').style.display = 'none';
  document.getElementById('toolpaths-list').innerHTML = '';
}

// Автоопределение типа фрезы из имени файла
function detectToolType(toolId, toolName, filename = '') {
  const searchText = `${toolName} ${filename}`.toUpperCase();

  let diameter = '3';
  if (
    searchText.includes('2MM') ||
    searchText.includes('D2') ||
    toolId === 'T1'
  )
    diameter = '2';
  else if (searchText.includes('4MM') || searchText.includes('D4'))
    diameter = '4';
  else if (searchText.includes('3MM') || searchText.includes('D3'))
    diameter = '3';

  let geometry = 'up';
  if (searchText.includes('DOWN') || searchText.includes('ВНИЗ'))
    geometry = 'down';
  else if (searchText.includes('COMP') || searchText.includes('КОМП'))
    geometry = 'comp';

  if (
    searchText.includes('135') ||
    searchText.includes('V-') ||
    searchText.includes('ГРАВ')
  ) {
    return { toolType: '135V' };
  }

  return { toolType: `${diameter}mm_${geometry}` };
}

// ============================================
// СКЛАД
// ============================================

async function loadWarehouse() {
  const response = await fetch('/api/warehouse');
  warehouseCache = await response.json();

  renderWarehouse(warehouseCache);
  renderLowStockAlert();
}

function renderWarehouse(items) {
  const filter = document.getElementById('warehouse-filter').value;
  let filtered = items;

  if (filter === 'low') {
    filtered = items.filter((i) => i.quantity <= i.min_stock);
  } else if (filter !== 'all') {
    filtered = items.filter((i) => i.tool_type === filter);
  }

  const container = document.getElementById('warehouse-list');

  if (filtered.length === 0) {
    container.innerHTML =
      '<p style="text-align: center; color: #999; padding: 20px;">Склад пуст. Добавьте первую позицию!</p>';
    return;
  }

  let html = `
    <table class="warehouse-table">
      <thead>
        <tr>
          <th>Название</th>
          <th>Артикул</th>
          <th>Тип</th>
          <th>Остаток</th>
          <th>Цена</th>
          <th>Действия</th>
        </tr>
      </thead>
      <tbody>
  `;

  filtered.forEach((item) => {
    const rowClass = item.is_empty ? 'row-empty' : item.is_low ? 'row-low' : '';
    const typeName = TOOL_TYPE_NAMES[item.tool_type] || item.tool_type;

    // Артикул — кликабельный если есть ссылка
    const articleCell = item.url
      ? `<a href="${item.url}" target="_blank" class="article-link" title="Открыть в магазине">${item.article || '—'} 🔗</a>`
      : `<span>${item.article || '—'}</span>`;

    html += `
      <tr class="${rowClass}">
        <td>
          <div class="wh-name">${item.name}</div>
          ${item.notes ? `<div class="wh-notes">📝 ${item.notes}</div>` : ''}
        </td>
        <td>${articleCell}</td>
        <td><span class="type-badge">${typeName}</span></td>
        <td>
          <div class="quantity-control">
            <button class="qty-btn" onclick="changeQuantity(${item.id}, -1)">−</button>
            <span class="qty-value ${item.is_empty ? 'qty-empty' : item.is_low ? 'qty-low' : ''}">${item.quantity}</span>
            <button class="qty-btn" onclick="changeQuantity(${item.id}, 1)">+</button>
          </div>
          <div class="min-stock-hint">мин: ${item.min_stock}</div>
        </td>
        <td>${item.price ? item.price.toFixed(0) + ' ₽' : '—'}</td>
        <td>
          <div class="wh-actions">
            <button class="btn btn-small" onclick="editWarehouseItem(${item.id})">✏️</button>
            <button class="btn btn-small btn-danger" onclick="deleteWarehouseItem(${item.id})">🗑️</button>
          </div>
        </td>
      </tr>
    `;
  });

  html += '</tbody></table>';

  // Итоговая статистика
  const totalItems = filtered.length;
  const totalQty = filtered.reduce((sum, i) => sum + i.quantity, 0);
  const totalValue = filtered.reduce((sum, i) => sum + i.quantity * i.price, 0);
  const lowCount = filtered.filter((i) => i.quantity <= i.min_stock).length;

  html += `
    <div class="warehouse-stats">
      <span>📦 Позиций: <strong>${totalItems}</strong></span>
      <span>🔢 Всего фрез: <strong>${totalQty}</strong></span>
      <span>💰 Стоимость: <strong>${totalValue.toFixed(0)} ₽</strong></span>
      ${lowCount > 0 ? `<span class="stat-warning">⚠️ Заканчиваются: <strong>${lowCount}</strong></span>` : ''}
    </div>
  `;

  container.innerHTML = html;
}

function renderLowStockAlert() {
  const lowItems = warehouseCache.filter((i) => i.quantity <= i.min_stock);
  const alertBox = document.getElementById('low-stock-alert');
  const alertList = document.getElementById('low-stock-list');

  if (lowItems.length === 0) {
    alertBox.style.display = 'none';
    return;
  }

  alertBox.style.display = 'block';
  alertList.innerHTML = lowItems
    .map(
      (item) =>
        `<div>• ${item.name} — остаток: <strong>${item.quantity}</strong> (мин: ${item.min_stock})</div>`,
    )
    .join('');
}

// Изменение количества
async function changeQuantity(id, delta) {
  const response = await fetch(`/api/warehouse/${id}/quantity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ delta }),
  });

  const result = await response.json();
  if (result.success) {
    loadWarehouse();
  }
}

// Добавление позиции на склад
document
  .getElementById('add-warehouse-form')
  .addEventListener('submit', async (e) => {
    e.preventDefault();

    const data = {
      name: document.getElementById('wh-name').value,
      article: document.getElementById('wh-article').value,
      tool_type: document.getElementById('wh-type').value,
      quantity: parseInt(document.getElementById('wh-quantity').value),
      min_stock: parseInt(document.getElementById('wh-min-stock').value),
      url: document.getElementById('wh-url').value,
      price: parseFloat(document.getElementById('wh-price').value) || 0,
      notes: document.getElementById('wh-notes').value,
    };

    const response = await fetch('/api/warehouse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

    const result = await response.json();

    if (result.success) {
      alert('✅ Позиция добавлена на склад!');
      document.getElementById('add-warehouse-form').reset();
      document.getElementById('wh-min-stock').value = '2';
      loadWarehouse();
    } else {
      alert('Ошибка: ' + result.error);
    }
  });

// Редактирование позиции
async function editWarehouseItem(id) {
  const item = warehouseCache.find((i) => i.id === id);
  if (!item) return;

  const newQty = prompt(`Новое количество для "${item.name}":`, item.quantity);
  if (newQty === null) return;

  const quantity = parseInt(newQty);
  if (isNaN(quantity)) {
    alert('Введите число!');
    return;
  }

  await fetch(`/api/warehouse/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...item, quantity }),
  });

  loadWarehouse();
}

// Удаление позиции
async function deleteWarehouseItem(id) {
  const item = warehouseCache.find((i) => i.id === id);
  if (!confirm(`Удалить "${item.name}" со склада?`)) return;

  await fetch(`/api/warehouse/${id}`, { method: 'DELETE' });
  loadWarehouse();
}

// Фильтр склада
document.getElementById('warehouse-filter').addEventListener('change', () => {
  renderWarehouse(warehouseCache);
});

// ============================================
// НАСТРОЙКИ (ЛИМИТЫ)
// ============================================

async function loadLimits() {
  const response = await fetch('/api/limits');
  const limits = await response.json();

  const container = document.getElementById('limits-inputs');
  container.innerHTML = '<div class="limits-grid"></div>';
  const grid = container.querySelector('.limits-grid');

  for (const [toolId, limit] of Object.entries(limits)) {
    const item = document.createElement('div');
    item.className = 'limit-item';

    item.innerHTML = `
      <label>${TOOL_TYPE_NAMES[toolId] || toolId}</label>
      <input type="number" id="limit-${toolId}" value="${limit}" min="1">
    `;

    grid.appendChild(item);
  }
}

document.getElementById('limits-form').addEventListener('submit', async (e) => {
  e.preventDefault();

  const limits = {};
  document.querySelectorAll('[id^="limit-"]').forEach((input) => {
    const toolId = input.id.replace('limit-', '');
    limits[toolId] = parseInt(input.value);
  });

  await fetch('/api/limits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(limits),
  });

  alert('✅ Лимиты сохранены!');
});

// ============================================
// ПРОГНОЗ И ЗАКУПКИ
// ============================================

async function loadForecast() {
  const response = await fetch('/api/forecast');
  const data = await response.json();

  renderPurchaseRecommendations(data.purchaseRecommendations);
  renderForecastList(data.forecast);
}

function renderPurchaseRecommendations(recommendations) {
  const container = document.getElementById('purchase-recommendations');

  if (recommendations.length === 0) {
    container.innerHTML =
      '<p style="text-align: center; color: #4caf50; padding: 20px;">✅ Всё в порядке! Закупки не требуются.</p>';
    return;
  }

  const priorityConfig = {
    critical: { icon: '🚨', label: 'СРОЧНО', color: '#f44336', bg: '#ffebee' },
    urgent: { icon: '⚠️', label: 'ВАЖНО', color: '#ff9800', bg: '#fff8e1' },
    soon: { icon: '📅', label: 'СКОРО', color: '#2196f3', bg: '#e3f2fd' },
  };

  let html = '';

  recommendations.forEach((rec) => {
    const config = priorityConfig[rec.priority];

    // Ссылка на магазин если есть
    const linkHtml = rec.url
      ? `<a href="${rec.url}" target="_blank" class="btn btn-small btn-primary">🛒 Заказать</a>`
      : '<span style="color: #999; font-size: 0.85em;">Нет ссылки</span>';

    html += `
      <div class="purchase-item" style="border-left-color: ${config.color}; background: ${config.bg};">
        <div class="purchase-header">
          <span class="purchase-priority" style="color: ${config.color};">
            ${config.icon} ${config.label}
          </span>
          <span class="purchase-type">${rec.typeName}</span>
        </div>
        <div class="purchase-details">
          <div class="purchase-stat">📦 На складе: <strong>${rec.warehouseQty}</strong> (мин: ${rec.minStock})</div>
          <div class="purchase-stat">🔧 В работе: <strong>${rec.activeCount}</strong> фрез</div>
          ${
            rec.nearestFinish
              ? `<div class="purchase-stat">📅 Ближайшая закончится: <strong>${rec.nearestFinish.daysLeft !== null ? 'через ' + rec.nearestFinish.daysLeft + ' дн.' : 'уже закончилась'}</strong></div>`
              : ''
          }
          <div class="purchase-reason">💡 ${rec.reason}</div>
        </div>
        <div class="purchase-actions">
          ${linkHtml}
          ${rec.article ? `<span class="purchase-article">Артикул: ${rec.article}</span>` : ''}
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

function renderForecastList(forecast) {
  const container = document.getElementById('forecast-list');

  if (forecast.length === 0) {
    container.innerHTML =
      '<p style="text-align: center; color: #999;">Нет активных фрез</p>';
    return;
  }

  // Сортируем по дням до окончания
  const sorted = [...forecast].sort((a, b) => {
    if (a.daysLeft === null) return 1;
    if (b.daysLeft === null) return -1;
    return a.daysLeft - b.daysLeft;
  });

  let html = `
    <table class="forecast-table">
      <thead>
        <tr>
          <th>Фреза</th>
          <th>Тип</th>
          <th>Пробег</th>
          <th>Расход/день</th>
          <th>Осталось</th>
          <th>Закончится</th>
        </tr>
      </thead>
      <tbody>
  `;

  sorted.forEach((item) => {
    const typeName = TOOL_TYPE_NAMES[item.toolType] || item.toolType;
    const rowClass =
      item.status === 'critical'
        ? 'row-empty'
        : item.status === 'warning'
          ? 'row-low'
          : '';

    let daysLeftText = '—';
    let finishDateText = '—';

    if (item.daysLeft !== null) {
      if (item.daysLeft === 0) {
        daysLeftText =
          '<span style="color: #f44336; font-weight: bold;">Закончилась!</span>';
        finishDateText = 'Сегодня';
      } else if (item.daysLeft <= 3) {
        daysLeftText = `<span style="color: #ff9800; font-weight: bold;">${item.daysLeft} дн.</span>`;
        finishDateText = new Date(item.finishDate).toLocaleDateString('ru-RU');
      } else {
        daysLeftText = `${item.daysLeft} дн.`;
        finishDateText = new Date(item.finishDate).toLocaleDateString('ru-RU');
      }
    } else {
      daysLeftText = '<span style="color: #999;">Нет данных</span>';
    }

    html += `
      <tr class="${rowClass}">
        <td><strong>${item.label}</strong></td>
        <td><span class="type-badge">${typeName}</span></td>
        <td>${item.currentMeters.toFixed(1)} / ${item.limit}м</td>
        <td>${item.metersPerDay > 0 ? item.metersPerDay.toFixed(1) + ' м/день' : '—'}</td>
        <td>${daysLeftText}</td>
        <td>${finishDateText}</td>
      </tr>
    `;
  });

  html += '</tbody></table>';
  container.innerHTML = html;
}

// ============================================
// ИНИЦИАЛИЗАЦИЯ
// ============================================

document.getElementById('tool-date').value = new Date()
  .toISOString()
  .split('T')[0];
loadWarehouseForToolSelect();
loadReport();
