(() => {
  const api = window.stockApi;
  const app = document.querySelector('#app');
  const notice = document.querySelector('#notice');
  const recovery = document.querySelector('#recovery');
  const storage = 'homestock-uat-v031-pending-v1';
  const labels = { IN: '入庫', OUT: '出庫', ADJUST: '棚卸補正', ORDER: '発注済み登録', RECEIVE: '受領', CANCEL: '残数取消' };
  const H = HomeStock;
  const status = { LOW: '要購入', WAITING: '補充予定', OK: '在庫あり', OPEN: '未納', PARTIAL: '一部受領', CLOSED: '消込済み', CANCELLED: '取消済み' };
  const purchaseLabels = { ordered: '補充予定', delivered: '受領済み', store_purchase: '店頭購入', delayed: '配送遅延',
    missing: '未納', cancelled: '取消済み' };
  const date = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' });
  let data, busy = false, filter = '', form = null, editing = null, userFilter = '', supplierFilter = '';
  let purchaseDraft = [], countJan = '', countCategory = '', editingCount = false, countReview = false, camera;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const btn = (label, action, value = '', primary = false) =>
    '<button type="button" class="' + (primary ? 'primary' : '') + '" data-action="' + action + '" data-value="' + esc(value) + '">' + esc(label) + '</button>';
  const field = (label, name, value = '', type = 'text', attrs = '') =>
    '<label>' + esc(label) + '<input type="' + type + '" name="' + name + '" value="' + esc(value) + '" ' + attrs + '></label>';
  const select = (label, name, values, current) => '<label>' + esc(label) + '<select name="' + name + '">' + values.map(([key, name]) =>
    '<option value="' + esc(key) + '"' + (key === current ? ' selected' : '') + '>' + esc(name) + '</option>').join('') + '</select></label>';
  const admin = () => data.actor.role === 'admin';
  const item = id => data.inventory.find(row => row.category_id === id);
  const label = H.categoryLabel;
  const linked = (product, categoryId) => data.product_categories.some(row =>
    row.product_id === product.product_id && row.category_id === categoryId);
  const remaining = row => '残り' + row.on_hand + row.unit + (row.stockout ? '（出庫できません）' : '');
  const qty = (value, unit) => value + ' ' + unit;
  const active = () => data.inventory.filter(row => row.active && row.managed);
  const pending = () => JSON.parse(sessionStorage.getItem(storage) || 'null');
  const page = () => location.hash.slice(1) || 'home';
  const adopt = () => crypto.randomUUID();
  const say = (message, error = false) => { notice.textContent = message; notice.className = error ? 'error' : ''; };

  function start(type, category = '', order = '', reference = '') {
    const row = item(category) ?? active()[0];
    if (!row) { say('管理画面でカテゴリを登録してください。', true); return; }
    form = { type, category: row.category_id, order, reference, revision: row.revision,
      amount: type === 'ADJUST' ? row.on_hand : 1, jan: '', note: '' };
    render();
    document.querySelector('#operation')?.scrollIntoView({ block: 'nearest' });
  }

  function operation() {
    if (!form) return '';
    const row = item(form.category);
    const choices = janCategories(form.jan);
    const product = row && choices.some(entry => entry.category_id === form.category) ? byJan(form.jan) : null;
    const movement = ['IN', 'OUT'].includes(form.type);
    const lockedCategory = form.order || form.reference;
    const options = toCategoryOptions(knownJan(form.jan) ? choices : active());
    const blocked = !row || (knownJan(form.jan) && !product) || (form.type === 'OUT' && row.stockout);
    const conversion = product ? product.product_name + '。1パック = ' + qty(product.units_per_pack, row.unit)
      + '。換算後 ' + qty(Number(form.amount) * product.units_per_pack, row.unit) : '';
    return '<section id="operation" class="card"><form id="operation-form" class="stack"><h2>' + labels[form.type] + '</h2>'
      + (movement && !lockedCategory ? field('JAN番号（任意）', 'jan', form.jan, 'text', 'inputmode="numeric" maxlength="13" autocomplete="off"')
      + cameraControls(false)
      + (form.jan ? '<p data-jan-conversion>' + esc(conversion || (knownJan(form.jan) ? (choices.length ? 'このJANを使うカテゴリを選んでください。' : 'このJANに利用できる対応カテゴリがありません。')
        : '未登録のJANです。カテゴリと管理単位を確認してください。')) + '</p>' : '') : '')
      + (lockedCategory || choices.length === 1 ? '<p>' + esc(label(row)) + '</p>' : select('カテゴリ', 'category', options, form.category))
      + (form.type === 'OUT' && row ? '<p data-current-stock>' + esc(remaining(row)) + '</p>' : '')
      + (row ? '<p class="muted">' + esc(row.stock_policy === 'reserve' ? '未開封の予備在庫を記録' : '現在の実数を記録') + '</p>' : '')
      + field((form.type === 'ADJUST' ? '確認した実数' : '数量') + '（' + (product ? 'パック' : row?.unit ?? 'カテゴリ選択後') + '）', 'amount', form.amount,
        'number', 'required inputmode="numeric" step="1" min="' + (form.type === 'ADJUST' ? 0 : 1) + '"')
      + field('理由・メモ（任意）', 'note', form.note, 'text', 'maxlength="1000"')
      + '<div class="row"><button class="primary"' + (blocked ? ' data-blocked disabled' : '') + '>確定</button>' + btn('戻る', 'close') + '</div></form></section>';
  }

  function home() {
    return '<section class="hero"><h1>HOME STOCK v0.3.2</h1><div class="grid">' + btn('使ったものを登録', 'start', 'OUT', true)
      + btn('買ったものを登録', 'start', 'IN') + '<a class="button" href="#stock">在庫を確認</a></div></section>' + operation()
      + '<h2>よく使うもの</h2>' + active().filter(row => row.quick_enabled).map(row =>
        '<button type="button" class="quick" data-action="quick" data-value="' + esc(row.category_id) + '"' + (row.stockout ? ' data-blocked disabled' : '') + '><span>' + esc(label(row))
        + '</span><span>' + esc(remaining(row)) + (row.stockout ? '' : '　−1') + '</span></button>').join('')
      + '<a class="button" href="#import">購入データ取込</a>';
  }

  function history(category) {
    const events = data.events.filter(event => !category || event.category_id === category).slice().reverse();
    return events.length ? '<ol class="history">' + events.map(event => {
      const correct = ['IN', 'OUT', 'ADJUST'].includes(event.event_type) && event.movement_delta !== 0;
      return '<li>' + esc(date.format(new Date(event.timestamp_utc)) + ' JST｜' + label(item(event.category_id)) + '｜'
        + labels[event.event_type] + ' ' + qty(event.quantity, event.unit_snapshot))
        + (event.event_type === 'ADJUST' ? '（実数 ' + esc(event.observed_stock) + '）' : '')
        + '<br><small>' + esc((data.actor_names?.[event.actor_id] ?? H.displayUser(event.actor_id)) + ' / ' + event.event_id + (event.reference_event_id ? ' / 訂正元 ' + event.reference_event_id : '')) + '</small>'
        + (event.note ? '<br>' + esc(event.note) : '') + (correct ? '<br>' + btn('訂正を入力', 'correct', event.event_id) : '') + '</li>';
    }).join('') + '</ol>' : '<p>履歴はありません。</p>';
  }

  function stock() {
    const groups = [['', 'すべて'], ['daily', '日用品'], ['medicine', '常備薬・衛生用品'], ['other', 'その他']];
    return '<h1>いまの在庫</h1>' + operation() + '<div class="row">' + groups.map(([key, name]) =>
      '<button data-action="filter" data-value="' + key + '" aria-pressed="' + (filter === key) + '">' + name + '</button>').join('') + '</div>'
      + active().filter(row => !filter || row.group === filter).map(row => '<article class="card"><div class="split"><h3>' + esc(label(row))
        + '</h3><span class="tag ' + (row.purchase_status === 'LOW' ? 'warn' : '') + '">' + status[row.purchase_status] + '</span></div>'
        + '<strong class="number">' + esc(row.on_hand) + '</strong> ' + esc(row.unit)
        + (row.stockout ? ' <span class="tag warn">在庫切れ</span>' : '')
        + (row.expiry_date ? '<p class="muted">使用期限 ' + esc(row.expiry_date) + '</p>' : '')
        + '<details><summary>在庫調整・履歴</summary><p>' + esc('発注点 ' + qty(row.reorder_point, row.unit)
          + ' ／ 最終棚卸 ' + (row.last_count_at ? date.format(new Date(row.last_count_at)) + ' JST' : '未確認')) + '</p>'
        + btn('棚卸補正', 'count', row.category_id) + history(row.category_id) + '</details></article>').join('');
  }

  function orders() {
    const matches = row => row && (!userFilter || row.user === userFilter)
      && (!supplierFilter || (row.preferred_supplier || 'その他') === supplierFilter);
    const candidates = active().filter(row => row.purchase_status === 'LOW' && matches(row));
    const orderCard = order => {
      const row = item(order.category_id);
      return '<article class="card"><div class="split"><h3>' + esc(label(row)) + '</h3><span class="tag">' + status[order.status]
        + '</span></div><p>' + esc('発注 ' + qty(order.ordered_qty, row.unit) + ' ／ 未納 ' + qty(order.remaining_qty, row.unit)
          + ' ／ 受領 ' + qty(order.received_qty, row.unit) + ' ／ 取消 ' + qty(order.cancelled_qty, row.unit))
        + '</p><small>' + esc(date.format(new Date(order.ordered_at)) + ' JST / ' + order.order_id) + '</small>'
        + (order.remaining_qty ? '<div class="row">' + btn('受領記録', 'receive', order.order_id, true)
          + (admin() ? btn('残数取消', 'cancel', order.order_id) : '') + '</div>' : '') + '</article>';
    };
    const groups = new Map();
    for (const entry of data.purchases.filter(row => ['ordered', 'delayed', 'missing'].includes(row.state))) {
      const key = JSON.stringify([entry.supplier, entry.order_key]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    return '<h1>買うものリスト</h1>' + operation() + '<div class="grid">'
      + select('利用者', 'buyer-filter', [['', 'すべて'], ...H.users.map(user => [user, user])], userFilter)
      + select('優先購入先', 'supplier-filter', [['', 'すべて'], ...H.suppliers.map(supplier => [supplier, supplier])], supplierFilter)
      + '</div>' + H.suppliers.map(supplier => {
        const rows = candidates.filter(row => (row.preferred_supplier || 'その他') === supplier);
        if (!rows.length) return '';
        return '<section><h2>' + supplier + '</h2>' + (supplier === '生協' ? '<p>毎週木曜日 10:00（JST）</p>' : '')
          + rows.map(row => '<article class="card"><h3>' + esc(label(row)) + '</h3><p><span class="tag warn">要購入</span></p>' + (row.purchase_conditions ? '<p>' + esc(row.purchase_conditions) + '</p>' : '')
            + (H.webUrl(row.recommended_url) ? '<p><a href="' + esc(row.recommended_url) + '" target="_blank" rel="noopener noreferrer">推奨商品を開く</a></p>' : '')
            + (admin() ? btn('注文済みにする', 'plan', row.category_id) : '') + '</article>').join('') + '</section>';
      }).join('') + (!candidates.length ? '<p>購入候補はありません。</p>' : '')
      + '<p><a href="#import">購入データ取込</a></p><h2>補充予定・配送確認</h2>'
      + ([...groups].filter(([, rows]) => rows.some(row => matches(item(row.category_id)))).map(([key, rows]) =>
        '<article class="card"><h3>' + esc(rows[0].supplier + ' ／ ' + rows[0].order_key) + '</h3><ul>'
        + rows.map(row => '<li>' + esc(label(item(row.category_id)) + ' ／ ' + purchaseLabels[row.state]) + '</li>').join('')
        + '</ul>' + btn('注文をまとめて受領確認', 'receipt-batch', key, true)
        + (admin() ? '<details><summary>遅延・未納・取消</summary>' + rows.map(row =>
          '<p>' + esc(label(item(row.category_id))) + '</p><div class="row">' + ['delayed', 'missing', 'cancelled', 'ordered']
            .filter(state => state !== row.state && (row.state !== 'ordered' || state !== 'ordered'))
            .map(state => btn(purchaseLabels[state], 'purchase-state', JSON.stringify([H.purchaseKey(row), state]))).join('') + '</div>').join('') + '</details>' : '')
        + '</article>').join('') || '<p>確認する注文はありません。</p>')
      + (data.orders.length ? '<details class="card"><summary>旧方式の発注履歴・残数調整</summary>' + data.orders.map(orderCard).join('') + '</details>' : '');
  }

  function management() {
    const tables = [['categories', 'カテゴリ', 'category_id', 'name'], ['products', '商品・JAN', 'product_id', 'product_name']];
    let editor = '';
    if (editing) {
      const [table, key] = editing;
      const row = data[table].find(entry => entry[table === 'categories' ? 'category_id' : 'product_id'] === key) ?? {};
      const checkbox = (name, label, checked) => '<label><input type="checkbox" name="' + name + '"' + (checked ? ' checked' : '') + '>' + label + '</label>';
      const example = value => ' placeholder="' + esc(value) + '"';
      const ident = name => field(key ? 'ID' : 'ID（任意・空欄で自動発行）', name, row[name], 'text',
        key ? 'readonly' : 'maxlength="100" pattern="[A-Za-z0-9_\\-]+"' + example('例 ' + (table === 'categories' ? 'cat_mask' : 'prod_refill')));
      const number = (title, name, sample) => field(title + '（必須）', name, row[name], 'number', 'required step="1"' + example(sample));
      const category = table === 'categories';
      editor = '<form id="master-form" class="card stack"><h2>' + (category ? 'カテゴリ' : '商品') + (key ? 'の編集' : 'の新規登録') + '</h2>'
        + (category ? ident('category_id') + field('カテゴリ名（必須）', 'name', row.name, 'text', 'required maxlength="200"' + example('ボディーソープ'))
          + select('分類', 'group', [['daily', '日用品'], ['medicine', '常備薬・衛生用品'], ...(row.group === 'food' ? [['food', '食品（旧データ）']] : []), ['other', 'その他']], row.group)
          + select('利用者', 'user', H.users.map(user => [user, user]), row.user ?? '家族共用')
          + select('優先購入先', 'preferred_supplier', [['', '未設定'], ...H.suppliers.map(supplier => [supplier, supplier])], row.preferred_supplier)
          + field('購入条件（任意）', 'purchase_conditions', row.purchase_conditions, 'text', 'maxlength="1000"' + example('指定サイズ、無香料'))
          + field('推奨商品URL（任意）', 'recommended_url', row.recommended_url, 'url', 'maxlength="1000"' + example('https://example.com/refill'))
          + field('使用期限（任意・常備薬・衛生用品のみ）', 'expiry_date', row.expiry_date, 'text',
            'pattern="[0-9]{4}-[0-9]{2}-[0-9]{2}" maxlength="10"' + example('2028-06-30'))
          + field('メモ（任意）', 'memo', row.memo, 'text', 'maxlength="1000"' + example('洗面台の下に保管'))
          + checkbox('managed', '通常の管理対象', row.managed ?? true)
          + field('管理単位（必須）', 'unit', row.unit, 'text', 'required maxlength="20"' + example('袋'))
          + select('在庫の数え方', 'stock_policy', [['reserve', '未開封の予備'], ['open_count', '現在の実数']], row.stock_policy)
          + number('発注点', 'reorder_point', 1) + number('適正在庫', 'target_stock', 3) + number('並び順', 'sort_order', 0)
          + checkbox('quick_enabled', 'クイック登録', row.quick_enabled)
          : ident('product_id') + field('商品名（必須）', 'product_name', row.product_name, 'text', 'required maxlength="200"' + example('泡タイプ 詰替用'))
          + field('JAN（必須）', 'jan', row.jan, 'text', 'required inputmode="numeric" maxlength="13"' + example('0000000000024'))
          + '<fieldset class="card"><legend>対応カテゴリ（1件以上）</legend><p>複数選ぶ場合は管理単位を揃えてください。</p>' + data.inventory.map(entry =>
            '<label><input type="checkbox" name="category_ids" value="' + esc(entry.category_id) + '"'
            + (key && linked(row, entry.category_id) ? ' checked' : '') + '>' + esc(label(entry) + '（' + entry.unit + '）') + '</label>').join('') + '</fieldset>'
          + field('荷姿（任意）', 'packaging', row.packaging, 'text', 'maxlength="200"' + example('2袋パック'))
          + number('1パックあたり管理単位数', 'units_per_pack', 1))
        + checkbox('active', '有効', row.active ?? true) + '<div class="row"><button class="primary">保存</button>' + btn('戻る', 'close') + '</div></form>';
    }
    return '<h1>管理</h1><p><a class="button" href="#initial">初期棚卸</a></p>' + operation() + editor + tables.map(([table, title, key, name]) => '<section class="card"><h2>' + title + '</h2>'
      + '<div class="row">' + btn('新規追加', 'edit', table + ':') + data[table].map(row => btn(table === 'categories' ? label(row) : row[name], 'edit', table + ':' + row[key])).join('')
      + '</div></section>').join('') + '<section class="card"><h2>CSVバックアップ・復元</h2>' + btn('出力ファイルを作成', 'backup')
      + '<div id="downloads" class="links file-list"></div><form id="restore-form" class="stack"><p>空の保存先で、復元用CSVをまとめて選択してください。</p>'
      + '<label>復元用CSV<input type="file" name="files" accept=".csv" multiple required></label>'
      + '<label><input name="confirmed" type="checkbox" required>復元先とバックアップを確認した</label><button>復元</button></form></section>'
      + '<details class="card"><summary>全イベント履歴</summary>' + history() + '</details>'
      + (api.demo ? '<section class="card"><h2>デモデータ</h2><div class="row">' + btn('架空サンプルに戻す', 'reset')
        + btn('復元テスト用に空にする', 'empty') + '</div></section>' : '');
  }

  const toCategoryOptions = rows => [['', 'カテゴリを選択'], ...rows.map(row => [row.category_id, label(row)])];
  const categoryOptions = () => toCategoryOptions(active());
  const knownJan = code => data.products.find(row => row.jan === code);
  const byJan = code => {
    const product = knownJan(code);
    return product?.active ? product : null;
  };
  const janCategories = code => {
    const product = byJan(code);
    return product ? active().filter(row => linked(product, row.category_id)) : [];
  };
  const productOptions = code => [['', '商品を選択'], ...data.products.filter(product => product.active
    && (!code || product.jan === code) && active().some(row => linked(product, row.category_id)))
    .map(row => [row.product_id, row.product_name + '（' + row.jan + '）'])];

  function purchaseImport() {
    return '<h1>購入データ取込</h1><form id="import-read" class="card stack"><label>JSON・CSVファイル<input name="file" type="file" accept=".json,.csv"></label>'
      + '<label>またはデータを貼り付け<textarea name="paste" rows="4" maxlength="50000"></textarea></label>'
      + '<button>明細を確認</button></form>'
      + (purchaseDraft.length ? '<form id="purchase-confirm" class="stack" novalidate><h2>購入明細の確認</h2>'
        + '<p>別に確認する明細はチェックを外してください。入庫には商品と購入パック数が必要です。</p>'
        + purchaseDraft.map((row, index) => {
          const receipt = ['delivered', 'store_purchase'].includes(row.state);
          return '<fieldset class="card"><legend>' + esc(row.supplier + ' ／ ' + row.order_key + ' ／ ' + purchaseLabels[row.state]) + '</legend>'
            + '<label><input type="checkbox" name="include-' + index + '" checked>この明細を確定</label>'
            + '<p>' + esc(row.description || row.line_key) + (row.jan ? ' ／ JAN ' + esc(row.jan) : '') + '</p>'
            + select('カテゴリ', 'category-' + index, knownJan(row.jan) ? toCategoryOptions(janCategories(row.jan)) : categoryOptions(), row.category_id)
            + select('商品' + (receipt ? '' : '（任意）'), 'product-' + index, productOptions(row.jan), row.product_id)
            + field('購入パック数' + (receipt ? '' : '（任意）'), 'packs-' + index, row.pack_qty, 'number', 'min="1" step="1"')
            + '<p class="muted" data-conversion="' + index + '">' + esc(purchaseConversion(row.product_id, row.pack_qty, row.category_id)) + '</p>'
            + '</fieldset>';
        }).join('') + '<button class="primary">選択した明細を一括確定</button></form>' : '');
  }

  function purchaseConversion(productId, packs, categoryId) {
    const product = data.products.find(row => row.product_id === productId);
    if (!product || !categoryId || !linked(product, categoryId)) return '';
    const unit = item(categoryId).unit;
    const total = Number(packs) * product.units_per_pack;
    return '1パック ' + qty(product.units_per_pack, unit) + (total > 0 && Number.isSafeInteger(total) ? ' ／ 換算後 ' + qty(total, unit) : '');
  }

  const countKey = () => 'homestock-uat-v031-initial-v2-' + data.actor.user_id;
  const counts = () => JSON.parse(localStorage.getItem(countKey()) || '[]');
  const saveCounts = rows => localStorage.setItem(countKey(), JSON.stringify(rows));
  const rowCandidates = row => [...(row.products ?? []), ...(row.packs ?? []).flatMap(pack => pack.product ? [pack.product] : [])];
  function countCandidates(rows) {
    const candidates = new Map();
    for (const row of rows) {
      for (const product of rowCandidates(row)) {
        const old = candidates.get(product.jan);
        if (old) {
          H.req(H.sameProductDetails(old, product), '同一JANの商品登録候補の内容が一致しません。棚卸下書きを確認してください。');
          if (!old.category_ids.includes(row.category_id)) old.category_ids.push(row.category_id);
        } else candidates.set(product.jan, { ...product, category_ids: [row.category_id] });
      }
    }
    for (const product of candidates.values()) {
      const categories = product.category_ids.map(item);
      H.req(categories.every(Boolean), '商品登録候補に対応するカテゴリを確認してください。');
      for (const category of categories.slice(1)) H.requireSameUnit(product, categories[0], category);
    }
    return [...candidates.values()];
  }

  const scanProduct = (code, rows, selected = '') => {
    const choices = janCategories(code);
    if (knownJan(code)) {
      const category = choices.length === 1 ? choices[0] : choices.find(row => row.category_id === selected);
      return category ? { ...byJan(code), category_id: category.category_id } : null;
    }
    const category = active().find(row => row.category_id === selected);
    const draft = rows.flatMap(rowCandidates).find(product => product.jan === code);
    return category && draft ? { ...draft, category_id: category.category_id } : null;
  };
  const countTotal = row => row.packs ? row.packs.reduce((sum, pack) => sum + pack.count * pack.units_per_pack, 0) : row.quantity;

  function initialCount() {
    const rows = counts();
    const found = countJan ? scanProduct(countJan, rows, countCategory) : null;
    const category = found ? item(found.category_id) : knownJan(countJan) ? null : item(countCategory);
    const current = rows.find(row => row.category_id === category?.category_id);
    const report = countReport(rows);
    if (countReview) return '<h1>初期棚卸の確認</h1><p>次の実数と商品登録候補をまとめて反映します。</p>'
      + countCandidates(rows).map(product => '<p class="card" data-count-candidate>' + esc(product.product_name + '（JAN ' + product.jan + '） '
        + product.category_ids.map(id => label(item(id))).join('、')) + '</p>').join('') + report
      + '<div class="row">' + btn('一括確定', 'commit-counts', '', true) + btn('入力に戻る', 'review-counts') + '</div>';
    return '<h1>初期棚卸</h1><p>カテゴリごとに実数かパックスキャンを選びます。下書きはこのブラウザで再開できます。</p>'
      + cameraControls(true)
      + '<form id="initial-lookup" class="card stack">' + field('JAN（任意）', 'jan', countJan, 'text',
        'inputmode="numeric" pattern="[0-9]{8}|[0-9]{13}" maxlength="13"')
      + select('カテゴリ', 'category', knownJan(countJan) ? toCategoryOptions(janCategories(countJan)) : categoryOptions(), countCategory)
      + '<button>照合して入力</button></form>'
      + (category ? '<form id="initial-line" class="card stack"><h2>' + esc(label(category)) + '</h2>'
        + (found ? '<p>' + esc(found.product_name + ' ／ 1パック ' + found.units_per_pack + ' ' + category.unit) + '</p>' : '')
        + (!found && countJan ? '<p>未登録JANの商品登録候補</p>'
          + field('商品名', 'product_name', '', 'text', 'required maxlength="200"')
          + field('荷姿', 'packaging', '', 'text', 'required maxlength="200"')
          + field('1パックの入数', 'units_per_pack', '', 'number', 'required min="1" step="1"') : '')
        + field('購入条件', 'purchase_conditions', current?.purchase_conditions ?? category.purchase_conditions, 'text', 'maxlength="1000"')
        + (category.group === 'medicine' ? field('最短の使用期限（任意）', 'expiry_date', current?.expiry_date ?? category.expiry_date, 'date') : '')
        + (editingCount && current?.packs ? current.packs.map((pack, index) => field('パック数 ／ '
          + (pack.product?.product_name ?? data.products.find(product => product.product_id === pack.product_id)?.product_name ?? pack.product_id),
        'count-' + index, pack.count, 'number', 'required min="0" step="1"')).join('') + '<button value="edit-packs">パック数の訂正を保存</button>'
          : field('確認した実数（' + category.unit + '）', 'quantity', current && !current.packs ? current.quantity : '', 'number', 'min="0" step="1"')
          + '<div class="row"><button value="actual">実数を保存</button>'
          + (countJan ? '<button value="scan">1パックを加算</button>' : '') + '</div>') + '</form>' : '')
      + '<div id="count-draft">' + countDraft(rows, report) + '</div>';
  }

  function countDraft(rows, report = countReport(rows)) {
    return '<h2>保存済みの下書き</h2>' + (report || '<p>下書きはありません。</p>')
      + (rows.length ? btn('一括確定の内容を確認', 'review-counts', '', true) : '');
  }

  function countReport(rows) {
    return rows.map(row => '<article class="card"><h3>' + esc(item(row.category_id) ? label(item(row.category_id)) : row.category_id)
      + '</h3><p>' + esc(countTotal(row) + ' ' + row.unit + (row.packs ? ' ／ パックスキャン' : ' ／ 実数')) + '</p>'
      + (row.purchase_conditions != null ? '<p>' + esc('購入条件 ' + (row.purchase_conditions || '（空欄）')) + '</p>' : '')
      + (row.expiry_date != null ? '<p>' + esc('使用期限 ' + (row.expiry_date || '（空欄）')) + '</p>' : '')
      + (row.packs ?? []).map(pack => '<p>' + esc((pack.product?.product_name ?? data.products.find(product => product.product_id === pack.product_id)?.product_name
        ?? pack.product_id) + ' × ' + pack.count + 'パック' + (pack.product ? '（新規登録候補）' : '')) + '</p>').join('')
      + (!countReview ? '<div class="row">' + btn('訂正', 'edit-count', row.category_id) + btn('下書きから外す', 'remove-count', row.category_id) + '</div>' : '') + '</article>').join('');
  }

  function stageCount(category, mode, product, values = {}) {
    const rows = counts();
    const previous = rows.find(row => row.category_id === category.category_id);
    H.req(!previous || Boolean(previous.packs) === (mode !== 'actual') || confirm('このカテゴリの数え方を切り替え、保存済みの数量を置き換えますか？'),
      '数え方の切替を取り消しました。');
    let packs;
    if (mode === 'scan') {
      packs = previous?.packs ?? [];
      const existing = packs.find(pack => pack.product_id === product.product_id);
      if (existing) existing.count++;
      else packs.push({ product_id: product.product_id, units_per_pack: product.units_per_pack, count: 1,
        ...(!data.products.some(row => row.product_id === product.product_id) ? { product } : {}) });
    } else if (mode === 'edit-packs') {
      packs = previous.packs.map((pack, index) => ({ ...pack, count: Number(values['count-' + index]) })).filter(pack => pack.count > 0);
      H.req(packs.length, 'すべて取り消す場合は下書きから外してください。');
    } else {
      H.req(values.quantity !== '' && Number.isSafeInteger(Number(values.quantity)) && Number(values.quantity) >= 0, '実数を入力してください。');
      if (values.newProduct) {
        values.products = [...(previous?.products ?? []).filter(row => row.jan !== values.newProduct.jan), values.newProduct];
      }
    }
    const baseline = previous && !editingCount ? previous : { expected_revision: category.revision,
      expected_purchase_conditions: category.purchase_conditions, expected_expiry_date: category.expiry_date };
    const row = { category_id: category.category_id, unit: category.unit, expected_revision: baseline.expected_revision,
      expected_purchase_conditions: baseline.expected_purchase_conditions, expected_expiry_date: baseline.expected_expiry_date,
      purchase_conditions: values.purchase_conditions ?? previous?.purchase_conditions ?? category.purchase_conditions,
      ...(category.group === 'medicine' ? { expiry_date: values.expiry_date ?? previous?.expiry_date ?? category.expiry_date } : {}),
      ...(packs ? { packs } : { quantity: Number(values.quantity), products: values.products ?? previous?.products ?? [] }) };
    H.req(Number.isSafeInteger(countTotal(row)), '棚卸数量が上限を超えます。');
    const next = [...rows.filter(entry => entry.category_id !== row.category_id), row];
    countCandidates(next);
    saveCounts(next);
  }

  function cameraControls(continuous) {
    return '<div id="camera-area" class="stack"><video id="camera" autoplay muted playsinline hidden></video>'
      + '<p id="camera-status" role="status" hidden></p><div class="row">'
      + btn(continuous ? 'カメラで連続スキャン' : 'カメラでJANを読む', 'camera')
      + '<span id="camera-actions" class="row" hidden>' + btn('停止して手入力', 'stop-camera')
      + (continuous ? btn('同じJANをもう一度読む', 'rearm-camera') : '') + '</span></div></div>';
  }

  function stopCamera() {
    const session = camera;
    if (!session) return;
    camera = null;
    session.stream?.getTracks().forEach(track => track.stop());
    session.video.srcObject = null;
    session.video.hidden = session.status.hidden = session.actions.hidden = true;
    session.start.hidden = false;
  }

  function acceptCameraJan(session, code) {
    if (!session.continuous) {
      const input = document.querySelector('#operation-form [name=jan]');
      input.value = code;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      say('JANを読み取りました。カテゴリと数量を確認してください。');
      return;
    }
    const rows = counts();
    const product = scanProduct(code, rows);
    const row = item(product?.category_id);
    if (!row || rows.some(entry => entry.category_id === row.category_id && !entry.packs)) {
      countJan = code;
      countCategory = row?.category_id ?? '';
      editingCount = false;
      render();
      say('読み取ったJANの対象カテゴリを確認してください。');
      return;
    }
    stageCount(row, 'scan', product);
    document.querySelector('#count-draft').innerHTML = countDraft(counts());
    session.status.textContent = label(row) + 'を1パック加算しました。同じJANの次のパックを映すときは再読取ボタンを押してください。';
  }

  async function startCamera(button) {
    const session = {
      start: button, video: document.querySelector('#camera'), status: document.querySelector('#camera-status'),
      actions: document.querySelector('#camera-actions'), continuous: page() === 'initial', seen: new Set()
    };
    camera = session;
    button.hidden = true;
    session.actions.hidden = session.status.hidden = false;
    session.status.textContent = 'カメラを起動しています。';
    say('');
    try {
      const Z = window.ZXing;
      H.req(Z && navigator.mediaDevices?.getUserMedia, 'カメラ読取を利用できません。JANまたはカテゴリを手入力してください。');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (camera !== session) { stream.getTracks().forEach(track => track.stop()); return; }
      session.stream = stream;
      const video = session.video;
      video.muted = true;
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (camera !== session) return;
      const formats = [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8];
      const reader = new Z.MultiFormatReader();
      reader.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, formats]]));
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      session.status.textContent = 'JANを映してください。読めない場合は停止して手入力できます。';
      let lastRead = performance.now();
      while (camera === session) {
        await new Promise(resolve => setTimeout(resolve, 250));
        if (camera !== session) return;
        H.req(performance.now() - lastRead < 25000, '新しいJANを読み取れませんでした。カメラを再開するか、JANを手入力してください。');
        if (video.readyState < 2 || busy || pending()) continue;
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        context.drawImage(video, 0, 0);
        let result;
        try {
          const source = new Z.HTMLCanvasElementLuminanceSource(canvas);
          result = reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(source)));
        } catch (error) {
          if (error instanceof Z.NotFoundException || error instanceof Z.ChecksumException || error instanceof Z.FormatException) continue;
          throw error;
        }
        const code = result.getText();
        if (!formats.includes(result.getBarcodeFormat()) || !H.jan(code) || (!session.repeat && session.seen.has(code))) continue;
        session.seen.add(code);
        session.repeat = false;
        lastRead = performance.now();
        acceptCameraJan(session, code);
      }
    } catch (error) {
      if (camera !== session) return;
      stopCamera();
      say(error.code ? error.message : 'カメラを利用できません。権限を確認するか、JANまたはカテゴリを手入力してください。', true);
    }
  }

  function render() {
    if (!data) return;
    stopCamera();
    const current = page();
    document.querySelector('#manage-link').hidden = !admin();
    for (const link of document.querySelectorAll('nav a')) {
      if (link.hash === '#' + current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    document.querySelector('#identity').innerHTML = api.demo ? select('デモの役割', 'role', [['admin', '利用者A（管理者）'], ['member', '利用者B（家族）']], data.actor.role)
      : esc(data.actor.display_name || data.actor.role);
    app.innerHTML = current === 'stock' ? stock() : current === 'orders' ? orders() : current === 'import' ? purchaseImport()
      : current === 'initial' && admin() ? initialCount() : current === 'manage' && admin() ? management() : home();
    updateRecovery();
  }

  function updateRecovery() {
    const saved = pending();
    recovery.innerHTML = saved ? '<div class="card warn"><p>確定結果が未確認です。前回と同じIDで結果を確認できます。</p>'
      + (saved.owner === data?.actor.user_id ? btn('結果確認・再送', 'retry', '', true) : '<p>前回の利用者で開いてください。</p>') + '</div>' : '';
    for (const button of document.querySelectorAll('main button, #identity select')) {
      button.disabled = button.hasAttribute('data-blocked') || busy || Boolean(saved && button.dataset.action !== 'retry');
    }
  }

  async function refresh() {
    data = await api.call('snapshot');
    if (form && !item(form.category)) form = null;
    render();
  }

  async function send(action, retry = false) {
    if (busy || (!retry && pending())) return;
    const request = retry ? pending().action : { ...action, request_id: adopt() };
    if (!retry) {
      try { sessionStorage.setItem(storage, JSON.stringify({ owner: data.actor.user_id, action: request })); }
      catch { say('再送情報を保存できません。入力サイズとブラウザの保存設定を確認してください。', true); return; }
    }
    busy = true;
    updateRecovery();
    try {
      const result = await api.call('execute', request);
      sessionStorage.removeItem(storage);
      if (request.type === 'initial_count') {
        try {
          const confirmed = new Map(request.lines.map(row => [row.category_id, row]));
          saveCounts(counts().filter(({ products, ...row }) => {
            const sent = confirmed.get(row.category_id);
            return JSON.stringify(row) !== JSON.stringify(sent)
              || (products ?? []).some(product => !request.products.some(submitted =>
                (submitted.category_ids ?? [submitted.category_id]).includes(row.category_id) && H.sameProductDetails(submitted, product)));
          }));
        } catch { say('確定済みです。下書きを消去できませんでした。', true); }
        countJan = countCategory = '';
        countReview = editingCount = false;
      }
      if (request.type === 'purchase_batch') {
        const completed = new Set(request.lines.map(H.purchaseKey));
        purchaseDraft = purchaseDraft.filter(row => !completed.has(H.purchaseKey(row)));
      }
      const keepOut = request.type === 'OUT' && form?.type === 'OUT' && !form.reference;
      if (!keepOut) form = null;
      editing = null;
      say((result.replayed ? '登録済みを確認しました' : '登録しました') + '（' + result.result_id + '）。');
      try { await refresh(); } catch { say('登録済みです。一覧を再読込してください。', true); }
    } catch (error) {
      if (['INVALID', 'FORBIDDEN', 'STALE', 'CONFLICT'].includes(error.code) && !(retry && error.code === 'FORBIDDEN')) {
        sessionStorage.removeItem(storage);
        if (error.code === 'STALE') {
          form = null;
          try { await refresh(); } catch { /* The original error remains visible. */ }
        }
        say(error.message, true);
      } else say('確定結果を確認できません。前回と同じIDで結果確認・再送してください。', true);
    } finally { busy = false; updateRecovery(); }
  }

  function submitOperation() {
    const row = item(form.category);
    if (!row || (form.type === 'OUT' && row.stockout)) return;
    const product = byJan(form.jan);
    if (knownJan(form.jan) && (!product || !linked(product, row.category_id))) return;
    send({ type: form.type, category_id: row.category_id, unit: row.unit, quantity: Number(form.amount),
      product_id: product?.product_id ?? '', ...(product ? { units_per_pack: product.units_per_pack } : {}),
      order_id: form.order, reference_event_id: form.reference, note: form.note,
      expected_revision: form.revision,
      source: product ? 'jan' : form.type === 'ADJUST' ? 'count' : ['CANCEL', 'RECEIVE'].includes(form.type) ? 'order' : 'manual' });
  }

  document.addEventListener('input', event => {
    const input = event.target;
    if (input.form?.id === 'purchase-confirm') {
      const index = input.name.split('-')[1];
      const values = new FormData(input.form);
      input.form.querySelector('[data-conversion="' + index + '"]').textContent =
        purchaseConversion(values.get('product-' + index), values.get('packs-' + index), values.get('category-' + index));
    }
    if (input.form?.id !== 'operation-form' || !form) return;
    if (input.name === 'amount' || input.name === 'note') form[input.name] = input.value;
    if (input.name === 'jan' || input.name === 'category') {
      form[input.name] = input.value;
      if (input.name === 'jan') {
        const choices = janCategories(form.jan);
        form.category = choices.length === 1 ? choices[0].category_id : form.jan ? '' : active()[0]?.category_id ?? '';
      }
      const row = item(form.category);
      form.revision = row?.revision;
      if (form.type === 'ADJUST' && row) form.amount = row.on_hand;
      const caret = input.selectionStart;
      render();
      const replacement = document.querySelector('#operation-form [name="' + input.name + '"]');
      replacement?.focus();
      if (input.name === 'jan') replacement?.setSelectionRange(caret, caret);
    } else if (input.name === 'amount' && form.jan) {
      const product = byJan(form.jan);
      if (product && linked(product, form.category)) {
        document.querySelector('[data-jan-conversion]').textContent = product.product_name + '。1パック = '
          + qty(product.units_per_pack, item(form.category).unit) + '。換算後 ' + qty(Number(form.amount) * product.units_per_pack, item(form.category).unit);
      }
    }
  });

  document.addEventListener('change', async event => {
    if (event.target.name === 'buyer-filter' || event.target.name === 'supplier-filter') {
      if (event.target.name === 'buyer-filter') userFilter = event.target.value;
      else supplierFilter = event.target.value;
      render();
      return;
    }
    if (event.target.name !== 'role' || !api.demo || busy || pending()) return;
    sessionStorage.setItem('homestock-uat-v031-role', event.target.value);
    location.hash = 'home';
    form = editing = null;
    purchaseDraft = [];
    countJan = countCategory = '';
    countReview = editingCount = false;
    say('');
    try { await refresh(); } catch (error) { say(error.message, true); }
  });

  document.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || pending()) return;
    const values = new FormData(event.target);
    if (event.target.id === 'operation-form') submitOperation();
    if (event.target.id === 'master-form') {
      const row = Object.fromEntries(values);
      for (const key of ['reorder_point', 'target_stock', 'sort_order', 'units_per_pack']) if (key in row) row[key] = Number(row[key]);
      row.active = values.has('active');
      if (editing[0] === 'categories') {
        row.quick_enabled = values.has('quick_enabled');
        row.managed = values.has('managed');
      }
      const [type, edit_id] = editing;
      delete row.category_ids;
      const existing = type === 'categories' && edit_id ? item(edit_id) : null;
      let confirm_user_change;
      if (existing && existing.user !== row.user && [data.events, data.purchases].some(rows =>
        rows.some(entry => entry.category_id === edit_id))) {
        if (!confirm('利用者を「' + existing.user + '」から「' + row.user + '」へ変更しますか？\n'
          + '現在庫・購入予定・購入記録・過去履歴は同じカテゴリIDに残り、変更後の利用者名で表示されます。\n'
          + '別利用者の在庫として独立管理する場合は、取り消してカテゴリを新規登録してください。')) {
          say('利用者の変更を取り消しました。');
          return;
        }
        confirm_user_change = { from: existing.user, to: row.user };
      }
      send({ type, row, mode: edit_id ? 'edit' : 'create', ...(edit_id ? { edit_id } : {}),
        ...(confirm_user_change ? { confirm_user_change } : {}),
        ...(type === 'products' ? { category_ids: values.getAll('category_ids') } : {}) });
    }
    try {
      if (event.target.id === 'import-read') {
        const file = values.get('file');
        H.req(!file?.size || file.size <= 200000, '取込ファイルが大きすぎます。');
        const rows = H.parsePurchases(file?.size ? await file.text() : values.get('paste'));
        purchaseDraft = rows.map(row => {
          const known = byJan(row.jan);
          const choices = janCategories(row.jan);
          const prior = data.purchases.find(entry => H.purchaseKey(entry) === H.purchaseKey(row));
          return { ...row, imported: true, category_id: row.category_id || prior?.category_id || (choices.length === 1 ? choices[0].category_id : ''),
            product_id: known?.product_id || prior?.product_id || '' };
        });
        render();
      }
      if (event.target.id === 'purchase-confirm') {
        purchaseDraft = purchaseDraft.map((row, index) => {
          const product_id = values.get('product-' + index);
          const pack = values.get('packs-' + index);
          const product = data.products.find(entry => entry.product_id === product_id);
          const choices = janCategories(product?.jan);
          return { ...row, category_id: values.get('category-' + index) || (!row.jan && choices.length === 1 ? choices[0].category_id : ''),
            product_id, pack_qty: pack === '' ? '' : Number(pack) };
        });
        const lines = purchaseDraft.filter((_, index) => values.has('include-' + index)).map(row => {
          const product = data.products.find(entry => entry.product_id === row.product_id);
          H.req(row.category_id && (!product || linked(product, row.category_id)), '明細の商品とカテゴリを確認してください。');
          return { ...row, unit: item(row.category_id)?.unit ?? '', ...(product ? { units_per_pack: product.units_per_pack } : {}) };
        });
        H.req(lines.length, '確定する明細を選んでください。');
        await send({ type: 'purchase_batch', lines });
      }
      if (event.target.id === 'initial-lookup') {
        const code = values.get('jan').trim();
        countCategory = code !== countJan && janCategories(code).length > 1 ? '' : values.get('category');
        countJan = code;
        editingCount = false;
        render();
        if (!scanProduct(countJan, counts(), countCategory) && (!countCategory || knownJan(countJan))) {
          say(knownJan(countJan) ? 'JANに対応するカテゴリを選んでください。' : countJan ? '未登録JANです。カテゴリを選んでください。' : 'カテゴリを選んでください。');
        }
      }
      if (event.target.id === 'initial-line') {
        let product = countJan ? scanProduct(countJan, counts(), countCategory) : null;
        const category = item(product?.category_id || countCategory);
        H.req(category && (!knownJan(countJan) || product), 'JANに対応するカテゴリを選んでください。');
        const fields = Object.fromEntries(values);
        if (countJan && !product) {
          product = { product_id: 'jan-' + countJan, jan: countJan, product_name: fields.product_name,
            category_id: category.category_id, units_per_pack: Number(fields.units_per_pack), packaging: fields.packaging, active: true };
        }
        if (countJan && event.submitter.value === 'actual' && !knownJan(countJan)) fields.newProduct = product;
        stageCount(category, event.submitter.value, product, fields);
        countJan = countCategory = '';
        editingCount = false;
        say('棚卸の下書きを保存しました。');
        render();
        document.querySelector('#initial-lookup [name="jan"]')?.focus();
      }
    } catch (error) { say(error.message, true); }
    if (event.target.id === 'restore-form') {
      try {
        const files = {};
        for (const file of values.getAll('files')) {
          const table = file.name.replace(/\.csv$/, '');
          if (!HomeStock.tables.includes(table) || table in files) throw new Error('復元用CSVのファイル名を確認してください。');
          files[table] = await file.text();
        }
        HomeStock.restore(files);
        send({ type: 'restore', files });
      } catch (error) { say(error.message, true); }
    }
  });

  let downloads = [];
  window.addEventListener('pagehide', () => {
    stopCamera();
    downloads.forEach(url => URL.revokeObjectURL(url));
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
  document.addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button || busy) return;
    const { action, value } = button.dataset;
    if (action === 'stop-camera') {
      stopCamera();
      document.querySelector('#initial-lookup [name=jan], #operation-form [name=jan]')?.focus();
      return;
    }
    if (action === 'retry') { if (pending()?.owner === data?.actor.user_id) send(null, true); return; }
    if (pending()) return;
    try {
      if (action === 'plan') {
        const row = item(value);
        const order_key = prompt('注文番号を入力すると、同じ購入先・注文番号の品目をまとめて受領できます。',
          '手動-' + date.format(new Date()));
        if (order_key?.trim()) await send({ type: 'purchase_batch', lines: [{ supplier: row.preferred_supplier || 'その他',
          order_key: order_key.trim(), line_key: row.category_id, state: 'ordered', category_id: row.category_id,
          description: label(row), manual_plan: true, expected_revision: row.revision }] });
      }
      if (action === 'receipt-batch') {
        purchaseDraft = data.purchases.filter(row => JSON.stringify([row.supplier, row.order_key]) === value
          && ['ordered', 'delayed', 'missing'].includes(row.state)).map(row => ({ ...row, expected_state: row.state, state: 'delivered' }));
        location.hash = 'import';
      }
      if (action === 'purchase-state' && confirm('購入明細の状態を変更しますか？')) {
        const [key, state] = JSON.parse(value);
        const row = data.purchases.find(entry => H.purchaseKey(entry) === key);
        await send({ type: 'purchase_batch', lines: [{ ...row, expected_state: row.state, state }] });
      }
      if (action === 'edit-count') {
        countJan = '';
        countCategory = value;
        editingCount = true;
        render();
        document.querySelector('#initial-line')?.scrollIntoView({ block: 'nearest' });
      }
      if (action === 'remove-count' && confirm('このカテゴリの棚卸下書きを外しますか？')) {
        saveCounts(counts().filter(row => row.category_id !== value));
        render();
      }
      if (action === 'review-counts') {
        if (!countReview) countCandidates(counts());
        countReview = !countReview;
        render();
      }
      if (action === 'commit-counts') {
        const rows = counts();
        const products = countCandidates(rows);
        await send({ type: 'initial_count', products, lines: rows.map(({ products, ...row }) => row) });
      }
      if (action === 'camera' && !camera) await startCamera(button);
      if (action === 'rearm-camera' && camera?.seen.size) {
        camera.repeat = true;
        camera.status.textContent = '次のパックのJANを映してください。';
      }
    } catch (error) {
      say(error.message, true);
    }
    if (action === 'close') { form = editing = null; render(); }
    if (action === 'filter') { filter = value; render(); }
    if (action === 'start') start(value);
    if (action === 'count') start('ADJUST', value);
    if (action === 'edit') { editing = value.split(':'); render(); document.querySelector('#master-form').scrollIntoView({ block: 'nearest' }); }
    if (action === 'quick') send({ type: 'OUT', category_id: value, unit: item(value).unit, quantity: 1, source: 'quick' });
    if (action === 'correct') {
      const entry = data.events.find(row => row.event_id === value);
      if (!item(entry.category_id).active) { say('訂正するには、管理者がカテゴリを有効にしてください。', true); return; }
      start(entry.movement_delta < 0 ? 'IN' : 'OUT', entry.category_id, '', entry.event_id);
      form.amount = Math.abs(entry.movement_delta);
      render();
    }
    if (action === 'receive' || action === 'cancel') {
      const order = data.orders.find(row => row.order_id === value);
      start(action === 'receive' ? 'RECEIVE' : 'CANCEL', order.category_id, order.order_id);
      if (action === 'cancel') { form.amount = order.remaining_qty; render(); }
    }
    if (action === 'backup') {
      busy = true;
      updateRecovery();
      try {
        const files = await api.call('backup');
        const target = document.querySelector('#downloads');
        if (!target) return;
        downloads.forEach(url => URL.revokeObjectURL(url));
        downloads = [];
        target.replaceChildren();
        for (const [name, content] of Object.entries(files)) {
          const link = document.createElement('a');
          link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
          downloads.push(link.href);
          link.download = name;
          link.textContent = name;
          target.append(link);
        }
      } catch (error) { say(error.message, true); } finally { busy = false; updateRecovery(); }
    }
    if ((action === 'reset' || action === 'empty') && confirm('このブラウザのデモデータを置き換えますか？')) {
      busy = true;
      updateRecovery();
      try { await api.call(action); form = editing = null; say('デモデータを更新しました。'); await refresh(); }
      catch (error) { say(error.message, true); } finally { busy = false; updateRecovery(); }
    }
  });

  document.querySelector('#mode').textContent = api.demo ? 'ローカルデモ' : '共有シート';
  window.addEventListener('hashchange', () => { form = editing = null; render(); });
  window.addEventListener('pagehide', stopCamera);
  window.addEventListener('storage', event => {
    if (api.demo && event.key === 'homestock-uat-v031-demo-v1' && !form && !editing && !busy) refresh().catch(error => say(error.message, true));
  });
  refresh().catch(error => { app.textContent = '画面を読み込めませんでした。'; say(error.message, true); });
})();
