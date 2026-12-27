// 收到名片的人（訪客）在公開名片上可以做的三件事：
//   1. 加入 LINE 好友：只有名片主人公開了合格的「個人 LINE」連結才顯示，仍由 LINE 讓使用者確認，不代表雙方已互加。
//   2. 存至手機通訊錄：沿用原本「加入通訊錄」的同一套流程。
//   3. 回傳我的名片：先清楚說明「把自己的公開名片回傳給誰」，使用者按「確認回傳」才送出；可隨時取消。
//      沒登入或沒有公開名片時，提供登入／建立名片，以及另行自願填寫的「留下資料」說明，絕不自動送出。
// 寄件人由資料庫依登入身分決定；這裡只多送「確認當下的我是誰」做防錯核對。所有文字都用 textContent。
// 需要先載入 share-public.js。
const cardReturnFlow = (() => {
  // share-public.js 沒載入（例如網路中斷）：安靜地回 null，交給原本的「加入通訊錄」等功能，不讓頁面出錯。
  let pub = null;
  try { pub = typeof cardSharePublic === 'object' ? cardSharePublic : null; } catch { pub = null; }
  if (!pub) return null;
  const t = pub.translate;
  const byId = id => document.getElementById(id);
  const group = byId('cardExchangeVisitor');
  const dialog = byId('cardReturn');
  if (!group || !dialog) return null;
  const el = {
    groupTitle: byId('visitorTitle'), addLine: byId('visitorAddLine'), lineNote: byId('visitorLineNote'),
    save: byId('visitorSaveContact'), returnBtn: byId('visitorReturnCard'),
    heading: byId('returnHeading'), close: byId('returnClose'), body: byId('returnBody'),
    status: byId('returnStatus'), actions: byId('returnActions')
  };

  // generation：每次開／關確認視窗或重新確認身分都加一，晚到的結果不會蓋到新畫面。
  let generation = 0;
  let recipientId = '';
  let identity = null;
  let sending = false;
  let restoreFocus = null;

  function cloud() {
    const api = window.UVACO_CLOUD;
    return api && typeof api.getMyCardReturnIdentity === 'function' && typeof api.returnMyCard === 'function' ? api : null;
  }

  // 確認視窗內容一律重新建立：說明文字＋按鈕，全部用 textContent。
  function paragraph(text, className) {
    const p = document.createElement('p');
    p.textContent = text;
    if (className) p.className = className;
    return p;
  }

  function actionButton(label, onClick, primary) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.className = primary ? 'return-primary' : 'return-secondary';
    button.addEventListener('click', onClick);
    return button;
  }

  function show(paragraphs, buttons, status) {
    el.body.replaceChildren(...paragraphs);
    el.actions.replaceChildren(...buttons);
    el.status.textContent = status || '';
  }

  function nameOfRecipient() {
    const snap = pub.snapshot();
    return snap && snap.id === recipientId ? snap.name : t('這位名片主人', 'this card owner');
  }

  // 前往其他頁面前：「留下資料」還有沒送出的內容就先問，避免草稿丟失。
  function leaveTo(url) {
    if (pub.hasUnsentLead() && !window.confirm(t('「留下資料」還有沒送出的內容，離開本頁可能不會保留。確定要前往嗎？',
      'You have unsent text in “Contact Me”. Leaving this page may lose it. Continue?'))) return;
    window.location.href = url;
  }

  function backHere() {
    return 'card.html?id=' + encodeURIComponent(recipientId);
  }

  // 另一個自願選項：打開原本的「留下資料」表單，由使用者自己填寫、自己按送出。
  function leadButton() {
    return actionButton(t('改用「留下資料」', 'Use “Contact Me” instead'), () => {
      dialog.close();
      if (typeof openLeadModal === 'function') openLeadModal();
    });
  }

  const leadNote = () => paragraph(t('也可以改用「留下資料」，自己填寫想留給對方的聯絡方式並按送出；不會自動送出任何資料。',
    'You can also use “Contact Me” to type the contact details you choose and send them yourself. Nothing is sent automatically.'), 'return-note');

  function cancelButton() {
    return actionButton(t('取消', 'Cancel'), () => dialog.close());
  }

  function retryButton() {
    return actionButton(t('重試', 'Retry'), () => checkIdentity(), true);
  }

  // 依登入與名片狀態，顯示「確認回傳」或對應的選項。
  function renderIdentity(result) {
    const recipient = nameOfRecipient();
    if (!result || !result.ok) {
      if (result?.reason === 'not_authenticated') {
        return show([
          paragraph(t('要把你的名片回傳給「' + recipient + '」，請先登入並建立自己的公開名片。',
            'To return your card to “' + recipient + '”, sign in and create your own public card first.')),
          leadNote()
        ], [
          actionButton(t('登入', 'Sign in'), () => leaveTo('auth.html?next=' + encodeURIComponent(backHere())), true),
          leadButton(), cancelButton()
        ]);
      }
      return show([
        paragraph(result?.reason === 'not_enabled'
          ? t('名片回傳功能目前還沒有開放，請稍後再試。', 'Returning cards is not available yet. Please try again later.')
          : t('暫時無法確認你的登入與名片，請確認網路後重試。', 'Could not check your sign-in and card. Check your connection and retry.')),
        leadNote()
      ], [retryButton(), leadButton(), cancelButton()]);
    }
    if (result.userId === recipientId) {
      return show([paragraph(t('這是你自己的名片，不能回傳給自己。', 'This is your own card. You cannot return it to yourself.'))], [cancelButton()]);
    }
    if (!result.hasPublicCard) {
      return show([
        paragraph(result.hasCard
          ? t('你的名片目前沒有公開，公開後才能回傳給「' + recipient + '」。', 'Your card is not public yet. Make it public to return it to “' + recipient + '”.')
          : t('你還沒有自己的名片，建立並公開後才能回傳給「' + recipient + '」。', 'You do not have a card yet. Create a public card to return it to “' + recipient + '”.')),
        leadNote()
      ], [
        actionButton(result.hasCard ? t('前往編輯名片', 'Edit my card') : t('建立我的名片', 'Create my card'),
          () => leaveTo(result.hasCard ? 'edit.html' : 'edit.html?mode=onboarding&next=' + encodeURIComponent(backHere())), true),
        leadButton(), cancelButton()
      ]);
    }
    // 只用本人自己這一語言、已確認公開的姓名；沒有就保守寫「電子名片」，不拿內部舊姓名或另一語言補。
    const field = key => String(result[key + t('Zh', 'En')] || '').trim();
    const ownName = field('name');
    const mine = ownName || t('電子名片', 'e-card');
    show([
      ownCardArt(ownName, field('title'), field('company')),
      selfLink(result.userId),
      paragraph(ownName
        ? t('將「' + mine + '」的公開名片回傳給「' + recipient + '」？', 'Return the public card of “' + mine + '” to “' + recipient + '”?')
        : t('將你的電子名片回傳給「' + recipient + '」？', 'Return your e-card to “' + recipient + '”?'), 'return-question'),
      paragraph(t('回傳只會出現在對方自己的「收到的名片」收件匣；不會加入群組、不會寫入對方或你的通訊錄。',
        'It only appears in their own “Received cards” inbox. It is not added to any group or contact list.'), 'return-note'),
      paragraph(t('「留下資料」是另一個功能：你填寫的內容會送到名片主人的管理後台，和這裡的私人回傳不同。',
        '“Contact Me” is different: what you type is sent to the card owner’s admin dashboard, unlike this private return.'), 'return-note')
    ], [actionButton(t('確認回傳', 'Confirm return'), confirmReturn, true), cancelButton()]);
  }

  // 本人的藍金小卡：只放自己已公開的姓名、職稱、公司（沒有就省略），右上角是平台小字。
  // 全部用 textContent，不使用收件人（這張名片主人）的任何資料。
  function ownCardArt(name, title, company) {
    const art = document.createElement('div');
    art.className = 'exchange-art return-art';
    art.setAttribute('aria-hidden', 'true');
    const part = (tag, className, text) => {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      return node;
    };
    art.append(part('span', 'exchange-star', '✦'), part('span', 'exchange-platform', pub.PLATFORM),
      part('strong', 'exchange-name', name || t('電子名片', 'e-card')));
    if (title) art.append(part('span', 'exchange-title', title));
    if (company) art.append(part('span', 'exchange-company', company));
    return art;
  }

  // 另開新分頁看自己的公開名片，確認內容；不離開這一頁、不影響「留下資料」草稿。
  function selfLink(userId) {
    const link = document.createElement('a');
    link.className = 'return-self-link';
    link.href = 'card.html?id=' + encodeURIComponent(userId);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = t('查看自己的公開名片', 'View my public card');
    return link;
  }

  // 重新確認目前登入的是誰、有沒有公開名片；換帳號時也會走這裡，舊的確認畫面會被換掉。
  async function checkIdentity() {
    const turn = ++generation;
    identity = null;
    show([paragraph(t('正在確認你的登入與名片…', 'Checking your sign-in and card…'))], [cancelButton()]);
    const api = cloud();
    let result;
    if (!api) result = { ok: false, reason: 'not_enabled' };
    else {
      try { result = await api.getMyCardReturnIdentity(); } catch { result = { ok: false, reason: 'network' }; }
    }
    if (turn !== generation || !dialog.open) return;
    identity = result && result.ok ? result : null;
    renderIdentity(result);
  }

  const resultText = {
    sent: ['已把你的名片回傳給對方。', 'Your card was returned.'],
    already_sent: ['你今天已回傳過，對方的「收到的名片」已有你的名片。', 'You already returned your card today. It is in their received cards.'],
    rate_limited: ['回傳次數太多，請稍後再試。', 'Too many returns. Please try again later.'],
    recipient_unavailable: ['這張名片目前無法接收回傳。', 'This card cannot receive returns right now.'],
    no_public_card: ['你的名片目前沒有公開，無法回傳。', 'Your card is not public, so it cannot be returned.'],
    self: ['這是你自己的名片，不能回傳給自己。', 'This is your own card. You cannot return it to yourself.'],
    not_enabled: ['名片回傳功能目前還沒有開放，請稍後再試；也可以改用「留下資料」。', 'Returning cards is not available yet. Try later, or use “Contact Me”.'],
    network: ['沒有完成回傳，請確認網路後重試。', 'The return did not finish. Check your connection and retry.']
  };

  // 使用者按「確認回傳」才送出。送出前再核對：仍是同一張公開名片、仍是同一個登入帳號。
  async function confirmReturn() {
    if (sending || !identity) return;
    const turn = generation;
    if (pub.cardId() !== recipientId) {
      dialog.close();
      return;
    }
    const api = cloud();
    if (!api) return renderIdentity({ ok: false, reason: 'not_enabled' });
    sending = true;
    el.actions.querySelectorAll('button').forEach(button => { button.disabled = true; });
    el.status.textContent = t('正在回傳…', 'Returning…');
    let result;
    try {
      result = await api.returnMyCard(recipientId, identity.userId);
    } catch {
      result = { ok: false, status: 'network' };
    } finally {
      sending = false;
    }
    if (turn !== generation || !dialog.open) return;
    const status = result?.status || 'network';
    if (status === 'account_changed' || status === 'not_authenticated') {
      // 登入帳號在確認期間變了：重新確認身分，請使用者再看一次要用哪張名片回傳。
      await checkIdentity();
      if (dialog.open) el.status.textContent = t('登入帳號已變更，請重新確認要回傳的名片。', 'Your sign-in changed. Please confirm again.');
      return;
    }
    const text = resultText[status] || resultText.network;
    if (result?.ok) {
      show([paragraph(t(text[0], text[1]), 'return-question')], [actionButton(t('完成', 'Done'), () => dialog.close(), true)]);
      return;
    }
    const retryable = status === 'network' || status === 'not_enabled' || status === 'rate_limited';
    show([paragraph(t(text[0], text[1]))],
      retryable ? [actionButton(t('重試', 'Retry'), confirmReturn, true), leadButton(), cancelButton()] : [leadButton(), cancelButton()]);
  }

  function openReturn() {
    if (dialog.open) return;
    recipientId = pub.cardId();
    if (!recipientId) return;
    restoreFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : el.returnBtn;
    el.heading.textContent = t('回傳我的名片', 'Return my card');
    el.close.setAttribute('aria-label', t('關閉', 'Close'));
    dialog.showModal();
    checkIdentity();
  }

  // 關閉（取消、× 或 Esc）：作廢進行中的結果，焦點回到原本的按鈕。已送出的請求由資料庫判斷，不會重複。
  dialog.addEventListener('close', () => {
    generation++;
    identity = null;
    const target = restoreFocus || el.returnBtn;
    restoreFocus = null;
    if (target && typeof target.focus === 'function') target.focus();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  // 其他分頁登入、登出或換帳號：確認視窗開著就重新確認，避免用錯帳號回傳。
  window.addEventListener('storage', () => {
    if (dialog.open && !sending) checkIdentity();
  });

  function paintGroup(lineUrl) {
    el.groupTitle.textContent = t('與名片主人交換', 'Exchange with this card owner');
    el.addLine.textContent = t('加入 LINE 好友', 'Add on LINE');
    el.save.textContent = t('存至手機通訊錄', 'Save to phone contacts');
    el.returnBtn.textContent = t('回傳我的名片', 'Return my card');
    el.lineNote.textContent = t('加入好友會在 LINE 內由你確認，不代表雙方已互加。', 'You confirm adding in LINE. This does not mean you are already connected.');
    el.addLine.hidden = !lineUrl;
    el.lineNote.hidden = !lineUrl;
    if (lineUrl) el.addLine.href = lineUrl;
    else el.addLine.removeAttribute('href');
  }

  // 「加入 LINE 好友」點下時再核對一次連結仍合格、名片仍公開，才交給 LINE。
  el.addLine.addEventListener('click', event => {
    const url = pub.personalLine();
    if (!url || url !== el.addLine.getAttribute('href')) {
      event.preventDefault();
      paintGroup(url);
    }
  });
  // 沿用原本「加入通訊錄」按鈕的完整流程（含 LINE 內建瀏覽器說明與備援）。
  el.save.addEventListener('click', () => {
    const link = byId('vCardDownloadLink');
    if (link) link.click();
  });
  el.returnBtn.addEventListener('click', openReturn);
  el.close.addEventListener('click', () => dialog.close());
  // 切換語言時重新顯示按鈕文字（連結仍重新核對一次是否合格）。
  if (typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      if (!group.hidden) paintGroup(pub.personalLine());
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  // 名片載入完成後呼叫：只有可交換的公開名片才顯示這一組；名片主人看自己的名片時不顯示（改用「分享名片」）。
  // 訪客三鈕出現時，只把舊版重複的「加入通訊錄」按鈕藏起來（仍保留，讓「存至手機通訊錄」沿用它的點擊流程）；
  // 三鈕沒出現（名片主人、私人預覽等）就恢復原本樣子。
  const legacySave = byId('vCardDownloadLink');
  const legacyDisplay = legacySave ? legacySave.style.display : '';
  function syncLegacySave() {
    if (!legacySave) return;
    legacySave.style.display = group.hidden ? legacyDisplay : 'none';
  }

  // 名片剛載入時主題與淡入動畫還沒完成，第一次檢查可能誤判「沒有 LINE」。
  // 這裡只重新核對「加入 LINE 好友」這一顆（不重畫整組、不移動焦點），條件與 personalLine() 完全相同：
  // 載入後固定幾次延遲重檢（有上限，不會一直輪詢）、淡入動畫結束與主題變更時再核對。
  const LINE_RECHECK_DELAYS = [150, 400, 800, 1500, 3000];
  const LINE_SETTLE_LIMIT = 12;
  let lineRun = 0;
  let lineCardId = '';
  let lineTimers = [];
  let lineSettleLeft = 0;
  function refreshLine() {
    if (!lineCardId || group.hidden || pub.cardId() !== lineCardId) return;
    const url = pub.personalLine() || '';
    const shown = el.addLine.hidden ? '' : (el.addLine.getAttribute('href') || '');
    if (url === shown) return;
    el.addLine.hidden = !url;
    el.lineNote.hidden = !url;
    if (url) el.addLine.href = url;
    else el.addLine.removeAttribute('href');
  }
  function stopLineChecks() {
    lineRun++;
    lineCardId = '';
    lineSettleLeft = 0;
    if (typeof clearTimeout === 'function') lineTimers.forEach(timer => clearTimeout(timer));
    lineTimers = [];
  }
  function startLineChecks(id) {
    stopLineChecks();
    if (group.hidden) return;
    const run = lineRun;
    lineCardId = id;
    lineSettleLeft = LINE_SETTLE_LIMIT;
    if (typeof setTimeout === 'function') {
      lineTimers = LINE_RECHECK_DELAYS.map(ms => setTimeout(() => { if (run === lineRun) refreshLine(); }, ms));
    }
  }
  function onSettle() {
    if (lineSettleLeft <= 0) return;
    lineSettleLeft--;
    refreshLine();
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('animationend', onSettle, true);
    document.addEventListener('transitionend', onSettle, true);
  }
  if (typeof MutationObserver === 'function') {
    const themeWatch = new MutationObserver(refreshLine);
    themeWatch.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    if (document.documentElement) themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
  }

  async function ready() {
    const id = pub.cardId();
    stopLineChecks();
    group.hidden = true;
    syncLegacySave();
    if (!id) return;
    paintGroup(pub.personalLine());
    let viewer = '';
    try {
      const session = window.UVACO_CLOUD && typeof UVACO_CLOUD.getSession === 'function' ? await UVACO_CLOUD.getSession() : null;
      viewer = String(session?.session?.user?.id || '').toLowerCase();
    } catch { viewer = ''; }
    if (pub.cardId() !== id) return;
    group.hidden = viewer === id;
    syncLegacySave();
    paintGroup(pub.personalLine());
    startLineChecks(id);
  }

  return { ready };
})();
