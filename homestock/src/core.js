const HomeStock = (() => {
  const headers = {
    categories: 'category_id,name,group,unit,stock_policy,reorder_point,target_stock,quick_enabled,active,sort_order',
    products: 'product_id,jan,product_name,category_id,units_per_pack,active',
    product_categories: 'product_id,category_id',
    events: 'event_id,request_id,timestamp_utc,actor_id,event_type,category_id,product_id,quantity,unit_snapshot,movement_delta,order_id,source,reference_event_id,note,observed_stock,expected_revision',
    requests: 'request_id,fingerprint,result_id',
    purchases: 'supplier,order_key,line_key,state,category_id,product_id,pack_qty,description,timestamp_utc,actor_id,request_id',
    inventory_log: 'event_id,timestamp_utc,actor_id,category_id,product_id,movement_delta,unit_snapshot,source,reference_event_id,note',
    order_log: 'order_id,category_id,ordered_at,ordered_qty,received_qty,cancelled_qty,remaining_qty,status'
  };
  const legacyHeaders = { categories: headers.categories, products: headers.products };
  headers.categories += ',user,preferred_supplier,purchase_conditions,recommended_url,managed,memo,expiry_date';
  headers.products += ',packaging';
  for (const key of Object.keys(headers)) headers[key] = headers[key].split(',');
  const tables = ['categories', 'products', 'events', 'requests', 'purchases', 'product_categories'];
  const numeric = new Set('reorder_point target_stock sort_order units_per_pack quantity movement_delta observed_stock'.split(' '));
  const booleans = new Set(['quick_enabled', 'active', 'managed']);
  const users = ['利用者A', '利用者B', '利用者C', '家族共用'];
  const suppliers = ['生協', 'マルエツ', 'Amazon', 'その他'];
  const req = (condition, message, code = 'INVALID') => {
    if (!condition) throw Object.assign(new Error(message), { code });
  };
  const str = (value, max = 200) => typeof value === 'string' && value.length <= max && value.trim().length > 0;
  const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
  const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
  const jan = value => typeof value === 'string' && /^(\d{8}|\d{13})$/.test(value);
  const optional = (value, max = 200) => value === '' || str(value, max);
  const webUrl = value => /^https?:\/\/[^\s/]+(?:[^\s]*)$/i.test(value);
  const calendarDate = value => /^\d{4}-\d\d-\d\d$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const utc = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
  const displayUser = name => name === '旧利用者A' ? '利用者A' : name === '旧利用者B' ? '利用者B' : name;
  const categoryLabel = row => row.user === '家族共用' ? row.name : row.name + ' / ' + row.user;
  const categoryDefaults = row => ({ user: '家族共用', preferred_supplier: '', purchase_conditions: '',
    recommended_url: '', managed: row.group !== 'food' && !/トイレットペーパー|^食器用洗剤/.test(row.name),
    memo: '', expiry_date: '', ...row, user: displayUser(row.user ?? '家族共用'),
    name: (row.name ?? '').replace(/^(旧利用者A|利用者A|旧利用者B|利用者B|利用者C)用[ 　]+/, (prefix, owner) =>
      displayUser(owner) === displayUser(row.user) ? '' : prefix) });
  const productDefaults = row => ({ packaging: '', ...row });
  function migrate(db) {
    req(db.product_categories || db.products.every(row => row.category_id), '復元には product_categories.csv が必要です。');
    return { ...db, categories: db.categories.map(categoryDefaults), products: db.products.map(productDefaults),
      purchases: db.purchases ?? [], product_categories: db.product_categories ?? db.products
        .filter(row => row.category_id).map(({ product_id, category_id }) => ({ product_id, category_id })) };
  }

  function parseCsv(input) {
    req(typeof input === 'string', 'CSVが必要です。');
    const text = input.replace(/^\uFEFF/, '');
    const rows = [];
    let row = [], cell = '', state = 'start';
    const field = () => { row.push(cell); cell = ''; state = 'start'; };
    const line = () => { field(); rows.push(row); row = []; };
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (state === 'quoted') {
        if (char !== '"') cell += char;
        else if (text[i + 1] === '"') { cell += '"'; i++; }
        else state = 'closed';
      } else if (char === ',') field();
      else if (char === '\r' || char === '\n') {
        line();
        if (char === '\r' && text[i + 1] === '\n') i++;
      } else if (char === '"' && state === 'start') state = 'quoted';
      else {
        req(state !== 'closed' && char !== '"', 'CSVの引用符が不正です。');
        cell += char;
        state = 'plain';
      }
    }
    req(state !== 'quoted', 'CSVの引用符が閉じていません。');
    if (row.length || state !== 'start') line();
    return rows;
  }

  function decode(table, rows) {
    const legacy = legacyHeaders[table]?.split(',');
    if (legacy && JSON.stringify(rows[0]) === JSON.stringify(legacy)) {
      const convert = table === 'categories' ? categoryDefaults : productDefaults;
      return decodeRows(table, rows.slice(1), legacy).map(convert);
    }
    const columns = headers[table];
    req(JSON.stringify(rows[0]) === JSON.stringify(columns), table + ' のヘッダーが不正です。');
    return decodeRows(table, rows.slice(1), columns);
  }

  function decodeRows(table, rows, columns) {
    return rows.map((row, index) => {
      req(row.length === columns.length, table + ' の列数が不正です（' + (index + 2) + '行）。');
      return Object.fromEntries(columns.map((key, i) => {
        const value = String(row[i]);
        if ((numeric.has(key) || key === 'pack_qty') && !(['observed_stock', 'pack_qty'].includes(key) && value === '')) {
          req(/^-?\d+$/.test(value), key + ' は整数が必要です。');
          return [key, Number(value)];
        }
        if (booleans.has(key)) {
          req(value === 'true' || value === 'false', key + ' は true/false が必要です。');
          return [key, value === 'true'];
        }
        return [key, value];
      }));
    });
  }

  function csv(table, rows, excel = false) {
    const escape = value => {
      const cell = excel && typeof value === 'string' && /^(?:\s*[=+\-@]|[\t\r\n])/.test(value) ? "'" + value : String(value);
      return /[",\r\n]/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell;
    };
    return (excel ? '\uFEFF' : '') + [headers[table], ...rows.map(row => headers[table].map(key => row[key] ?? ''))]
      .map(row => row.map(escape).join(',')).join('\r\n') + '\r\n';
  }

  function category(row) {
    req(id(row.category_id) && str(row.name) && str(row.unit, 20)
      && ['daily', 'food', 'other', 'medicine'].includes(row.group) && ['reserve', 'open_count'].includes(row.stock_policy)
      && integer(row.reorder_point) && integer(row.target_stock, row.reorder_point)
      && typeof row.quick_enabled === 'boolean' && typeof row.active === 'boolean'
      && Number.isSafeInteger(row.sort_order), 'カテゴリの設定値を確認してください。');
    req(users.includes(row.user) && ['', ...suppliers].includes(row.preferred_supplier)
      && optional(row.purchase_conditions, 1000) && optional(row.memo, 1000)
      && (row.recommended_url === '' || (str(row.recommended_url, 1000) && webUrl(row.recommended_url)))
      && typeof row.managed === 'boolean' && (row.expiry_date === '' || (row.group === 'medicine' && calendarDate(row.expiry_date))),
    '利用者・購入条件・URL・使用期限を確認してください。');
  }

  const linkKey = (productId, categoryId) => JSON.stringify([productId, categoryId]);
  const linked = (db, productId, categoryId) => db.product_categories.some(row =>
    row.product_id === productId && row.category_id === categoryId);

  function requireSameUnit(product, first, other) {
    req(first.unit === other.unit, 'JAN ' + product.jan + ' の対応カテゴリは管理単位を統一してください（'
      + categoryLabel(first) + '：' + first.unit + '、' + categoryLabel(other) + '：' + other.unit + '）。');
  }

  const sameProductDetails = (a, b) => headers.products.every(key => key === 'category_id' || a[key] === b[key]);

  function project(db) {
    db = migrate(db);
    const categories = new Map(), products = new Map(), jans = new Set();
    const events = new Map(), requests = new Set(), orders = new Map(), inventory = new Map();
    for (const row of db.categories.map(categoryDefaults)) {
      category(row);
      req(!categories.has(row.category_id), 'カテゴリIDが重複しています。');
      categories.set(row.category_id, row);
      inventory.set(row.category_id, { ...row, on_hand: 0, open_order_qty: 0, revision: 'INITIAL', last_count_at: '' });
    }
    for (const row of db.products.map(productDefaults)) {
      req(id(row.product_id) && jan(row.jan) && str(row.product_name)
        && integer(row.units_per_pack, 1) && optional(row.packaging) && typeof row.active === 'boolean', '商品設定・カテゴリ参照を確認してください。');
      req(!products.has(row.product_id) && !jans.has(row.jan), '商品IDまたはJANが重複しています。');
      products.set(row.product_id, row);
      jans.add(row.jan);
    }
    const links = new Set(), firstCategory = new Map();
    for (const link of db.product_categories) {
      const key = linkKey(link.product_id, link.category_id);
      req(products.has(link.product_id) && categories.has(link.category_id) && !links.has(key),
        '商品とカテゴリの対応が不正または重複しています。');
      const current = categories.get(link.category_id);
      const first = firstCategory.get(link.product_id);
      if (first) requireSameUnit(products.get(link.product_id), first, current);
      else firstCategory.set(link.product_id, current);
      links.add(key);
    }
    req(firstCategory.size === products.size, 'すべての商品に対応カテゴリが必要です。');
    for (const event of db.events) {
      const { event_id, request_id, event_type, order_id, quantity, movement_delta, observed_stock, expected_revision } = event;
      const item = inventory.get(event.category_id);
      const product = products.get(event.product_id);
      req(id(event_id) && event_id !== 'INITIAL' && id(request_id) && id(event.actor_id)
        && !events.has(event_id) && !requests.has(request_id), 'イベントIDまたはリクエストIDが不正・重複です。');
      req(utc(event.timestamp_utc), 'UTC時刻が不正です。');
      req(item && item.unit === event.unit_snapshot && (!event.product_id || (product && links.has(linkKey(product.product_id, item.category_id))))
        && (!event.reference_event_id || events.get(event.reference_event_id)?.category_id === item.category_id)
        && ['quick', 'manual', 'jan', 'count', 'order', 'dot_proposal', 'import'].includes(event.source)
        && typeof event.note === 'string' && event.note.length <= 1000, 'イベントの参照・単位・入力元が不正です。');
      req(integer(quantity, event_type === 'ADJUST' ? 0 : 1), '数量は指定範囲の整数で入力してください。');
      if (event_type !== 'ADJUST') req(observed_stock === '' && expected_revision === '', '棚卸項目が不正です。');
      let delta = 0;
      switch (event_type) {
        case 'IN': delta = quantity; break;
        case 'OUT': delta = -quantity; break;
        case 'ADJUST':
          req(expected_revision === item.revision, '在庫が更新されました。現物を再確認してください。', 'STALE');
          req(integer(observed_stock), '実数を確認してください。');
          delta = observed_stock - item.on_hand;
          req(quantity === Math.abs(delta), '棚卸差分が不正です。');
          item.last_count_at = event.timestamp_utc;
          break;
        case 'ORDER':
          req(id(order_id) && !orders.has(order_id), '発注IDが不正・重複です。');
          orders.set(order_id, { order_id, category_id: item.category_id, ordered_at: event.timestamp_utc,
            ordered_qty: quantity, received_qty: 0, cancelled_qty: 0, remaining_qty: quantity });
          item.open_order_qty += quantity;
          break;
        case 'RECEIVE':
        case 'CANCEL': {
          const order = orders.get(order_id);
          req(order && order.category_id === item.category_id && quantity <= order.remaining_qty, '未納残数を超えているか、発注先が不正です。');
          order.remaining_qty -= quantity;
          item.open_order_qty -= quantity;
          if (event_type === 'RECEIVE') { order.received_qty += quantity; delta = quantity; }
          else order.cancelled_qty += quantity;
          break;
        }
        default: req(false, 'イベント種別が不正です。');
      }
      if (['IN', 'OUT', 'ADJUST'].includes(event_type)) req(!order_id, '発注IDが不正です。');
      req(delta === movement_delta, '在庫差分が不正です。');
      item.on_hand += delta;
      req(integer(item.on_hand), '在庫が不足しています。実数を確認してください。');
      req(integer(item.open_order_qty) && integer(item.on_hand + item.open_order_qty), '在庫と未納残の合計が上限を超えます。');
      item.revision = event_id;
      events.set(event_id, event);
      requests.add(request_id);
    }
    const purchases = purchaseView(db.purchases, inventory, links);
    const planned = new Set(purchases.filter(row => row.state === 'ordered').map(row => row.category_id));
    for (const item of inventory.values()) {
      item.effective_stock = item.on_hand + item.open_order_qty;
      item.suggested_qty = item.active && item.effective_stock <= item.reorder_point ? Math.max(0, item.target_stock - item.effective_stock) : 0;
      item.status = item.suggested_qty ? 'LOW' : item.open_order_qty && item.on_hand <= item.reorder_point ? 'WAITING' : 'OK';
      item.stockout = item.on_hand === 0;
      item.managed = item.managed && item.group !== 'food';
      item.purchase_status = item.on_hand > item.reorder_point ? 'OK' : item.open_order_qty || planned.has(item.category_id) ? 'WAITING' : 'LOW';
    }
    for (const order of orders.values()) {
      order.status = order.remaining_qty ? (order.received_qty ? 'PARTIAL' : 'OPEN') : (order.received_qty ? 'CLOSED' : 'CANCELLED');
    }
    return { inventory: [...inventory.values()].sort((a, b) => a.sort_order - b.sort_order),
      orders: [...orders.values()], purchases, inventory_log: db.events.filter(event => event.movement_delta !== 0) };
  }

  function validateRequests(db) {
    const ids = new Set();
    const events = new Map(db.events.map(event => [event.request_id, event.event_id]));
    for (const row of db.requests) {
      req(id(row.request_id) && id(row.result_id) && str(row.fingerprint, 100000) && !ids.has(row.request_id)
        && (!events.has(row.request_id) || events.get(row.request_id) === row.result_id), '再送記録に不整合があります。');
      ids.add(row.request_id);
    }
    req((db.purchases ?? []).every(row => ids.has(row.request_id)), '購入履歴に対応する再送記録がありません。');
  }

  function restore(files) {
    const db = migrate(Object.fromEntries(tables.filter(key => key !== 'product_categories' || files[key])
      .map(key => [key, ['requests', 'purchases'].includes(key) && !files[key] ? [] : decode(key, parseCsv(files[key]))])));
    project(db);
    validateRequests(db);
    return db;
  }

  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
  }

  function authorize(actor, admin = false) {
    req(actor && id(actor.user_id) && ['admin', 'member'].includes(actor.role), 'アクセスが許可されていません。', 'FORBIDDEN');
    req(!admin || actor.role === 'admin', '管理者権限が必要です。', 'FORBIDDEN');
  }

  const purchaseKey = row => JSON.stringify([row.supplier, row.order_key, row.line_key]);
  const purchaseStates = ['ordered', 'delivered', 'store_purchase', 'cancelled', 'delayed', 'missing'];
  const transitions = {
    ordered: ['delivered', 'cancelled', 'delayed', 'missing'],
    delayed: ['ordered', 'delivered', 'cancelled', 'missing'],
    missing: ['ordered', 'delivered', 'cancelled', 'delayed']
  };
  const intake = state => ['delivered', 'store_purchase'].includes(state);
  function samePurchase(a, b) {
    return headers.purchases.slice(0, 8).every(key => a[key] === b[key]);
  }

  function purchaseView(rows, inventory, links) {
    const latest = new Map();
    for (const row of rows) {
      const old = latest.get(purchaseKey(row));
      req(suppliers.includes(row.supplier) && str(row.order_key, 100) && str(row.line_key, 100)
        && purchaseStates.includes(row.state) && inventory.has(row.category_id)
        && (!row.product_id || links.has(linkKey(row.product_id, row.category_id)))
        && optional(row.description) && (row.pack_qty === '' || integer(row.pack_qty, 1))
        && (!intake(row.state) || (row.product_id && row.pack_qty !== ''))
        && id(row.actor_id) && id(row.request_id) && utc(row.timestamp_utc), '購入履歴の項目を確認してください。');
      req(!old || (old.category_id === row.category_id && (!old.product_id || old.product_id === row.product_id)
        && transitions[old.state]?.includes(row.state)), '購入明細の状態を更新できません。', 'CONFLICT');
      latest.set(purchaseKey(row), row);
    }
    return [...latest.values()];
  }

  function parsePurchases(input) {
    req(typeof input === 'string' && input.length <= 50000, '取込データは50,000文字以内です。');
    const empty = value => value == null || value === '';
    let rows;
    if (input.trimStart().startsWith('{')) {
      const envelope = JSON.parse(input.trimStart());
      req(envelope.version === 1, '取込形式の version は 1 を指定してください。');
      rows = envelope.lines;
    } else {
      const [columns, ...records] = parseCsv(input);
      req(JSON.stringify(columns) === JSON.stringify(importColumns), '取込CSVのヘッダーを確認してください。');
      rows = records.map(record => {
        req(record.length === columns.length, '取込CSVの列数を確認してください。');
        return Object.fromEntries(columns.map((key, index) => [key, key === 'pack_qty' && record[index] !== ''
          ? (/^\d+$/.test(record[index]) ? Number(record[index]) : NaN) : record[index]]));
      });
    }
    req(Array.isArray(rows) && rows.length > 0 && rows.length <= 50, '取込は1～50明細です。');
    return rows.map(row => {
      req(row && suppliers.includes(row.supplier) && str(row.order_key, 100) && str(row.line_key, 100)
        && purchaseStates.includes(row.state) && (empty(row.jan) || jan(row.jan))
        && (empty(row.category_id) || id(row.category_id)) && optional(row.description ?? '')
        && (empty(row.pack_qty) || integer(row.pack_qty, 1)), '取込明細の項目を確認してください。');
      return row;
    });
  }
  const importColumns = ['supplier', 'order_key', 'line_key', 'state', 'jan', 'category_id', 'pack_qty', 'description'];

  function executeBatch(db, actor, action, now) {
    req(action.request_id.length <= 75 && Array.isArray(action.lines) && action.lines.length > 0 && action.lines.length <= 50,
      '一括処理は1～50明細です。');
    const view = project(db);
    let next = { ...db, purchases: db.purchases ?? [] };
    let stagedEvents = 0;
    function record(type, fields) {
      const request_id = 'b-' + action.request_id + '-' + (++stagedEvents);
      const eventResult = execute(next, actor, { ...fields, type, request_id }, now);
      req(!eventResult.replayed, '一括処理の履歴IDが重複しています。', 'CONFLICT');
      next = { ...next, events: eventResult.db.events };
    }
    if (action.type === 'initial_count') {
      authorize(actor, true);
      req(Array.isArray(action.products) && action.products.length <= 50, '商品登録候補を確認してください。');
      const candidates = new Map();
      const links = new Map();
      for (const entry of action.products) {
        req(entry && typeof entry === 'object', '商品登録候補を確認してください。');
        const row = productDefaults(Object.fromEntries(headers.products.filter(key => entry[key] !== undefined)
          .map(key => [key, entry[key]])));
        const categoryIds = entry.category_ids ?? [entry.category_id];
        req(Array.isArray(categoryIds) && categoryIds.length > 0 && categoryIds.length <= 50, '対応カテゴリを確認してください。');
        const existing = candidates.get(row.jan);
        req(!existing || sameProductDetails(existing, row), '同一JANの商品登録候補の内容が一致しません。');
        req(!db.products.some(old => old.jan === row.jan || old.product_id === row.product_id),
          'JANまたは商品IDが登録済みです。商品を確認してください。', 'STALE');
        candidates.set(row.jan, row);
        for (const category_id of categoryIds) {
          req(view.inventory.some(item => item.category_id === category_id && item.active && item.managed),
            '商品登録候補のカテゴリが変更されました。', 'STALE');
          links.set(linkKey(row.product_id, category_id), { product_id: row.product_id, category_id });
        }
      }
      const newLinks = [...links.values()];
      const productRows = [...candidates.values()].map(row => {
        const categoryIds = newLinks.filter(link => link.product_id === row.product_id);
        return { ...row, category_id: categoryIds.length === 1 ? categoryIds[0].category_id : '' };
      });
      const seen = new Set();
      next.products = [...db.products, ...productRows];
      if (newLinks.length) next.product_categories = [...db.product_categories, ...newLinks];
      for (const line of action.lines) {
        req(line && typeof line === 'object', '棚卸明細を確認してください。');
        const item = view.inventory.find(row => row.category_id === line.category_id);
        req(item?.managed && !seen.has(line.category_id), 'カテゴリごとに棚卸を1件にまとめてください。');
        seen.add(line.category_id);
        if (line.purchase_conditions != null) {
          req(item.purchase_conditions === line.expected_purchase_conditions, '購入条件が更新されました。', 'STALE');
          next.categories = next.categories.map(row => row.category_id === item.category_id
            ? { ...categoryDefaults(row), purchase_conditions: line.purchase_conditions } : row);
        }
        if (line.expiry_date != null) {
          req(item.expiry_date === line.expected_expiry_date, '使用期限が更新されました。', 'STALE');
          next.categories = next.categories.map(row => row.category_id === item.category_id
            ? { ...categoryDefaults(row), expiry_date: line.expiry_date } : row);
        }
        let quantity = line.quantity;
        if (line.packs != null) {
          req(line.quantity == null && Array.isArray(line.packs) && line.packs.length, '実数とスキャンの方式を確認してください。');
          const products = new Set();
          quantity = line.packs.reduce((sum, pack) => {
            req(pack && typeof pack === 'object', 'スキャン明細を確認してください。');
            const row = next.products.find(entry => entry.product_id === pack.product_id);
            req(row?.active && linked(next, row.product_id, item.category_id) && row.units_per_pack === pack.units_per_pack,
              '商品または入数が変更されました。', 'STALE');
            req(!products.has(row.product_id) && integer(pack.count, 1), 'スキャン数量を確認してください。');
            products.add(row.product_id);
            return sum + pack.count * row.units_per_pack;
          }, 0);
        }
        record('ADJUST', { category_id: item.category_id, unit: line.unit, quantity,
          expected_revision: line.expected_revision, source: 'count', note: '初期棚卸' });
      }
      req(newLinks.every(row => seen.has(row.category_id)), '商品登録候補に対応する棚卸がありません。');
    } else {
      const latest = new Map(view.purchases.map(row => [purchaseKey(row), row]));
      const added = [];
      const seen = new Set();
      for (const line of action.lines) {
        req(line && typeof line === 'object', '購入明細を確認してください。');
        const { supplier, order_key, line_key, state } = line;
        const item = view.inventory.find(row => row.category_id === line.category_id);
        const row = { supplier, order_key, line_key, state, category_id: line.category_id,
          product_id: line.product_id ?? '', pack_qty: line.pack_qty ?? '', description: line.description ?? '',
          timestamp_utc: now, actor_id: actor.user_id, request_id: action.request_id };
        const key = purchaseKey(row);
        req(!seen.has(key), '取込内で同じ購入明細が重複しています。');
        seen.add(key);
        const old = latest.get(key);
        if (old && samePurchase(old, row)) continue;
        if (line.imported === true && (db.purchases ?? []).some(previous =>
          purchaseKey(previous) === key && samePurchase(previous, row))) continue;
        if (!intake(state)) authorize(actor, true);
        req(item?.active && item.managed, '管理対象のカテゴリを確認してください。');
        if (line.manual_plan === true) req(item.purchase_status === 'LOW' && item.revision === line.expected_revision,
          '購入候補が更新されました。一覧を確認してください。', 'STALE');
        if (line.expected_state != null) req(old?.state === line.expected_state,
          '注文の状態が更新されました。一覧を確認してください。', 'STALE');
        if (row.product_id || (line.jan && db.products.some(product => product.jan === line.jan))) req(db.products.some(product => product.active && product.product_id === row.product_id
          && (!line.jan || line.jan === product.jan) && linked(db, product.product_id, row.category_id)), 'JAN・商品・カテゴリの対応を確認してください。');
        if (intake(state)) {
          req(row.product_id && integer(row.pack_qty, 1), '商品と購入パック数を確認してください。');
          record('IN', { category_id: row.category_id, unit: line.unit, quantity: row.pack_qty,
            product_id: row.product_id, units_per_pack: line.units_per_pack, source: 'import',
            note: row.supplier + ' / ' + row.order_key + ' / ' + row.line_key });
        }
        added.push(row);
      }
      next.purchases = added.length ? [...next.purchases, ...added] : next.purchases;
    }
    return next;
  }

  function execute(db, actor, action, now, digest = value => value) {
    const { type, request_id } = action;
    if (!db.product_categories) db = migrate(db);
    authorize(actor, ['ORDER', 'CANCEL', 'categories', 'products', 'restore'].includes(type));
    req(id(request_id), 'リクエストIDが不正です。');
    const fingerprint = JSON.stringify([actor.user_id, type, digest(JSON.stringify(canonical(action)))]);
    req(fingerprint.length <= 100000, '入力が長すぎます。');
    const previous = db.requests.find(row => row.request_id === request_id);
    if (previous) {
      req(previous.fingerprint === fingerprint, '同じリクエストIDに別の入力が指定されました。', 'CONFLICT');
      return { db, result_id: previous.result_id, replayed: true };
    }
    req(!db.events.some(event => event.request_id === request_id), 'このリクエストIDは履歴に存在します。', 'CONFLICT');
    let next = { ...db };
    let result_id = request_id;
    if (type === 'restore') {
      req(tables.every(key => !db[key].length), '復元には空の保存先が必要です。');
      next = restore(action.files);
      req(!next.requests.some(row => row.request_id === request_id) && !next.events.some(row => row.request_id === request_id), '復元IDが重複しています。');
    } else if (type === 'categories' || type === 'products') {
      const key = type === 'categories' ? 'category_id' : 'product_id';
      const supplied = Object.fromEntries(headers[type].filter(column => action.row[column] !== undefined).map(column => [column, action.row[column]]));
      const mode = action.mode ?? 'create';
      req(mode === 'create' || mode === 'edit', '新規登録か編集かを指定してください。');
      let recordId = supplied[key];
      if (mode === 'create' && (recordId == null || recordId === '')) {
        const base = (type === 'categories' ? 'cat_' : 'prod_') + request_id.slice(0, 80);
        recordId = base;
        for (let suffix = 2; db[type].some(entry => entry[key] === recordId); suffix++) recordId = base + '_' + suffix;
      }
      const existing = db[type].find(entry => entry[key] === recordId);
      req(mode === 'edit' ? Boolean(existing) && action.edit_id === recordId : !existing,
        mode === 'edit' ? '編集するレコードを確認してください。' : 'IDが既に使われています。', 'CONFLICT');
      if (type === 'products') {
        const categoryIds = action.category_ids ?? (supplied.category_id ? [supplied.category_id]
          : db.product_categories.filter(link => link.product_id === recordId).map(link => link.category_id));
        req(Array.isArray(categoryIds) && categoryIds.length > 0, '対応カテゴリを選んでください。');
        // Keep the legacy CSV column for compatibility. Operations use the link table.
        supplied.category_id = categoryIds.length === 1 ? categoryIds[0] : '';
        next.product_categories = [...db.product_categories.filter(link => link.product_id !== recordId),
          ...categoryIds.map(category_id => ({ product_id: recordId, category_id }))];
      }
      const row = (type === 'categories' ? categoryDefaults : productDefaults)({ ...existing, ...supplied, [key]: recordId });
      if (type === 'categories' && existing && existing.user !== row.user
        && [db.events, db.purchases ?? []].some(rows => rows.some(entry => entry.category_id === recordId))) {
        req(action.confirm_user_change?.from === existing.user && action.confirm_user_change?.to === row.user,
          '利用者を変更すると在庫・購入記録・履歴の表示先が変わります。変更前後を確認してください。', 'STALE');
      }
      result_id = row[key];
      next[type] = existing ? db[type].map(old => old[key] === result_id ? row : old) : [...db[type], row];
    } else if (type === 'purchase_batch' || type === 'initial_count') {
      next = executeBatch(db, actor, action, now);
    } else {
      const item = project(db).inventory.find(row => row.category_id === action.category_id);
      req(item && (item.active || ['RECEIVE', 'CANCEL'].includes(type)), '利用できるカテゴリを選んでください。');
      req(action.unit === item.unit, '管理単位が変更されました。画面を開き直してください。', 'STALE');
      req(action.source !== 'dot_proposal', 'メモ提案の取り込みは未対応です。');
      const product = db.products.find(row => row.product_id === action.product_id);
      if (action.product_id) req(['IN', 'OUT'].includes(type) && product?.active && linked(db, product.product_id, item.category_id)
        && action.units_per_pack === product.units_per_pack, '商品または入数が変更されました。再確認してください。', 'STALE');
      if (type === 'ORDER') req(action.expected_revision === item.revision
        && action.expected_suggested === item.suggested_qty, '購入候補が更新されました。数量を再確認してください。', 'STALE');
      req(integer(action.quantity, type === 'ADJUST' ? 0 : 1), '数量は指定範囲の整数で入力してください。');
      let quantity = action.quantity * (product?.units_per_pack ?? 1);
      let observed_stock = '', expected_revision = '', delta = 0;
      if (type === 'ADJUST') {
        observed_stock = quantity;
        expected_revision = action.expected_revision;
        delta = observed_stock - item.on_hand;
        quantity = Math.abs(delta);
      }
      if (type === 'IN' || type === 'RECEIVE') delta = quantity;
      if (type === 'OUT') delta = -quantity;
      result_id = 'e-' + request_id;
      const event = { event_id: result_id, request_id, timestamp_utc: now, actor_id: actor.user_id, event_type: type,
        category_id: item.category_id, product_id: action.product_id || '', quantity, unit_snapshot: item.unit,
        movement_delta: delta, order_id: type === 'ORDER' ? result_id : action.order_id || '',
        source: action.source || 'manual', reference_event_id: action.reference_event_id || '', note: action.note ?? '',
        observed_stock, expected_revision };
      next.events = [...db.events, event];
    }
    next.requests = [...next.requests, { request_id, fingerprint, result_id }];
    project(next);
    validateRequests(next);
    return { db: next, result_id, replayed: false };
  }

  function backup(db, now) {
    db = migrate(db);
    const files = Object.fromEntries(tables.map(key => [key + '.csv', csv(key, db[key])]));
    const view = project(db);
    for (const key of ['inventory_log', 'order_log']) files[key + '.excel.csv'] = csv(key, key === 'order_log' ? view.orders : view[key], true);
    for (const key of ['categories', 'products', 'events']) files[key + '.excel.csv'] = csv(key, db[key], true);
    files['manifest.json'] = JSON.stringify({ version: '3', exported_at_utc: now,
      row_counts: Object.fromEntries(tables.map(key => [key, db[key].length])) }, null, 2);
    return files;
  }

  return { headers, tables, decode, parseCsv, csv, restore, project, execute, authorize, backup, req, jan, canonical,
    migrate, users, displayUser, categoryLabel, suppliers, webUrl, legacyHeaders, purchaseKey, purchaseStates, parsePurchases,
    requireSameUnit, sameProductDetails };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = HomeStock;
