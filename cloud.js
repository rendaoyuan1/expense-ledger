(() => {
  'use strict';
  const KEY = 'expense_ledger_records_v1';
  const BUCKET = 'receipts';
  const q = (s) => document.querySelector(s);
  const bridge = window.__ledger;
  let client = null;
  let user = null;
  let channel = null;
  let activeUserId = null;
  let syncing = false;
  let refreshQueued = false;

  function showGate(mode, message) {
    const gate = q('#cloud-gate');
    gate.style.display = 'grid';
    q('#gate-config').style.display = mode === 'config' ? 'block' : 'none';
    q('#gate-login').style.display = mode === 'login' ? 'block' : 'none';
    q('#gate-user').style.display = mode === 'user' ? 'block' : 'none';
    q('#gate-msg').style.display = message ? 'block' : 'none';
    q('#gate-msg').textContent = message || '';
    if (mode === 'config') {
      q('#gate-title').textContent = '云端服务还未配置';
      q('#gate-desc').textContent = '完成一次云端设置后，这个网址就能在手机和电脑上使用同一份消费记录。';
      q('#gate-config').textContent = '需要 Supabase 项目地址和公开 publishable/anon key，并在 SQL Editor 执行 cloud-schema.sql。将项目地址和公开 key 填入 cloud-config.js。不要放 service_role/secret key。';
    } else if (mode === 'login') {
      q('#gate-title').textContent = '登录消费台账';
      q('#gate-desc').textContent = '手机和电脑分别登录一次，使用同一个邮箱即可同步记录和附件。点开邮件链接后，请查看邮箱新开的台账标签页。';
    } else if (mode === 'user') {
      q('#gate-title').textContent = '云端账户';
      q('#gate-desc').textContent = '当前账户：' + (user && user.email ? user.email : '');
      q('#gate-user').innerHTML = '<button class="btn secondary" id="gate-signout" type="button">退出登录</button>';
      q('#gate-signout').onclick = () => client.auth.signOut();
    } else if (mode === 'loading') {
      q('#gate-title').textContent = '正在同步记录';
      q('#gate-desc').textContent = '正在从云端读取你的消费记录…';
    }
  }

  function showError(error) {
    console.error(error);
    const message = error && error.message ? error.message : '请检查网络和云端配置';
    if (window.toast) window.toast('云端操作失败：' + message);
  }

  function authRedirectError() {
    const query = new URLSearchParams(location.search);
    const fragment = new URLSearchParams(location.hash.replace(/^#/, ''));
    const code = query.get('error_code') || fragment.get('error_code') || query.get('error') || fragment.get('error') || '';
    const detail = query.get('error_description') || fragment.get('error_description') || '';
    if (!code && !detail) return '';
    if (/expired|invalid|already used|otp_expired/i.test(code + ' ' + detail)) {
      return '登录链接已失效或已使用。请重新发送，并只打开最新邮件中的登录链接。';
    }
    return '登录没有完成：' + (detail || code) + '。请重新发送登录链接后再试。';
  }

  function hideGate() {
    q('#cloud-gate').style.display = 'none';
    q('#cloud-account').style.display = 'flex';
    q('#cloud-user-label').textContent = '☁ ' + ((user && user.email) || '已同步');
  }

  function readLocal() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (_) { return []; }
  }

  function normalizeRecord(record) {
    const rawStatus = record.status || record.reimbursementStatus || 'pending';
    const statusMap = {
      pending:'pending', submitted:'submitted', reimbursed:'reimbursed',
      '待报销':'pending', '待处理':'pending', '未报销':'pending',
      '已提交':'submitted', '报销中':'submitted', '已报销':'reimbursed'
    };
    return {...record, status:statusMap[rawStatus] || 'pending'};
  }

  function cacheRecords(records) {
    try {
      const safe = records.map((r) => ({...r, attachments:(r.attachments || []).map(({dataUrl, ...a}) => a)}));
      localStorage.setItem(KEY, JSON.stringify(safe));
    } catch (_) { /* cloud remains the source of truth */ }
  }

  function fileExtension(name, type) {
    const match = String(name || '').match(/\.([a-z0-9]{1,8})$/i);
    if (match) return match[1].toLowerCase();
    if (type === 'application/pdf') return 'pdf';
    if (type === 'image/png') return 'png';
    if (type === 'image/webp') return 'webp';
    return 'jpg';
  }

  async function createCloudPayload(record) {
    const previous = bridge.getRecords().find((r) => r.id === record.id);
    const oldPaths = (previous && previous.attachments ? previous.attachments : []).map((a) => a.path).filter(Boolean);
    const newPaths = [];
    const attachments = [];
    for (const attachment of (record.attachments || [])) {
      if (attachment.path) {
        attachments.push({name:attachment.name, type:attachment.type, size:attachment.size, path:attachment.path});
        continue;
      }
      if (!attachment.dataUrl) continue;
      const blob = await (await fetch(attachment.dataUrl)).blob();
      const type = blob.type || attachment.type || 'application/octet-stream';
      const path = user.id + '/' + record.id + '/' + crypto.randomUUID() + '.' + fileExtension(attachment.name, type);
      const result = await client.storage.from(BUCKET).upload(path, blob, {contentType:type, upsert:false});
      if (result.error) {
        if (newPaths.length) await client.storage.from(BUCKET).remove(newPaths);
        throw result.error;
      }
      newPaths.push(path);
      attachments.push({name:attachment.name, type, size:attachment.size, path});
    }
    const payload = {...record, attachments};
    const result = await client.from('expense_records').upsert({id:record.id, user_id:user.id, payload, updated_at:new Date().toISOString()}, {onConflict:'user_id,id'});
    if (result.error) {
      if (newPaths.length) await client.storage.from(BUCKET).remove(newPaths);
      throw result.error;
    }
    const keep = new Set(attachments.map((a) => a.path));
    const removed = oldPaths.filter((path) => !keep.has(path));
    if (removed.length) await client.storage.from(BUCKET).remove(removed);
    return payload;
  }

  async function hydrate(record) {
    const attachments = await Promise.all((record.attachments || []).map(async (a) => {
      if (!a.path) return a;
      const result = await client.storage.from(BUCKET).createSignedUrl(a.path, 3600);
      if (result.error) return {...a, dataUrl:''};
      return {...a, dataUrl:result.data.signedUrl};
    }));
    return {...record, attachments};
  }

  async function refreshRecords() {
    if (!client || !user) return;
    if (syncing) { refreshQueued = true; return; }
    syncing = true;
    try {
      do {
        refreshQueued = false;
        const result = await client.from('expense_records').select('id,payload').order('updated_at', {ascending:false});
        if (result.error) throw result.error;
        const records = await Promise.all((result.data || []).map((row) => hydrate(row.payload)));
        bridge.setRecords(records);
        cacheRecords(records);
        window.render();
      } while (refreshQueued);
    } catch (error) { showError(error); }
    finally { syncing = false; }
  }

  async function activate(session) {
    if (!session || !session.user) {
      user = null;
      activeUserId = null;
      if (channel) { await client.removeChannel(channel); channel = null; }
      bridge.setRecords([]);
      window.render();
      q('#cloud-account').style.display = 'none';
      showGate(client ? 'login' : 'config');
      return;
    }
    user = session.user;
    if (activeUserId === user.id) return;
    activeUserId = user.id;
    showGate('loading');
    try {
      const localRecords = readLocal();
      const probe = await client.from('expense_records').select('id').limit(1);
      if (probe.error) throw probe.error;
      if ((!probe.data || probe.data.length === 0) && localRecords.length && localRecords.every((r) => (r.attachments || []).every((a) => !a.path || a.dataUrl))) {
        if (!confirm('发现这台设备里有 ' + localRecords.length + ' 笔旧记录。要把这些记录和附件导入云端吗？点取消会保留本机记录并退出登录，之后可再登录导入。')) {
          const signedOut = await client.auth.signOut();
          if (signedOut.error) throw signedOut.error;
          return;
        }
        for (const record of localRecords) await createCloudPayload(normalizeRecord(record));
      }
      await refreshRecords();
      hideGate();
      if (channel) await client.removeChannel(channel);
      channel = client.channel('expenses-' + user.id).on('postgres_changes', {event:'*', schema:'public', table:'expense_records', filter:'user_id=eq.' + user.id}, () => refreshRecords()).subscribe();
    } catch (error) {
      activeUserId = null;
      showGate('login');
      q('#gate-msg').style.display = 'block';
      q('#gate-msg').textContent = '连接失败：' + (error.message || '请检查 SQL 和 Supabase 配置');
    }
  }

  async function init() {
    const config = window.EXPENSE_SUPABASE || {};
    if (!config.url || !config.key || !window.supabase || !window.supabase.createClient) {
      showGate('config');
      return;
    }
    client = window.supabase.createClient(config.url, config.key, {auth:{flowType:'implicit', detectSessionInUrl:true}});
    client.auth.onAuthStateChange((_event, session) => setTimeout(() => activate(session), 0));
    const result = await client.auth.getSession();
    if (result.error) { showGate('login', authRedirectError() || result.error.message); return; }
    await activate(result.data.session);
    if (!result.data.session) {
      const redirectError = authRedirectError();
      if (redirectError) showGate('login', redirectError);
    }
  }

  async function saveForm() {
    if (!user) return;
    const amount = Number(q('#amount').value);
    const merchant = q('#merchant').value.trim();
    const reason = q('#reason').value.trim();
    if (!amount || amount <= 0 || !merchant || !reason) { window.toast('请填写金额、商户和消费理由'); return; }
    const records = bridge.getRecords();
    const editId = bridge.getEditId();
    const old = records.find((r) => r.id === editId);
    const record = {
      id:editId || Date.now() + '_' + Math.random().toString(36).slice(2,8),
      createdAt:(old && old.createdAt) || new Date().toISOString(),
      spentAt:q('#spent').value,
      amount,
      currency:q('#currency').value,
      merchant,
      category:q('#category').value,
      paymentMethod:q('#pay').value,
      project:q('#project').value.trim(),
      reason,
      note:q('#note').value.trim(),
      status:(document.querySelector('input[name=status]:checked') || {}).value || 'pending',
      attachments:bridge.getAttachments()
    };
    const button = q('#save');
    button.disabled = true;
    try {
      await createCloudPayload(record);
      await refreshRecords();
      window.toast(editId ? '记录已更新并同步' : '已保存并同步到云端');
      window.reset();
      window.page('dashboard');
    } catch (error) { showError(error); }
    finally { button.disabled = false; }
  }

  async function removeRecord(id) {
    const record = bridge.getRecords().find((r) => r.id === id);
    if (!record || !confirm('确定删除这笔消费记录吗？')) return;
    try {
      const result = await client.from('expense_records').delete().eq('id', id).eq('user_id', user.id);
      if (result.error) throw result.error;
      const paths = (record.attachments || []).map((a) => a.path).filter(Boolean);
      if (paths.length) await client.storage.from(BUCKET).remove(paths);
      await refreshRecords();
      window.toast('记录已删除并同步');
    } catch (error) { showError(error); }
  }

  function csvText(records) {
    const headers = ['消费日期','消费时间','商户','金额','币种','分类','支付方式','项目/部门','消费理由','备注','报销状态','附件数量'];
    const labels = {pending:'待报销', submitted:'已提交', reimbursed:'已报销'};
    const quote = (value) => '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
    const rows = records.map((r) => [(r.spentAt || '').slice(0,10),r.spentAt,r.merchant,r.amount,r.currency,r.category,r.paymentMethod,r.project,r.reason,r.note,labels[r.status] || r.status,(r.attachments || []).length]);
    return '\ufeff' + [headers].concat(rows).map((row) => row.map(quote).join(',')).join('\r\n');
  }

  async function exportable(records) {
    return Promise.all(records.map(async (record) => {
      const attachments = await Promise.all((record.attachments || []).map(async (a) => {
        if (!a.path) return a;
        const result = await client.storage.from(BUCKET).download(a.path);
        if (result.error) throw result.error;
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(result.data);
        });
        return {...a, dataUrl};
      }));
      return {...record, attachments};
    }));
  }

  function rangeLabel() { return (q('#efrom').value || 'all') + '_to_' + (q('#eto').value || 'all'); }

  async function importJson(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const source = JSON.parse(await file.text());
      if (!Array.isArray(source)) throw new Error('JSON 格式不正确');
      const records = source.map(normalizeRecord).map((record) => ({...record, attachments:(record.attachments || []).map((a) => a.dataUrl ? {...a, path:null} : a)}));
      for (const record of records) await createCloudPayload(record);
      await refreshRecords();
      window.toast('已导入并同步 ' + records.length + ' 笔记录');
    } catch (error) { showError(error); }
    finally { input.value = ''; }
  }

  document.addEventListener('submit', (event) => {
    if (event.target.id !== 'form') return;
    event.preventDefault(); event.stopImmediatePropagation(); saveForm();
  }, true);

  document.addEventListener('click', (event) => {
    if (!user) return;
    const action = event.target.closest('#records [data-a]');
    if (action) {
      event.preventDefault(); event.stopImmediatePropagation();
      const id = action.dataset.id;
      if (action.dataset.a === 'detail') window.detail(id);
      if (action.dataset.a === 'edit') window.fill(bridge.getRecords().find((r) => r.id === id));
      if (action.dataset.a === 'delete') removeRecord(id);
      return;
    }
    const button = event.target.closest('#csv, #json, #report');
    if (!button) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (button.id === 'csv') window.download('reimbursement_' + rangeLabel() + '.csv', csvText(window.filtered(true)), 'text/csv;charset=utf-8');
    if (button.id === 'json') exportable(bridge.getRecords()).then((data) => window.download('expense_backup_' + new Date().toISOString().slice(0,10) + '.json', JSON.stringify(data,null,2), 'application/json;charset=utf-8')).catch(showError);
    if (button.id === 'report') exportable(window.filtered(true)).then((data) => window.download('reimbursement_' + rangeLabel() + '.html', window.report(data), 'text/html;charset=utf-8')).catch(showError);
  }, true);

  document.addEventListener('change', (event) => {
    if (event.target.id !== 'import') return;
    event.preventDefault(); event.stopImmediatePropagation(); importJson(event.target);
  }, true);

  q('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!client) return;
    const button = q('#login-button');
    button.disabled = true; button.textContent = '正在发送…';
    try {
      const result = await client.auth.signInWithOtp({email:q('#login-email').value.trim(), options:{emailRedirectTo:location.origin + location.pathname}});
      if (result.error) throw result.error;
      q('#gate-msg').style.display = 'block';
      q('#gate-msg').textContent = '登录链接已发送。请打开最新邮件中的链接；邮箱可能会新开标签页。手机和电脑需分别用同一邮箱登录，记录会自动同步。';
    } catch (error) {
      q('#gate-msg').style.display = 'block'; q('#gate-msg').textContent = '发送失败：' + error.message;
    } finally { button.disabled = false; button.textContent = '发送登录链接'; }
  });

  q('#signout').addEventListener('click', () => { if (client) client.auth.signOut(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && user) refreshRecords(); });

  init().catch((error) => { showGate('config', error.message); });
})();

