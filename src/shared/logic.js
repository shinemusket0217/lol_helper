// Pure logic shared by the main process, the renderer and the tests.
// Loaded with require() in Node and as a plain <script> in the renderer (window.Logic).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Logic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LEVELS = {
    never: { label: '절대 금지', rank: 2 },
    bad: { label: '비추천', rank: 1 },
  };

  // ---------- search ----------

  const CHOSUNG = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

  function normalize(s) {
    return String(s || '').toLowerCase().replace(/[\s'.&_-]/g, '');
  }

  // "야스오" -> "ㅇㅅㅇ"; non-syllable characters are kept as they are.
  function toChosung(s) {
    let out = '';
    for (const ch of String(s || '')) {
      const code = ch.charCodeAt(0) - 0xac00;
      out += code >= 0 && code < 11172 ? CHOSUNG[Math.floor(code / 588)] : ch;
    }
    return out;
  }

  function isAllChosung(s) {
    return s.length > 0 && [...s].every((c) => CHOSUNG.includes(c));
  }

  // Returns champions matching the query, best matches first.
  function searchChampions(champions, query, limit = 8) {
    const q = normalize(query);
    if (!q) return [];
    const chosungQuery = isAllChosung(q);
    const scored = [];
    for (const c of champions) {
      const name = normalize(c.name);
      const key = normalize(c.key);
      let score = -1;
      if (name === q || key === q) score = 100;
      else if (name.startsWith(q)) score = 80;
      else if (key.startsWith(q)) score = 70;
      else if (chosungQuery && toChosung(name).startsWith(q)) score = 60;
      else if (name.includes(q)) score = 40;
      else if (key.includes(q)) score = 30;
      else if (chosungQuery && toChosung(name).includes(q)) score = 20;
      if (score >= 0) scored.push({ c, score });
    }
    scored.sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name, 'ko'));
    return scored.slice(0, limit).map((s) => s.c);
  }

  // ---------- rules ----------

  function validateRule(rule, championKeys) {
    if (!rule || typeof rule !== 'object') return '잘못된 항목입니다.';
    if (!rule.enemy) return '상대 챔피언을 골라 주세요.';
    if (!rule.avoid) return '픽 금지 챔피언을 골라 주세요.';
    if (rule.enemy === rule.avoid) return '같은 챔피언끼리는 지정할 수 없습니다.';
    if (championKeys && (!championKeys.has(rule.enemy) || !championKeys.has(rule.avoid))) {
      return '목록에 없는 챔피언입니다.';
    }
    if (!LEVELS[rule.level]) return '등급이 올바르지 않습니다.';
    return null;
  }

  function cleanRule(rule) {
    return {
      enemy: rule.enemy,
      avoid: rule.avoid,
      level: rule.level,
      reason: String(rule.reason || '').trim(),
    };
  }

  // Adds a rule, replacing an existing one for the same enemy/avoid pair.
  function upsertRule(rules, rule) {
    const clean = cleanRule(rule);
    const rest = rules.filter((r) => !(r.enemy === clean.enemy && r.avoid === clean.avoid));
    return [...rest, clean];
  }

  function removeRule(rules, enemy, avoid) {
    return rules.filter((r) => !(r.enemy === enemy && r.avoid === avoid));
  }

  // Accepts a parsed counters file and returns its valid rules plus how many were skipped.
  function parseRulesFile(data, championKeys) {
    const list = Array.isArray(data) ? data : data && Array.isArray(data.rules) ? data.rules : null;
    if (!list) throw new Error('카운터 파일 형식이 아닙니다.');
    let rules = [];
    let skipped = 0;
    for (const r of list) {
      if (validateRule(r, championKeys)) skipped++;
      else rules = upsertRule(rules, r);
    }
    return { rules, skipped };
  }

  // For the enemy team, which champions should I not pick?
  // Returns one entry per champion to avoid, worst first:
  // { avoid, level, because: [{ enemy, level, reason }] }
  function findBannedPicks(rules, enemyKeys) {
    const enemies = new Set(enemyKeys.filter(Boolean));
    const byAvoid = new Map();
    for (const r of rules) {
      if (!enemies.has(r.enemy)) continue;
      let entry = byAvoid.get(r.avoid);
      if (!entry) {
        entry = { avoid: r.avoid, level: r.level, because: [] };
        byAvoid.set(r.avoid, entry);
      }
      entry.because.push({ enemy: r.enemy, level: r.level, reason: r.reason });
      if (LEVELS[r.level].rank > LEVELS[entry.level].rank) entry.level = r.level;
    }
    return [...byAvoid.values()].sort(
      (a, b) =>
        LEVELS[b.level].rank - LEVELS[a.level].rank ||
        b.because.length - a.because.length ||
        a.avoid.localeCompare(b.avoid)
    );
  }

  // ---------- League client (LCU) ----------

  // lockfile: "LeagueClient:<pid>:<port>:<password>:<protocol>"
  function parseLockfile(text) {
    const parts = String(text || '').trim().split(':');
    if (parts.length < 5) return null;
    const port = Number(parts[2]);
    if (!port) return null;
    return { port, password: parts[3], protocol: parts[4] || 'https' };
  }

  // Command line of LeagueClientUx: "... --app-port=1234 --remoting-auth-token=abc ..."
  function parseClientCommandLine(text) {
    const s = String(text || '');
    const port = s.match(/--app-port=["']?(\d+)/);
    const token = s.match(/--remoting-auth-token=["']?([\w-]+)/);
    if (!port || !token) return null;
    return { port: Number(port[1]), password: token[1], protocol: 'https' };
  }

  // session: GET /lol-champ-select/v1/session
  // idToKey: Map of numeric champion id -> champion key (e.g. 157 -> "Yasuo")
  function readChampSelect(session, idToKey) {
    const keyOf = (id) => (id && idToKey.get(Number(id))) || null;
    const enemies = (session.theirTeam || []).map((p) => keyOf(p.championId)).filter(Boolean);
    const me = (session.myTeam || []).find((p) => p.cellId === session.localPlayerCellId);
    const myChampion = me ? keyOf(me.championId) || keyOf(me.championPickIntent) : null;
    const myLocked = !!(me && me.championId);
    return { enemies, myChampion, myLocked };
  }

  return {
    LEVELS,
    normalize,
    toChosung,
    searchChampions,
    validateRule,
    upsertRule,
    removeRule,
    parseRulesFile,
    findBannedPicks,
    parseLockfile,
    parseClientCommandLine,
    readChampSelect,
  };
});
