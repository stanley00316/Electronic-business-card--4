// 通訊錄頁「收到的名片」小區：別人用自己的公開名片回傳給我時，只有我自己看得到。
// 可以打開對方的公開名片、收存到「已收存」清單、移回或移除。
// 這一區完全獨立：讀取失敗或功能尚未啟用時只在這一區顯示可重試的提示，不影響原本的搜尋、訂閱與手動好友。
// 所有姓名都用 textContent 放進畫面，不經過 HTML 解析。
const cardInbox = (() => {
  const root = document.getElementById('cardInbox');
  if (!root) return null;
  const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const q = selector => root.querySelector(selector);
  const els = {
    title: q('#cardInboxTitle'),
    note: q('.card-inbox-note'),
    inboxTab: q('#cardInboxTabNew'),
    savedTab: q('#cardInboxTabSaved'),
    status: q('#cardInboxStatus'),
    retry: q('#cardInboxRetry'),
    list: q('#cardInboxList'),
    pager: q('#cardInboxPager'),
    prev: q('#cardInboxPrev'),
    next: q('#cardInboxNext'),
    page: q('#cardInboxPage'),
    jump: q('#cardInboxJump')
  };
  const english = () => document.body.classList.contains('lang-en');
  const t = (zh, en) => english() ? en : zh;

  // box：目前看的是「新收到」還是「已收存」。generation：每次重新讀取都加一，舊的回應晚到就丟掉。
  let box = 'inbox';
  let generation = 0;
  let shownUser = '';
  let items = [];
  let state = 'loading';
  let notice = null;
  // page：目前第幾頁（從 0 起算）；hasMore：資料庫說還有下一頁。
  let page = 0;
  let hasMore = false;
  const busy = new Set();

  function api() {
    const cloud = window.UVACO_CLOUD;
    return cloud && typeof cloud.getReceivedCards === 'function' && typeof cloud.setReceivedCardStatus === 'function'
      ? cloud : null;
  }

  // 依狀態顯示說明；只有「讀不到」或「尚未啟用」時才出現重試按鈕。
  function stateMessage() {
    switch (state) {
      case 'loading': return t('正在讀取收到的名片…', 'Loading received cards…');
      case 'not_authenticated': return t('請先登入，才能查看別人回傳給你的名片。', 'Sign in to see cards others returned to you.');
      case 'not_enabled': return t('「收到的名片」功能目前還沒有開放，稍後可按重試；通訊錄其他功能不受影響。',
        'Received cards are not available yet. You can retry later; the rest of the directory still works.');
      case 'network': return t('暫時讀不到收到的名片，請確認網路後按重試。', 'Could not load received cards. Check your connection and retry.');
      case 'ready':
        if (items.length) return '';
        return box === 'saved'
          ? t('還沒有收存的名片。', 'No saved cards yet.')
          : t('目前沒有新收到的名片。', 'No new cards right now.');
      default: return '';
    }
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    try {
      return date.toLocaleDateString(english() ? 'en-US' : 'zh-TW', { year: 'numeric', month: 'short', day: 'numeric' });
    } catch (_e) {
      return '';
    }
  }

  function button(label, onClick, extraClass) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    if (extraClass) el.className = extraClass;
    el.addEventListener('click', onClick);
    return el;
  }

  function renderItem(item) {
    const li = document.createElement('li');
    const who = document.createElement('div');
    who.className = 'card-inbox-who';
    const name = document.createElement('div');
    name.className = 'card-inbox-name';
    // 只顯示目前語言的姓名；該語言空白時顯示「未提供姓名」，不借另一語言的姓名。
    name.textContent = (english() ? item.nameEn : item.nameZh) || t('未提供姓名', 'No name provided');
    const date = document.createElement('div');
    date.className = 'card-inbox-date';
    const when = formatDate(item.receivedAt);
    date.textContent = when ? t('收到日期：', 'Received: ') + when : '';
    who.append(name, date);

    const actions = document.createElement('div');
    actions.className = 'card-inbox-actions';
    // 只開啟對方的乾淨公開名片網址（card.html?id=對方編號），不帶任何其他參數。
    const open = document.createElement('a');
    open.className = 'card-inbox-open';
    open.href = 'card.html?id=' + encodeURIComponent(item.senderUserId);
    open.textContent = t('開啟名片', 'Open card');
    actions.appendChild(open);
    const isBusy = busy.has(item.returnId);
    const keep = box === 'saved'
      ? button(t('移回收件匣', 'Move to inbox'), () => change(item, 'new'))
      : button(t('收存', 'Save'), () => change(item, 'saved'));
    const remove = button(t('移除', 'Remove'), () => change(item, 'removed'), 'card-inbox-remove');
    keep.disabled = isBusy;
    remove.disabled = isBusy;
    actions.append(keep, remove);
    li.append(who, actions);
    return li;
  }

  function render() {
    els.title.textContent = t('收到的名片', 'Received cards');
    els.note.textContent = t('別人用自己的公開名片回傳給你，只有你看得到。', 'Cards others returned to you. Only you can see them.');
    els.inboxTab.textContent = t('新收到', 'New');
    els.savedTab.textContent = t('已收存', 'Saved');
    els.inboxTab.setAttribute('aria-pressed', String(box === 'inbox'));
    els.savedTab.setAttribute('aria-pressed', String(box === 'saved'));
    els.retry.textContent = t('重試', 'Retry');
    els.retry.hidden = !['network', 'not_enabled'].includes(state);
    els.status.textContent = notice ? t(notice[0], notice[1]) : stateMessage();
    els.list.replaceChildren(...(state === 'ready' ? items.map(renderItem) : []));
    // 分頁列：只有在讀取成功、而且有上一頁或下一頁時才出現。
    const paged = state === 'ready' && (page > 0 || hasMore);
    els.pager.hidden = !paged;
    els.pager.setAttribute('aria-label', t('收到的名片分頁', 'Received cards pages'));
    els.prev.textContent = t('上一頁', 'Previous');
    els.next.textContent = t('下一頁', 'Next');
    els.prev.disabled = page === 0;
    els.next.disabled = !hasMore;
    els.page.textContent = t('第 ' + (page + 1) + ' 頁', 'Page ' + (page + 1));
    els.jump.textContent = t('前往通訊錄名單', 'Go to directory list');
  }

  // keepNotice：收存／移除後重新讀取時保留「已收存」等提示。
  async function load(keepNotice) {
    const turn = ++generation;
    state = 'loading';
    if (keepNotice !== true) notice = null;
    render();
    const cloud = api();
    let result;
    if (!cloud) {
      result = { ok: false, reason: 'not_enabled', items: [] };
    } else {
      try {
        result = await cloud.getReceivedCards(box, page);
      } catch (_e) {
        result = { ok: false, reason: 'network', items: [] };
      }
    }
    if (turn !== generation) return;
    // 讀回來的是另一個帳號：先清掉畫面上舊帳號的清單，避免殘留別人的資料。
    const userId = String(result?.userId || '');
    if (userId !== shownUser) {
      items = [];
      const switched = shownUser !== '' && userId !== '' && page > 0;
      shownUser = userId;
      // 換了帳號：從第 1 頁重新讀，不沿用上一個帳號的頁碼。
      if (switched) {
        page = 0;
        load();
        return;
      }
    }
    if (!result || !result.ok) {
      items = [];
      hasMore = false;
      // 未登入時頁碼歸零，下次登入從第 1 頁開始。
      if (result?.reason === 'not_authenticated') page = 0;
      state = ['not_authenticated', 'not_enabled'].includes(result?.reason) ? result.reason : 'network';
    } else {
      items = result.items.filter(item => UUID.test(item.returnId) && UUID.test(item.senderUserId));
      hasMore = result.hasMore === true;
      // 這一頁剛好被清空（例如最後一筆收存了）：自動退回上一頁。
      if (!items.length && page > 0) {
        page -= 1;
        load(true);
        return;
      }
      state = 'ready';
    }
    render();
  }

  function goPage(step) {
    if (state !== 'ready') return;
    if (step < 0 && page === 0) return;
    if (step > 0 && !hasMore) return;
    page += step;
    load();
  }

  // 收存／移回／移除：同一筆處理中不能重複按；移除前先確認。
  async function change(item, status) {
    if (busy.has(item.returnId)) return;
    if (status === 'removed' && !window.confirm(t('確定要移除這張收到的名片嗎？', 'Remove this received card?'))) return;
    const cloud = api();
    if (!cloud) {
      state = 'not_enabled';
      render();
      return;
    }
    const turn = generation;
    busy.add(item.returnId);
    render();
    let result;
    try {
      result = await cloud.setReceivedCardStatus(item.returnId, status);
    } catch (_e) {
      result = { ok: false, status: 'network' };
    }
    busy.delete(item.returnId);
    if (turn !== generation) return;
    if (result && result.ok) {
      items = items.filter(entry => entry.returnId !== item.returnId);
      notice = status === 'saved' ? ['已收存，可在「已收存」查看。', 'Saved. Find it under Saved.']
        : status === 'new' ? ['已移回「新收到」。', 'Moved back to New.']
        : ['已移除。', 'Removed.'];
      // 重新讀取目前這一頁，讓後面的名片補上來、頁碼與「下一頁」保持正確。
      load(true);
      return;
    }
    if (result?.status === 'not_found' || result?.status === 'not_authenticated') {
      // 這筆已不屬於目前登入的帳號（可能換了帳號或已被移除）：重新讀取，不保留舊畫面。
      load();
      return;
    }
    notice = result?.status === 'not_enabled'
      ? ['「收到的名片」功能目前還沒有開放，請稍後再試。', 'Received cards are not available yet. Please try again later.']
      : ['沒有完成，請確認網路後再按一次。', 'That did not finish. Check your connection and try again.'];
    render();
  }

  function switchBox(next) {
    if (box === next && state === 'ready') return;
    box = next;
    items = [];
    page = 0;
    hasMore = false;
    load();
  }

  els.inboxTab.addEventListener('click', () => switchBox('inbox'));
  els.savedTab.addEventListener('click', () => switchBox('saved'));
  // 重試保留目前頁碼。
  els.retry.addEventListener('click', () => load());
  els.prev.addEventListener('click', () => goPage(-1));
  els.next.addEventListener('click', () => goPage(1));
  // 語言切換時只重新顯示文字，不重新讀取。
  new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  // 其他分頁登入／登出或換帳號：立刻清空畫面並重新讀取，不殘留上一個帳號的清單。
  window.addEventListener('storage', () => {
    items = [];
    shownUser = '';
    page = 0;
    hasMore = false;
    load();
  });
  // 回到這個分頁時重新讀取最新狀態（可能剛在名片頁收到新的回傳，或已換帳號）。
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') load(true);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => load());
  else load();
  return { reload: load };
})();
