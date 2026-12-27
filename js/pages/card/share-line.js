// 只填公開名片專用的 LIFF ID，入口為 card.html。留空時不連線，也不借用會員登入設定。
const CARD_SHARE_LIFF_ID = '2008810712-g2yI0a0o';
// 「LINE 傳送名片」：只有使用者在交換面板按下按鈕時才下載 LINE 元件、必要時登入，再打開 LINE 選好友。
// 送出的只有一張藍金卡片（版面與交換面板上的預覽相同），整張只有「查看電子名片」按鈕帶乾淨網址。
// 登入回來不會自動選人或送出，必須再手動按一次；取消、錯誤、換卡都不會誤發。
const cardShareLine = (() => {
  const GOLD = '#FFDC91';
  const enabled = /^\d+-[a-zA-Z0-9_-]+$/.test(CARD_SHARE_LIFF_ID);
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  let initializing;

  // 一張藍金卡片：左上細小星芒、右上淡灰藍平台小字、姓名、金色職稱、白色公司、金色按鈕、右下細金弧線。
  // 沒有職稱或公司就整行省略；平台小字只是說明，絕不當成公司。
  function message({ name, title, company, cta, url, platform }) {
    return {
      type: 'flex', altText: name + ' · ' + cta,
      contents: { type: 'bubble', body: {
        type: 'box', layout: 'vertical', paddingAll: '20px', backgroundColor: '#061939',
        background: { type: 'linearGradient', angle: '135deg', startColor: '#061939', endColor: '#174EDC' },
        contents: [
          // 右下角的細金弧線：用圓框畫出，放在卡片右下方，只露出一段弧。
          { type: 'box', layout: 'vertical', contents: [], position: 'absolute',
            offsetTop: '96px', offsetStart: '68%', width: '220px', height: '220px',
            cornerRadius: '110px', borderWidth: '1px', borderColor: '#F5CF81' },
          { type: 'box', layout: 'horizontal', contents: [
            { type: 'text', text: '✦', color: GOLD, size: 'xs', flex: 0, gravity: 'center' },
            { type: 'text', text: platform, color: '#9FB0CF', size: 'xxs', weight: 'regular', flex: 1, align: 'end', gravity: 'center' }
          ] },
          // 文字區右側留白，長職稱、長公司換行時不會壓到金弧。
          { type: 'box', layout: 'vertical', margin: 'lg', paddingEnd: '18%', contents: [
            { type: 'text', text: name, color: '#FFFFFF', size: 'xl', weight: 'bold', wrap: true },
            ...(title ? [{ type: 'text', text: title, color: GOLD, size: 'sm', weight: 'bold', wrap: true, margin: 'sm' }] : []),
            ...(company ? [{ type: 'text', text: company, color: '#FFFFFF', size: 'sm', wrap: true, margin: 'xs' }] : [])
          ] },
          { type: 'button', style: 'secondary', color: '#FFDA8E', margin: 'xl', height: 'sm',
            action: { type: 'uri', label: cta, uri: url } }
        ]
      } }
    };
  }

  // 一般訪客不下載 LINE。下載與初始化失敗分開回報，選人期間不設倒數，以免重複送出。
  function initialize() {
    if (!initializing) {
      initializing = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timer = setTimeout(() => fail('LIFF_LOAD'), 15000);
        function fail(code) {
          clearTimeout(timer);
          script.remove();
          reject(new Error(code));
        }
        async function start() {
          try {
            await window.liff.init({ liffId: CARD_SHARE_LIFF_ID });
            clearTimeout(timer);
            resolve(window.liff);
          } catch { fail('LIFF_INIT'); }
        }
        if (window.liff) return start();
        script.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
        script.referrerPolicy = 'no-referrer';
        script.onload = () => (window.liff ? start() : fail('LIFF_LOAD'));
        script.onerror = () => fail('LIFF_LOAD');
        document.head.appendChild(script);
      }).catch(error => {
        initializing = undefined;
        throw error;
      });
    }
    return initializing;
  }

  // 是不是 LINE 登入返回的網址（帶 shareLine=1 或 liff.state）。
  function isReturn() {
    const params = new URLSearchParams(location.search);
    return params.get('shareLine') === '1' || params.has('liff.state');
  }

  // 登入返回：先讓 LINE 元件讀完網址上的一次性登入資料，再把網址清成乾淨的 ?id=。
  // 只回報要顯示哪種提示，不會選人或傳送。回傳 'choose'（已登入，請再按一次）、'retry'（未完成）或 ''。
  async function resume() {
    if (!isReturn()) return '';
    const params = new URLSearchParams(location.search);
    const id = params.get('id');
    let loggedIn = false;
    try {
      if (enabled) loggedIn = (await initialize()).isLoggedIn();
    } catch { /* 仍可查看原名片，並由使用者決定是否重試。 */ }
    const valid = typeof id === 'string' && uuid.test(id) && params.getAll('id').length === 1 &&
      !['draft', 'contact', 'preview'].some(key => params.has(key));
    history.replaceState(null, '', location.pathname + (valid ? '?id=' + id : ''));
    if (!valid) return '';
    return loggedIn ? 'choose' : 'retry';
  }

  // 送出：data 是開面板時固定的那份公開資料；valid() 每一步都核對仍是同一張公開名片、面板仍開著。
  // beforeLeave() 在需要離開本頁去登入前詢問（例如「留下資料」還有沒送出的內容），回傳 false 就不離開。
  // 回傳狀態碼：sent／cancelled／login_redirect／login_cancelled／login_required／unsupported／
  //            load_failed／failed／stale／disabled
  async function send(data, valid, beforeLeave) {
    if (!enabled) return 'disabled';
    if (!data || !valid()) return 'stale';
    try {
      const sdk = await initialize();
      if (!valid()) return 'stale';
      if (!sdk.isLoggedIn()) {
        if (sdk.isInClient()) return 'login_required';
        if (typeof beforeLeave === 'function' && !beforeLeave()) return 'login_cancelled';
        if (!valid()) return 'stale';
        await sdk.login({ redirectUri: data.url + '&shareLine=1' });
        return 'login_redirect';
      }
      if (!sdk.isApiAvailable('shareTargetPicker')) return 'unsupported';
      // 打開選人畫面前最後再核對一次，避免換卡或關閉面板後誤發。
      if (!valid()) return 'stale';
      const result = await sdk.shareTargetPicker([message(data)]);
      return result?.status === 'success' ? 'sent' : 'cancelled';
    } catch (error) {
      return error?.message === 'LIFF_LOAD' ? 'load_failed' : 'failed';
    }
  }

  return { enabled, message, resume, isReturn, send };
})();
