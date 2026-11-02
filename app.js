/* 政大圖書館生成式AI使用指引｜檢索式問答
 * 在瀏覽器內以 BM25（中文字雙字詞＋英文單字）搜尋知識庫，回覆最相關的原文段落。
 * 不呼叫任何外部服務。
 */
(function () {
  "use strict";
  const KB = window.KB;
  const CHUNKS = KB.chunks;

  // ---------- 文字處理 ----------
  const toHalf = (s) =>
    s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, " ");
  const norm = (s) => toHalf(s).toLowerCase().replace(/台/g, "臺");

  // 問句常見字詞，不作為檢索依據
  const STOP_BI = new Set(("什麼 如何 怎麼 可以 請問 是否 哪些 為什 麼要 應該 需要 有沒 沒有 能不 不能 一下 這個 那個 我們 你們 " +
    "使用 用來 一個 有哪 哪裡 甚麼 是不 不是 的話 怎樣 多少 會不 還是 要怎").split(" "));
  const STOP_UNI = new Set("的了是在和與及或我你他她它嗎呢吧啊有要會能把被對就也都很再又而且之以為從到這那個些什麼怎如何請問可".split(""));
  const STOP_EN = new Set(["the", "a", "an", "of", "to", "in", "and", "or", "is", "for", "on", "how", "what", "ai"]);
  const URL_PARTS = new Set(["org", "com", "www", "https", "http", "net", "edu", "tw"]);

  function tokens(text) {
    const t = norm(text);
    const out = [];
    const re = /[㐀-鿿]+|[a-z0-9][a-z0-9.+\-]*[a-z0-9+]|[a-z0-9]/g;
    let m;
    while ((m = re.exec(t))) {
      const w = m[0];
      if (/^[㐀-鿿]/.test(w)) {
        for (let i = 0; i < w.length; i++) {
          if (!STOP_UNI.has(w[i])) out.push("u:" + w[i]);
          if (i + 1 < w.length) {
            const bi = w.substr(i, 2);
            if (!STOP_BI.has(bi)) out.push("b:" + bi);
          }
        }
      } else if (!STOP_EN.has(w)) {
        out.push("e:" + w);
        // ref-check.org → ref、check、org 也能比對
        const parts = w.split(/[.\-+]/).filter((x) => x.length > 1 && !STOP_EN.has(x) && !URL_PARTS.has(x));
        if (parts.length > 1) parts.forEach((x) => out.push("e:" + x));
        // ref-check.org 也能用 ref-check 找到
        const base = w.replace(/\.(org|com|net|edu|tw|ai|io)(\.[a-z]{2})?$/, "");
        if (base !== w && base.length > 2) out.push("e:" + base);
      }
    }
    return out;
  }

  // 同義詞與常見別名：查詢時一併搜尋
  const SYN = [
    ["notebooklm", "gemini notebook", "筆記本"],
    ["幻覺", "虛假", "虛構", "捏造", "hallucination"],
    ["引用", "引文", "書目", "參考文獻", "citation", "引用格式"],
    ["提示詞", "指令", "prompt"],
    ["優惠", "免費", "學生方案", "折扣", "價格", "訂閱"],
    ["偵測", "檢測", "turnitin", "ai偵測器"],
    ["primo", "學術資源探索系統", "研究助理"],
    ["深度研究", "deep research"],
    ["資安", "隱私", "個資"],
    ["抄襲", "剽竊", "代寫"],
    ["撤稿", "retraction"],
    ["揭露", "聲明", "披露", "disclosure"],
    ["審稿", "審查人", "審稿人", "reviewer"],
    ["著作權", "版權", "智慧財產權", "訴訟"],
    ["chatgpt", "openai", "gpt"],
    ["gemini", "google"],
    ["claude", "anthropic"],
    ["mcp", "connector", "連接器"],
    ["文獻回顧", "文獻探討", "literature review"],
    ["芝加哥", "chicago"],
    ["查證", "查核", "驗證", "核對"],
    ["真假", "虛假", "不存在"],
    ["多少錢", "價格", "費用", "月費", "新台幣", "美金"],
    ["開發", "團隊"],
    ["單元", "區塊", "章節", "分頁"],
    ["政大", "政治大學"],
    ["質性", "質化", "qualitative"],
    ["提示詞注入", "prompt injection", "越獄", "jailbreak"],
    ["假的", "虛假", "偽造", "捏造"],
    ["不應該先問", "先別急著問"],
    ["寫報告", "撰寫", "寫作", "報告"],
    ["挑選", "選擇", "排行榜"],
    ["題目", "主題", "發想"],
  ];
  function expand(q) {
    const nq = norm(q);
    const extra = [];
    for (const group of SYN) {
      if (group.some((w) => nq.includes(norm(w)))) extra.push(...group);
    }
    return extra;
  }

  // ---------- 建立 BM25 索引 ----------
  const docs = CHUNKS.map((c) => {
    const tf = new Map();
    const add = (tok, w) => tf.set(tok, (tf.get(tok) || 0) + w);
    // 網址不列入索引（避免 apastyle.apa.org 這類連結搶走排序）
    tokens(c.text.replace(/https?:\/\/\S+/g, " ").replace(/AP A/g, "APA")).forEach((t) => add(t, 1));
    tokens(c.section + " " + c.page).forEach((t) => add(t, 2.5)); // 標題加權
    let len = 0;
    tf.forEach((v) => (len += v));
    // 供「整句片語」比對用的正規化全文
    return { tf, len, flat: norm(c.section + " " + c.text).replace(/\s+/g, " ") };
  });
  const N = docs.length;
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / N;
  const df = new Map();
  docs.forEach((d) => d.tf.forEach((_, t) => df.set(t, (df.get(t) || 0) + 1)));
  const idf = (t) => {
    const n = df.get(t) || 0;
    return Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };
  const TYPE_W = { "b:": 1.0, "e:": 1.3, "u:": 0.25 };

  // 去掉問句用語，避免「會有」「些偏」這類跨詞雙字干擾
  const Q_FILLER = /什麼是|是什麼|有哪些|有什麼|是哪些|哪些|什麼|甚麼|怎麼樣|怎麼|如何|可以|能不能|能否|是否|有沒有|請問|應該|需要|哪裡|嗎|呢|吧|？|\?/g;
  const qclean = (q) => q.replace(Q_FILLER, " ");

  // 問句裡跨詞的雙字（如「的資」「對學」）不當作重點詞
  const GLUE = /[的了對個嗎呢吧啊把被和與及或很再又這那些是哪]/;
  // 排序參數（測試用：可由 window.QA_PARAMS 覆寫）
  const RK = Object.assign({ sec: 1.5, def: 1.8, ph: 0.2, cov: 0.7 }, window.QA_PARAMS || {});
  function search(q) {
    const main = tokens(qclean(q)).filter((t) => !(t[0] === "b" && GLUE.test(t.slice(2))));
    const syn = tokens(expand(q).join(" "));
    const qmap = new Map();
    main.forEach((t) => qmap.set(t, (qmap.get(t) || 0) + 1));
    syn.forEach((t) => { if (!qmap.has(t)) qmap.set(t, 0.5); });
    // 複合詞（如 ref-check.org）拆出的部分字詞降低權重
    norm(q).match(/[a-z0-9]+(?:[.\-+][a-z0-9]+)+/g)?.forEach((w) =>
      w.split(/[.\-+]/).forEach((x) => { const t = "e:" + x; if (qmap.has(t)) qmap.set(t, 0.4); }));
    const k1 = 1.2, b = 0.75;
    // 問「什麼是…」時，小標就是該詞的段落（例如名詞解釋）優先
    // 只輸入一個名詞（如「幻覺」「RAG」）也視為想看名詞解釋
    const isDef = /什麼是|是什麼|定義|意思|指的是/.test(q) || /^\s*([㐀-鿿]{2,4}|[A-Za-z][A-Za-z ]{1,20})\s*$/.test(qclean(q));
    const strongQ = main.filter((t) => t[0] !== "u");
    // 片語：連續 3 字以上的中文、或相鄰的兩個英文字（如 scopus ai），整段出現在段落中就加分
    const nq = norm(qclean(q));
    const phrases = (nq.match(/[㐀-鿿]{3,}/g) || []).concat(
      (nq.match(/[a-z0-9][a-z0-9.\-]*(?:\s+[a-z0-9][a-z0-9.\-]*)+/g) || []).flatMap((w) => {
        const ws = w.split(/\s+/).filter((x) => !STOP_EN.has(x));
        return ws.slice(1).map((x, k) => ws[k] + " " + x);
      }));
    const strongMain = [...new Set(strongQ)];
    const scored = docs.map((d, i) => {
      let s = 0;
      const hits = new Set();
      qmap.forEach((qw, t) => {
        const f = d.tf.get(t);
        if (!f) return;
        const w = TYPE_W[t.slice(0, 2)] * qw;
        s += w * idf(t) * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / avgLen));
        if (t[0] !== "u") hits.add(t);
      });
      const secToks = new Set(tokens(CHUNKS[i].section));
      const secHit = strongQ.filter((t) => secToks.has(t)).length;
      let boost = secHit ? (isDef ? RK.def : RK.sec) : 1;
      if (isDef && secHit && CHUNKS[i].glossary) boost = 3.5;
      // 片語命中加分
      const ph = phrases.filter((x) => d.flat.includes(x)).length;
      if (ph) boost *= 1 + RK.ph * Math.min(ph, 3);
      // 問句中的重要字詞涵蓋越多，分數越高（避免只命中一個詞的段落排太前面）
      if (strongMain.length >= 2) {
        const cov = strongMain.filter((t) => hits.has(t)).length / strongMain.length;
        boost *= RK.cov + (1 - RK.cov) * cov;
      }
      return { i, s: s * (CHUNKS[i].weight || 1) * boost, hits };
    });
    scored.sort((a, b) => b.s - a.s);
    const strongTerms = [...qmap.keys()].filter((t) => t[0] !== "u" && qmap.get(t) >= 1);
    return { results: scored.slice(0, 12).filter((r) => r.s > 0), strongTerms };
  }


  // ---------- 圖示（內嵌 SVG） ----------
  const P = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    shield: '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/><path d="m9 12 2 2 4-4"/>',
    verify: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11l2 2 4-4"/>',
    tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.5"/>',
    home: '<path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7"/>',
    library: '<path d="M4 20V4M8 20V4M12 20 15.5 4.5M17 20l3-14"/><path d="M3 20h18"/>',
    scholar: '<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c0 1.5 3 3 6 3s6-1.5 6-3v-5"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  };
  const icon = (n, cls) => '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" aria-hidden="true">' + P[n] + "</svg>";

  // 各頁的圖示與一句話說明（頁名需與 kb.json 相同）
  const PAGES = [
    { page: "首頁", ic: "home", desc: "網站導覽、面對AI的態度、師生AI素養問卷結果" },
    { page: "生成式AI基本入門", ic: "bulb", desc: "名詞解釋、AI趨勢、偏見、著作權與資安" },
    { page: "搜尋管道與指令技巧", ic: "terminal", desc: "AI搜尋的限制、快速查證、提示詞怎麼寫" },
    { page: "通用AI的挑選與使用", ic: "cpu", desc: "學生優惠方案、模型排行榜、可直接套用的研究指令" },
    { page: "研究/報告流程的應用", ic: "route", desc: "從發想題目、找資料、閱讀到寫作，每一步怎麼用AI" },
    { page: "圖書館資源的AI功能", ic: "library", desc: "Primo研究助理、Scopus AI、各資料庫內建的AI" },
    { page: "學術搜尋AI工具", ic: "scholar", desc: "探索題目與找文獻的學術AI工具與評比方式" },
    { page: "AI輔助閱讀", ic: "book", desc: "用AI讀懂學術文獻，以及休閒閱讀與創作" },
    { page: "AI學術倫理", ic: "shield", desc: "學校與期刊規定、揭露方式、APA/MLA/Chicago引用" },
    { page: "AI生成內容查核", ic: "verify", desc: "虛假文獻查證實例、幻覺事件、查核方法" },
    { page: "常見問答", ic: "help", desc: "Turnitin AI偵測等大家最常問的問題" },
  ];
  // 各頁的重點主題：[按鈕文字, 該主題在頁面中的起始文字]（"" 表示從頁面開頭算起）。
  // 每個主題涵蓋到下一個主題起點之前的所有段落。網站改版時只要調整這裡。
  const TOPICS = {
    "首頁": [["網站導覽與使用提醒", ""], ["面對AI的基本態度", "【面對AI的基本態度】"], ["叮咚！資料庫小遊戲", "叮咚"], ["政大師生AI素養問卷", "AI素養輪廓】"]],
    "生成式AI基本入門": [["AI名詞一次看懂", ""], ["追蹤AI發展趨勢", "追蹤 AI 發展趨勢"], ["AI的偏見", "【偏見】"], ["著作權爭議", "【著作權】"], ["資安與提示詞注入", "【資安】"]],
    "搜尋管道與指令技巧": [["AI搜尋的結果可信嗎", ""], ["快速查證AI答案", "AI 答案快速查證測試"], ["資料查詢管道比較", "【資料查詢管道比較】"], ["提示詞基本原則", "【指令/提示詞 Prompt】"], ["從Prompt到Agent", "從Prompt到Context到Agent"]],
    "通用AI的挑選與使用": [["學生優惠方案", ""], ["各國大學的AI資源", "中美高等教育環境AI資源概覽"], ["怎麼挑選AI模型", "AI模型的挑選與排行榜"], ["Deep Research等學術用法", "【通用型 AI的學術用法】"], ["Perplexity學術搜尋", "Perplexity的學術搜尋範圍"], ["用MCP連接學術資料", "Claude與GPT的學術MCP"], ["大學生／研究者搜尋指令", "【大學生版"], ["Gemini Notebook", "Gemini Notebook可以處理"], ["讀文獻的AI指令", "【學生版指令參考"]],
    "研究/報告流程的應用": [["學習規劃與發想題目", ""], ["找資料與讀文獻", "【資料查詢】"], ["研究方法與資料分析", "【研究方法引導"], ["寫作、翻譯與審查", "【撰寫、翻譯、編修、審查】"], ["AI能全自動做研究嗎", "【全自動讓AI完成研究？】"]],
    "圖書館資源的AI功能": [["學術AI的特色", ""], ["圖書館AI小幫手", "【圖書館AI小幫手】"], ["Primo研究助理", "PRIMO AI研究助理"], ["期刊資料庫的AI", "【華藝線上圖書館"], ["Scopus AI等引文資料庫", "【引文資料庫】"], ["商學、法律、新聞資料庫", "【其他資料庫】"], ["電子書與寫作工具", "ProQuest Ebook Central"], ["未訂購但可試用", "Leapspace"]],
    "學術搜尋AI工具": [["學術AI的特色與限制", ""], ["找題目與文獻回顧", "探索題目與初步發想"], ["學術功能整合平台", "學術功能綜整平台"], ["怎麼評比學術AI", "AI學術搜尋工具的評比方式"]],
    "AI輔助閱讀": [["學術閱讀", ""], ["休閒閱讀與創作", "【休閒閱讀與文學創作】"], ["作家談與AI共同創作", "林新惠"]],
    "AI學術倫理": [["學校與老師的規定", ""], ["學會與出版社的規定", "【學術社群的規定】"], ["質性研究的AI揭露", "您如果是研究方法環節有用到AI"], ["各領域期刊投稿規定", "列舉幾個領域的學會"], ["揭露原則與準備", "【揭露原則】"], ["APA／MLA／Chicago引用", "【AI生成內容的引用方式】"]],
    "AI生成內容查核": [["AI幻覺事件追蹤網站", ""], ["虛假文獻查證實例", "【AI虛假文獻查證實例】"], ["AI偵測與寫作痕跡", "AI的其他檢驗方式"], ["CRAAP、SIFT、VALID-AI", "CRAAP評估測試"]],
    "常見問答": [["Primo和Scopus AI差在哪", ""], ["什麼時候適合用AI做研究", "什麼情況下才比較有機會"], ["Turnitin AI偵測", "僅供教師帳號"]],
  };
  // 把每個主題對應到段落範圍
  const TOPIC_RANGES = {};
  PAGES.forEach((p) => {
    const chunks = CHUNKS.filter((c) => c.page === p.page);
    const defs = TOPICS[p.page] || [["全部內容", ""]];
    let from = 0;
    const starts = defs.map(([, anchor]) => {
      if (!anchor) return from;
      const i = chunks.findIndex((c, k) => k >= from && c.text.includes(anchor));
      if (i < 0) { console.warn("找不到主題起點：", p.page, anchor); return -1; }
      from = i;
      return i;
    });
    TOPIC_RANGES[p.page] = defs.map(([label], k) => {
      if (starts[k] < 0) return null;
      const next = starts.slice(k + 1).find((x) => x >= 0);
      return { label, chunks: chunks.slice(starts[k], next === undefined ? chunks.length : next) };
    }).filter(Boolean);
  });
  const topicOf = (c) => (TOPIC_RANGES[c.page] || []).findIndex((t) => t.chunks.includes(c));
  const PAGE_IC = Object.fromEntries(PAGES.map((p) => [p.page, p.ic]));

  // 情境分類與常見問題
  const SCENES = [
    { id: "basic", name: "AI 入門", ic: "spark", qs: ["什麼是 AI 幻覺？", "什麼是 Deep Research？", "使用 AI 有哪些資安風險？", "AI 會有哪些偏見？", "AI 和著作權有什麼爭議？", "什麼是 RAG？"] },
    { id: "find", name: "找資料", ic: "compass", qs: ["AI 搜尋和 Google 搜尋有什麼不同？", "Primo 研究助理可以做什麼？", "Scopus AI 怎麼用？", "有哪些學術搜尋 AI 工具？", "怎麼寫提示詞比較好？"] },
    { id: "write", name: "寫報告", ic: "pen", qs: ["AI 可以幫忙翻譯和編修嗎？", "怎麼用 AI 發想論文題目？", "用 AI 閱讀文獻要注意什麼？", "可以讓 AI 全自動完成研究嗎？", "有給大學生用的資料探索指令嗎？"] },
    { id: "cite", name: "引用與倫理", ic: "shield", qs: ["APA 怎麼引用 ChatGPT？", "Chicago 格式怎麼引用 AI？", "投稿論文要怎麼揭露使用 AI？", "學校和老師對 AI 有什麼規定？", "期刊審稿人可以用 AI 嗎？"] },
    { id: "check", name: "查證 AI", ic: "verify", qs: ["AI 給的參考文獻怎麼查證真假？", "Turnitin 能偵測 AI 寫作嗎？", "ref-check 是什麼？", "怎麼快速查證 AI 的答案？", "有哪些 AI 幻覺事件追蹤網站？"] },
    { id: "tools", name: "工具與優惠", ic: "tag", qs: ["學生有哪些 AI 優惠方案？", "Perplexity 學生方案多少錢？", "怎麼挑選適合的 AI 模型？", "Microsoft 365 有學生優惠嗎？", "圖書館有哪些 AI 小幫手？"] },
  ];

  // ---------- 呈現 ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function termsForHighlight(q) {
    const words = new Set();
    const nq = toHalf(qclean(q));
    (nq.match(/[㐀-鿿]+/g) || []).forEach((w) => {
      for (let i = 0; i + 1 < w.length; i++) {
        const bi = w.substr(i, 2);
        if (!STOP_BI.has(norm(bi))) words.add(bi);
      }
    });
    (nq.match(/[A-Za-z][A-Za-z0-9.+\-]{1,}/g) || []).forEach((w) => { if (!STOP_EN.has(w.toLowerCase())) words.add(w); });
    expand(q).forEach((w) => words.add(w));
    return [...words].sort((a, b) => b.length - a.length);
  }
  function highlight(text, terms) {
    const html = esc(text);
    if (!terms || !terms.length) return html;
    const pat = terms.map((t) => esc(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const re = new RegExp("(" + pat.replace(/臺|台/g, "[臺台]") + ")", "gi");
    return html.replace(re, "<mark>$1</mark>");
  }

  const stripHeads = (t) => t.replace(/【[^】]*】\n?/g, "");
  function sentences(text) {
    return stripHeads(text).split(/(?<=[。！？!?])|\n/).map((s) => s.trim().replace(/^・\s*/, "")).filter((s) => s.length >= 12);
  }
  function keySentences(text, q, n) {
    const qt = new Map();
    tokens(expand(q).join(" ")).forEach((t) => { if (t[0] !== "u") qt.set(t, 0.5); });
    tokens(qclean(q)).forEach((t) => { if (t[0] !== "u") qt.set(t, 1); });
    const scored = sentences(text).map((s, idx) => {
      const st = new Set(tokens(s.replace(/https?:\/\/\S+/g, " ").replace(/AP A/g, "APA")));
      let sc = 0;
      qt.forEach((w, t) => { if (st.has(t)) sc += w * idf(t); });
      return { s, sc, idx };
    }).filter((x) => x.sc > 0);
    scored.sort((a, b) => b.sc - a.sc);
    return scored.slice(0, n).sort((a, b) => a.idx - b.idx).map((x) => x.s);
  }

  function linkFor(c) {
    // 文字片段連結：Chrome、Edge、Safari 會自動捲到並標示該段落
    // anchor 由 build_kb.py 預先挑選，確認是網頁上真的有的文字
    return c.anchor ? c.url + "#:~:text=" + encodeURIComponent(c.anchor) : c.url;
  }
  const crumb = (c) => c.page + (c.section && c.section !== c.page ? " › " + c.section : "");

  function card(c, opts) {
    const { q, terms, best, open } = opts;
    const keys = q ? keySentences(c.text, q, best ? 3 : 2) : sentences(c.text).slice(0, 2);
    const title = c.section && c.section !== c.page ? c.section : c.page;
    let h = '<article class="card' + (best ? " best" : "") + '" data-id="' + c.id + '">';
    h += '<div class="meta">' + (best ? '<span class="flag">最相關</span>' : "") +
      '<button type="button" class="pill" data-page="' + esc(c.page) + '">' + icon(PAGE_IC[c.page] || "book") + esc(c.page) + "</button></div>";
    h += "<h3>" + esc(title) + "</h3>";
    if (keys.length) h += '<ul class="keys">' + keys.map((s) => "<li>" + highlight(s, terms) + "</li>").join("") + "</ul>";
    h += '<div class="passage"' + (open || !keys.length ? "" : " hidden") + ">" +
      stripHeads(c.text).split("\n").filter(Boolean).map((l) => "<p>" + highlight(l, terms) + "</p>").join("") + "</div>";
    h += '<div class="acts">' +
      '<button type="button" class="btn ghost toggle" aria-expanded="' + (open || !keys.length ? "true" : "false") + '">' + icon("down") + '<span>' + (open || !keys.length ? "收合段落" : "看完整段落") + "</span></button>" +
      '<a class="btn primary" href="' + esc(linkFor(c)) + '" target="_blank" rel="noopener">' + icon("ext") + "到網站看原文</a>" +
      '<button type="button" class="btn ghost copy">' + icon("copy") + "<span>複製出處</span></button></div>";
    return h + "</article>";
  }

  function noResult(q) {
    return '<div class="empty"><h3>指引中找不到和「' + esc(q) + '」直接相關的內容</h3>' +
      "<p>可以試試：</p><ul><li>換成網站常用的詞，例如「幻覺」「引用格式」「學術倫理」「提示詞」</li>" +
      "<li>加上工具或資料庫名稱，例如「Scopus AI」「Primo」「NotebookLM」</li>" +
      "<li>從「依主題瀏覽」目錄找找看，或直接逛<a href=\"" + esc(KB.source) + '" target="_blank" rel="noopener">指引網站</a></li></ul></div>';
  }

  // ---------- 狀態與互動 ----------
  const $ = (id) => document.getElementById(id);
  const form = $("ask"), input = $("q"), clearBtn = $("clear");
  const resultsEl = $("results"), statusEl = $("status"), filtersEl = $("filters"), listEl = $("list");
  let state = { q: "", hits: [], filter: "" };

  function getHits(q) {
    const { results, strongTerms } = search(q);
    const top = results[0];
    // 命中同義詞也算涵蓋（例如問「單元」、網站寫「區塊」）
    const covered = top ? Math.min(strongTerms.length, top.hits.size) : 0;
    const weak = !top || top.s < 3.5 || (strongTerms.length >= 2 && covered < 2 && (top.s < 8 || strongTerms.length >= 4));
    if (weak) return [];
    return results.filter((r) => r.s >= top.s * 0.3).slice(0, 8).map((r) => CHUNKS[r.i]);
  }

  function render() {
    const { q, hits, filter } = state;
    resultsEl.hidden = false;
    if (!hits.length) {
      markTopics({}, "");
      statusEl.innerHTML = "";
      filtersEl.innerHTML = "";
      listEl.innerHTML = noResult(q);
      return;
    }
    const counts = {};
    hits.forEach((c) => (counts[c.page] = (counts[c.page] || 0) + 1));
    const pages = Object.keys(counts);
    filtersEl.innerHTML = pages.length > 1
      ? '<button type="button" class="fchip" data-f="" aria-pressed="' + !filter + '">全部 ' + hits.length + "</button>" +
        pages.map((p) => '<button type="button" class="fchip" data-f="' + esc(p) + '" aria-pressed="' + (filter === p) + '">' + esc(p) + " " + counts[p] + "</button>").join("")
      : "";
    const shown = filter ? hits.filter((c) => c.page === filter) : hits;
    statusEl.innerHTML = "在 <strong>" + pages.length + "</strong> 個頁面中找到 <strong>" + hits.length + "</strong> 個相關段落";
    const terms = termsForHighlight(q);
    let h = card(shown[0], { q, terms, best: true });
    if (shown.length > 1) {
      h += '<h4 class="sub">其他相關段落</h4>';
      shown.slice(1).forEach((c) => (h += card(c, { q, terms })));
    }
    listEl.innerHTML = h;
    markTopics(counts, shown[0].page, topicOf(shown[0]));
  }

  function run(q, opts) {
    q = (q || "").trim();
    state = { q, hits: q.length >= 2 ? getHits(q) : [], filter: "" };
    clearBtn.hidden = !q;
    if (!q) { resultsEl.hidden = true; setURL(""); markTopics({}, ""); return; }
    if (q.length < 2) return;
    render();
    setURL(q);
    if (opts && opts.scroll) resultsEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function setURL(q) {
    try {
      const u = new URL(location.href);
      if (q) u.searchParams.set("q", q); else u.searchParams.delete("q");
      history.replaceState(null, "", u);
    } catch (e) { /* file:// 等環境可能不允許 */ }
  }

  // 直接顯示某頁的某個重點主題（主題瀏覽）；t 省略時顯示整頁
  function showTopic(page, t) {
    const ts = TOPIC_RANGES[page] || [];
    const topic = ts[t];
    const list = topic ? topic.chunks : CHUNKS.filter((c) => c.page === page);
    state = { q: "", hits: [], filter: "" };
    resultsEl.hidden = false;
    filtersEl.innerHTML = "";
    statusEl.innerHTML = "瀏覽：<strong>" + esc(page) + "</strong>" + (topic ? " › " + esc(topic.label) : "") + "（" + list.length + " 段）";
    listEl.innerHTML = list.map((c) => card(c, { open: true, best: false })).join("");
    markTopics({}, page, topic ? t : -1);
    closeDrawer();
    resultsEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    clearBtn.hidden = !input.value;
    timer = setTimeout(() => run(input.value), 280);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(timer);
    run(input.value, { scroll: true });
    input.blur();
  });
  clearBtn.addEventListener("click", () => { input.value = ""; run(""); input.focus(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== input && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
      e.preventDefault(); input.focus(); input.select();
    } else if (e.key === "Escape" && document.activeElement === input) {
      input.value = ""; run("");
    }
  });

  function ask(q) {
    input.value = q;
    run(q, { scroll: true });
  }

  // 結果區的按鈕
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = t; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (e2) { ok = false; }
      ta.remove();
      return ok;
    }
  }
  resultsEl.addEventListener("click", async (e) => {
    const f = e.target.closest(".fchip");
    if (f) { state.filter = f.dataset.f; render(); return; }
    const art = e.target.closest(".card");
    if (!art) return;
    const c = CHUNKS[+art.dataset.id];
    if (e.target.closest(".toggle")) {
      const b = e.target.closest(".toggle");
      const pas = art.querySelector(".passage");
      pas.hidden = !pas.hidden;
      b.setAttribute("aria-expanded", String(!pas.hidden));
      b.querySelector("span").textContent = pas.hidden ? "看完整段落" : "收合段落";
    } else if (e.target.closest(".copy")) {
      const b = e.target.closest(".copy");
      const ok = await copyText("政大圖書館生成式AI使用指引｜" + crumb(c) + "\n" + c.url);
      b.querySelector("span").textContent = ok ? "已複製" : "無法複製";
      b.classList.toggle("done", ok);
      setTimeout(() => { b.querySelector("span").textContent = "複製出處"; b.classList.remove("done"); }, 1600);
    } else if (e.target.closest(".pill")) {
      showTopic(c.page, topicOf(c));
    }
  });

  // 情境分頁
  const tabsEl = $("tabs"), qlist = $("qlist");
  tabsEl.innerHTML = SCENES.map((s, i) =>
    '<button type="button" role="tab" id="tab-' + s.id + '" aria-controls="qlist" aria-selected="' + (i === 0) + '" data-s="' + s.id + '">' + icon(s.ic) + "<span>" + esc(s.name) + "</span></button>").join("");
  function showScene(id) {
    const s = SCENES.find((x) => x.id === id);
    tabsEl.querySelectorAll("[role=tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.s === id)));
    qlist.setAttribute("aria-labelledby", "tab-" + id);
    qlist.innerHTML = s.qs.map((q) => '<li><button type="button" class="qbtn">' + esc(q) + icon("arrow") + "</button></li>").join("");
  }
  tabsEl.addEventListener("click", (e) => { const b = e.target.closest("[role=tab]"); if (b) showScene(b.dataset.s); });
  tabsEl.addEventListener("keydown", (e) => {
    if (!/ArrowRight|ArrowLeft/.test(e.key)) return;
    const tabs = [...tabsEl.querySelectorAll("[role=tab]")];
    const i = tabs.findIndex((b) => b.getAttribute("aria-selected") === "true");
    const n = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    n.focus(); showScene(n.dataset.s);
  });
  qlist.addEventListener("click", (e) => { const b = e.target.closest(".qbtn"); if (b) ask(b.textContent); });
  showScene(SCENES[0].id);

  // 熱門關鍵字
  const HOT = ["幻覺", "APA", "Primo", "學生優惠", "Turnitin", "提示詞", "揭露", "資安"];
  $("hot").innerHTML = HOT.map((t) => '<button type="button" class="hchip">' + esc(t) + "</button>").join("");
  $("hot").addEventListener("click", (e) => { const b = e.target.closest(".hchip"); if (b) ask(b.textContent); });

  // 主題瀏覽（電腦版：左側固定目錄；手機版：從下方滑出的目錄）
  const topicsEl = $("topics");
  topicsEl.innerHTML = PAGES.map((p, i) => {
    const ts = TOPIC_RANGES[p.page] || [];
    const url = ts[0] ? ts[0].chunks[0].url : KB.source;
    return '<div class="topic" data-page="' + esc(p.page) + '"><button type="button" class="thead" aria-expanded="false" aria-controls="tp' + i + '" title="' + esc(p.desc) + '">' +
      '<span class="tic">' + icon(p.ic) + '</span><span class="tt">' + esc(p.page) + '<small>' + esc(p.desc) + '</small></span><span class="hit" hidden></span>' + icon("down", "chev") + "</button>" +
      '<div class="tbody" id="tp' + i + '" hidden><ul class="kt">' +
      ts.map((t, k) => '<li><button type="button" class="kbtn" data-p="' + esc(p.page) + '" data-t="' + k + '">' + esc(t.label) + "</button></li>").join("") +
      '</ul><a class="tlink" href="' + esc(url) + '" target="_blank" rel="noopener">' + icon("ext") + "到網站開啟這一頁</a></div></div>";
  }).join("");
  function toggleTopic(el, open) {
    const h = el.querySelector(".thead");
    const body = $(h.getAttribute("aria-controls"));
    body.hidden = !open;
    h.setAttribute("aria-expanded", String(open));
  }
  topicsEl.addEventListener("click", (e) => {
    const h = e.target.closest(".thead");
    if (h) { toggleTopic(h.parentElement, h.getAttribute("aria-expanded") !== "true"); return; }
    const k = e.target.closest(".kbtn");
    if (k) showTopic(k.dataset.p, +k.dataset.t);
  });
  // 搜尋結果出現時，在目錄上標示「哪些頁面有相關段落」，並展開最相關的那一頁
  function markTopics(counts, activePage, activeTopic) {
    topicsEl.querySelectorAll(".kbtn").forEach((b) => b.classList.toggle("on", b.dataset.p === activePage && +b.dataset.t === activeTopic));
    topicsEl.querySelectorAll(".topic").forEach((el) => {
      const n = counts[el.dataset.page] || 0;
      const badge = el.querySelector(".hit");
      badge.hidden = !n;
      badge.textContent = n ? n : "";
      badge.title = n ? "有 " + n + " 個相關段落" : "";
      const active = el.dataset.page === activePage;
      el.classList.toggle("active", active);
      if (active) toggleTopic(el, true);
    });
  }

  // 手機版目錄開關
  const side = $("side"), backdrop = $("backdrop");
  const openers = document.querySelectorAll("[data-open-topics]");
  function openDrawer() {
    side.classList.add("open"); backdrop.hidden = false; document.body.classList.add("lock");
    openers.forEach((b) => b.setAttribute("aria-expanded", "true"));
    $("closeTopics").focus();
    const act = topicsEl.querySelector(".topic.active");
    if (act) act.scrollIntoView({ block: "nearest" });
  }
  function closeDrawer() {
    if (!side.classList.contains("open")) return;
    side.classList.remove("open"); backdrop.hidden = true; document.body.classList.remove("lock");
    openers.forEach((b) => b.setAttribute("aria-expanded", "false"));
  }
  openers.forEach((b) => b.addEventListener("click", openDrawer));
  $("closeTopics").addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

  $("checkDate").textContent = KB.checkDate;
  $("count").textContent = CHUNKS.length;

  // 網址帶 ?q= 時直接回答，方便分享特定問題
  const preset = new URLSearchParams(location.search).get("q");
  if (preset) { input.value = preset; run(preset); }

  // 供測試使用
  window.__qa = { search, getHits, tokens, markTopics, TOPIC_RANGES };
})();
