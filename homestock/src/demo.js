(() => {
  const H = HomeStock;
  const key = 'homestock-uat-v031-demo-v1';
  let seed;
  const actor = () => sessionStorage.getItem('homestock-uat-v031-role') === 'member'
    ? { user_id: 'demo-member', display_name: '利用者B', role: 'member' }
    : { user_id: 'demo-admin', display_name: '利用者A', role: 'admin' };
  async function database() {
    const saved = localStorage.getItem(key);
    if (saved !== null) return H.migrate(JSON.parse(saved));
    seed ??= Promise.all(['categories', 'products', 'events'].map(async table => {
      const response = await fetch('./samples/' + table + '.csv');
      if (!response.ok) throw new Error('サンプルCSVを読み込めません。');
      return [table, await response.text()];
    })).then(files => H.restore(Object.fromEntries(files)));
    return seed;
  }
  window.stockApi = {
    demo: true,
    async call(method, input) {
      const user = actor();
      const now = new Date().toISOString();
      if (method === 'snapshot') {
        const db = await database();
        return { actor: user, actor_names: { 'demo-admin': '利用者A', 'demo-member': '利用者B' }, ...H.project(db),
          categories: db.categories, products: db.products, product_categories: db.product_categories, events: db.events };
      }
      if (method === 'backup') {
        H.authorize(user, true);
        return H.backup(await database(), now);
      }
      H.req(navigator.locks, 'このブラウザではデモの安全な同時更新を利用できません。');
      return navigator.locks.request(key, async () => {
        if (method === 'reset' || method === 'empty') {
          H.authorize(user, true);
          if (method === 'reset') localStorage.removeItem(key);
          else localStorage.setItem(key, JSON.stringify(Object.fromEntries(H.tables.map(table => [table, []]))));
          return {};
        }
        H.req(method === 'execute', '操作が不正です。');
        const bytes = new TextEncoder().encode(JSON.stringify(H.canonical(input)));
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const digest = btoa(String.fromCharCode(...hash)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const result = H.execute(await database(), user, input, now, () => digest);
        if (!result.replayed) localStorage.setItem(key, JSON.stringify(result.db));
        return { result_id: result.result_id, replayed: result.replayed };
      });
    }
  };
})();
