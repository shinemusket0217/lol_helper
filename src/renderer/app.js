'use strict';
/* global Logic */

const bridge = window.api;

const state = {
  champions: [],
  byKey: new Map(),
  rules: [],
  manualEnemies: [null, null, null, null, null],
  manualMine: null,
  client: { connected: false, inChampSelect: false, enemies: [], myChampion: null, myLocked: false },
  editing: null, // { enemy, avoid } of the rule being edited
  formLevel: 'never',
};

let iconBase = null; // Data Dragon icon URL prefix, once the latest version is known

// ---------- helpers ----------

const $ = (sel) => document.querySelector(sel);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

const nameOf = (key) => (state.byKey.get(key) || { name: key }).name;

// 은/는: picks the particle by whether the name ends in a final consonant.
function withTopic(word) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const hasFinal = code >= 0 && code < 11172 && code % 28 !== 0;
  return word + (hasFinal ? '은' : '는');
}

function icon(key, size = 'md') {
  const box = el('span', { class: `icon icon-${size}`, title: nameOf(key) });
  box.append(el('span', { class: 'icon-letter' }, nameOf(key).slice(0, 1)));
  if (iconBase) {
    const img = el('img', { src: `${iconBase}${key}.png`, alt: '', loading: 'lazy' });
    img.addEventListener('error', () => img.remove());
    box.append(img);
  }
  return box;
}

function levelBadge(level) {
  return el('span', { class: `badge badge-${level}` }, Logic.LEVELS[level].label);
}

let toastTimer;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), 2600);
}

// ---------- champion picker ----------

function createPicker({ placeholder = '챔피언 검색', onChange, size = 'md' } = {}) {
  let value = null;
  let results = [];
  let active = 0;
  let disabled = false;

  const root = el('div', { class: `picker picker-${size}` });
  const input = el('input', { type: 'text', placeholder, spellcheck: 'false' });
  const list = el('ul', { class: 'picker-list', role: 'listbox' });
  const chip = el('div', { class: 'picker-chip' });
  root.append(chip, input, list);

  function renderChip() {
    chip.replaceChildren();
    root.classList.toggle('has-value', !!value);
    if (!value) return;
    chip.append(icon(value, 'sm'), el('span', { class: 'chip-name' }, nameOf(value)));
    if (!disabled) {
      chip.append(
        el('button', { type: 'button', class: 'chip-clear', title: '지우기', onclick: () => set(null, true, true) }, '×')
      );
    }
  }

  function renderList() {
    list.replaceChildren(
      ...results.map((c, i) =>
        el(
          'li',
          {
            class: i === active ? 'active' : '',
            role: 'option',
            onmousedown: (e) => {
              e.preventDefault();
              choose(c.key);
            },
          },
          icon(c.key, 'sm'),
          el('span', {}, c.name),
          el('span', { class: 'muted' }, c.key)
        )
      )
    );
    root.classList.toggle('open', results.length > 0);
  }

  function close() {
    results = [];
    renderList();
  }

  function choose(key) {
    input.value = '';
    close();
    set(key, true);
  }

  function set(key, fire = false, focusAfter = false) {
    value = key || null;
    renderChip();
    if (fire && onChange) onChange(value);
    if (focusAfter) input.focus();
  }

  input.addEventListener('input', () => {
    results = Logic.searchChampions(state.champions, input.value);
    active = 0;
    renderList();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && results.length) {
      active = (active + 1) % results.length;
      renderList();
      e.preventDefault();
    } else if (e.key === 'ArrowUp' && results.length) {
      active = (active - 1 + results.length) % results.length;
      renderList();
      e.preventDefault();
    } else if (e.key === 'Enter') {
      if (results[active]) {
        choose(results[active].key);
        e.preventDefault();
      }
    } else if (e.key === 'Escape') {
      input.value = '';
      close();
    } else if (e.key === 'Backspace' && !input.value && value) {
      set(null, true);
    }
  });
  input.addEventListener('blur', () => setTimeout(close, 100));
  chip.addEventListener('click', (e) => {
    if (!disabled && !e.target.closest('.chip-clear')) input.focus();
  });

  return {
    el: root,
    get: () => value,
    set,
    focus: () => input.focus(),
    setDisabled(on) {
      disabled = on;
      input.disabled = on;
      root.classList.toggle('disabled', on);
      renderChip();
    },
  };
}

// ---------- pick check ----------

const enemyPickers = [];
let myPicker;

function currentEnemies() {
  return state.client.inChampSelect ? state.client.enemies : state.manualEnemies.filter(Boolean);
}

function currentMine() {
  return state.client.inChampSelect ? state.client.myChampion : state.manualMine;
}

function setupCheckView() {
  const slots = $('#enemy-slots');
  for (let i = 0; i < 5; i++) {
    const p = createPicker({
      placeholder: `상대 ${i + 1}`,
      onChange: (key) => {
        state.manualEnemies[i] = key;
        renderCheck();
      },
    });
    enemyPickers.push(p);
    slots.append(p.el);
  }
  myPicker = createPicker({
    placeholder: '내 챔프 (선택)',
    size: 'lg',
    onChange: (key) => {
      state.manualMine = key;
      renderCheck();
    },
  });
  $('#my-slot').append(myPicker.el);
  $('#clear-enemies').addEventListener('click', () => {
    state.manualEnemies = [null, null, null, null, null];
    state.manualMine = null;
    enemyPickers.forEach((p) => p.set(null));
    myPicker.set(null);
    renderCheck();
  });
}

function syncCheckInputs() {
  const auto = state.client.inChampSelect;
  const enemies = currentEnemies();
  enemyPickers.forEach((p, i) => {
    p.set(auto ? enemies[i] || null : state.manualEnemies[i]);
    p.setDisabled(auto);
  });
  myPicker.set(currentMine());
  myPicker.setDisabled(auto);
  $('#clear-enemies').hidden = auto;
  $('#enemy-hint').textContent = auto
    ? '챔프 선택 중: 클라이언트에서 상대 픽을 자동으로 가져오고 있어요.'
    : '상대 챔피언을 입력하세요. 챔프 선택 중이면 클라이언트에서 자동으로 채워집니다.';
}

function renderCheck() {
  syncCheckInputs();
  const enemies = currentEnemies();
  const mine = currentMine();
  const banned = Logic.findBannedPicks(state.rules, enemies);

  // verdict for my champion
  const verdict = $('#verdict');
  verdict.className = 'verdict';
  verdict.replaceChildren();
  const myEntry = mine && banned.find((b) => b.avoid === mine);
  if (!mine) {
    verdict.classList.add('idle');
    verdict.append(el('div', { class: 'verdict-title' }, '내 챔프를 고르면 픽해도 되는지 알려 드려요.'));
  } else if (myEntry) {
    verdict.classList.add(myEntry.level);
    verdict.append(
      el(
        'div',
        { class: 'verdict-title' },
        myEntry.level === 'never' ? `${nameOf(mine)} 픽 금지!` : `${withTopic(nameOf(mine))} 비추천`
      ),
      el(
        'ul',
        { class: 'reasons' },
        myEntry.because.map((b) =>
          el('li', {}, el('strong', {}, `vs ${nameOf(b.enemy)}`), b.reason ? ` · ${b.reason}` : '')
        )
      )
    );
  } else {
    verdict.classList.add('ok');
    verdict.append(
      el(
        'div',
        { class: 'verdict-title' },
        enemies.length ? `${nameOf(mine)}: 지정한 카운터 없음` : `${nameOf(mine)}: 상대 픽을 기다리는 중`
      )
    );
  }

  // banned list
  const results = $('#results');
  const never = banned.filter((b) => b.level === 'never').length;
  $('#result-summary').textContent = banned.length ? `절대 금지 ${never} · 비추천 ${banned.length - never}` : '';

  if (!state.rules.length) {
    results.replaceChildren(
      el(
        'div',
        { class: 'empty' },
        el('p', {}, '아직 지정한 카운터가 없어요.'),
        el('button', { class: 'btn primary', onclick: () => showTab('edit') }, '카운터 지정하러 가기')
      )
    );
    return;
  }
  if (!enemies.length) {
    results.replaceChildren(el('div', { class: 'empty' }, el('p', {}, '상대 챔피언이 정해지면 여기에 픽 금지 챔프가 나와요.')));
    return;
  }
  if (!banned.length) {
    results.replaceChildren(el('div', { class: 'empty' }, el('p', {}, '이 상대들에 대해 지정한 카운터가 없어요.')));
    return;
  }
  results.replaceChildren(
    ...banned.map((b) =>
      el(
        'div',
        { class: `ban-card ${b.level} ${b.avoid === mine ? 'is-mine' : ''}` },
        icon(b.avoid, 'lg'),
        el(
          'div',
          { class: 'ban-body' },
          el('div', { class: 'ban-title' }, el('span', { class: 'ban-name' }, nameOf(b.avoid)), levelBadge(b.level)),
          el(
            'ul',
            { class: 'reasons' },
            b.because.map((x) =>
              el('li', {}, icon(x.enemy, 'xs'), el('strong', {}, nameOf(x.enemy)), x.reason ? ` · ${x.reason}` : '')
            )
          )
        )
      )
    )
  );
}

// ---------- counter editor ----------

let formEnemy;
let formAvoid;

function setupEditView() {
  formEnemy = createPicker({ placeholder: '상대 챔프 검색 (예: ㅁㅍ)', onChange: () => clearFormError() });
  formAvoid = createPicker({ placeholder: '픽 금지 챔프 검색', onChange: () => clearFormError() });
  $('#form-enemy').append(formEnemy.el);
  $('#form-avoid').append(formAvoid.el);

  $('#form-level').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-level]');
    if (btn) setFormLevel(btn.dataset.level);
  });
  $('#rule-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitRule();
  });
  $('#form-cancel').addEventListener('click', resetForm);
  $('#rule-filter').addEventListener('input', renderRuleList);

  $('#export-btn').addEventListener('click', async () => {
    try {
      const file = await bridge.exportRules();
      if (file) toast('내보냈어요.');
    } catch (err) {
      toast(`내보내지 못했어요: ${err.message}`, 'error');
    }
  });
  $('#import-btn').addEventListener('click', async () => {
    try {
      const res = await bridge.importRules('merge');
      if (!res) return;
      setRules(res.rules);
      toast(`${res.imported}개 가져옴${res.skipped ? `, ${res.skipped}개는 형식이 맞지 않아 건너뜀` : ''}`);
    } catch (err) {
      toast(`가져오지 못했어요: ${err.message}`, 'error');
    }
  });
}

function setFormLevel(level) {
  state.formLevel = level;
  document.querySelectorAll('#form-level button').forEach((b) => b.classList.toggle('on', b.dataset.level === level));
}

function clearFormError() {
  $('#form-error').textContent = '';
}

function resetForm() {
  state.editing = null;
  formAvoid.set(null);
  $('#form-reason').value = '';
  setFormLevel('never');
  $('#form-title').textContent = '새 카운터';
  $('#form-submit').textContent = '추가';
  $('#form-cancel').hidden = true;
  clearFormError();
}

function startEdit(rule) {
  state.editing = { enemy: rule.enemy, avoid: rule.avoid };
  formEnemy.set(rule.enemy);
  formAvoid.set(rule.avoid);
  $('#form-reason').value = rule.reason || '';
  setFormLevel(rule.level);
  $('#form-title').textContent = `수정 중: ${nameOf(rule.enemy)} → ${nameOf(rule.avoid)}`;
  $('#form-submit').textContent = '수정 저장';
  $('#form-cancel').hidden = false;
  clearFormError();
  $('#rule-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function submitRule() {
  const rule = {
    enemy: formEnemy.get(),
    avoid: formAvoid.get(),
    level: state.formLevel,
    reason: $('#form-reason').value,
  };
  const error = Logic.validateRule(rule, new Set(state.byKey.keys()));
  if (error) {
    $('#form-error').textContent = error;
    return;
  }
  const exists = state.rules.some((r) => r.enemy === rule.enemy && r.avoid === rule.avoid);
  let rules = state.rules;
  if (state.editing) rules = Logic.removeRule(rules, state.editing.enemy, state.editing.avoid);
  rules = Logic.upsertRule(rules, rule);
  if (!(await persist(rules))) return;

  toast(state.editing ? '수정했어요.' : exists ? '이미 있던 카운터를 덮어썼어요.' : `추가: ${nameOf(rule.enemy)} → ${nameOf(rule.avoid)}`);
  // keep the enemy so several counters for one champion can be added in a row
  resetForm();
  formAvoid.focus();
}

async function deleteRule(rule) {
  if (!(await persist(Logic.removeRule(state.rules, rule.enemy, rule.avoid)))) return;
  if (state.editing && state.editing.enemy === rule.enemy && state.editing.avoid === rule.avoid) resetForm();
  toast('삭제했어요.');
}

async function persist(rules) {
  try {
    setRules(await bridge.saveRules(rules));
    return true;
  } catch (err) {
    toast(`저장하지 못했어요: ${err.message}`, 'error');
    return false;
  }
}

function setRules(rules) {
  state.rules = rules;
  $('#rule-count').textContent = rules.length;
  renderRuleList();
  renderCheck();
}

function renderRuleList() {
  const list = $('#rule-list');
  if (!state.rules.length) {
    list.replaceChildren(
      el('div', { class: 'empty' }, el('p', {}, '위에서 "상대가 이 챔프면 → 이 챔프는 픽 금지"를 하나씩 추가하세요.'))
    );
    return;
  }

  const q = $('#rule-filter').value;
  const match = q ? new Set(Logic.searchChampions(state.champions, q, 999).map((c) => c.key)) : null;
  const groups = new Map();
  for (const r of state.rules) {
    if (match && !match.has(r.enemy) && !match.has(r.avoid)) continue;
    if (!groups.has(r.enemy)) groups.set(r.enemy, []);
    groups.get(r.enemy).push(r);
  }
  if (!groups.size) {
    list.replaceChildren(el('div', { class: 'empty' }, el('p', {}, '찾는 챔프가 들어간 카운터가 없어요.')));
    return;
  }

  const rank = (l) => Logic.LEVELS[l].rank;
  const sorted = [...groups.entries()].sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0]), 'ko'));
  list.replaceChildren(
    ...sorted.map(([enemy, rules]) =>
      el(
        'div',
        { class: 'rule-group' },
        el(
          'div',
          { class: 'rule-group-head' },
          icon(enemy, 'md'),
          el('span', { class: 'group-name' }, `상대 ${nameOf(enemy)}`),
          el('span', { class: 'muted' }, `${rules.length}개`),
          el(
            'button',
            {
              class: 'link',
              onclick: () => {
                resetForm();
                formEnemy.set(enemy);
                $('#rule-form').scrollIntoView({ behavior: 'smooth' });
                formAvoid.focus();
              },
            },
            '+ 추가'
          )
        ),
        rules
          .sort((a, b) => rank(b.level) - rank(a.level) || nameOf(a.avoid).localeCompare(nameOf(b.avoid), 'ko'))
          .map((r) =>
            el(
              'div',
              { class: 'rule-row' },
              icon(r.avoid, 'sm'),
              el('span', { class: 'rule-avoid' }, nameOf(r.avoid)),
              levelBadge(r.level),
              el('span', { class: 'rule-reason' }, r.reason || ''),
              el('button', { class: 'link', onclick: () => startEdit(r) }, '수정'),
              el('button', { class: 'link danger', onclick: () => deleteRule(r) }, '삭제')
            )
          )
      )
    )
  );
}

// ---------- tabs, client status ----------

function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
}

function renderClientStatus() {
  const s = state.client;
  const box = $('#client-status');
  box.className = `client-status ${s.inChampSelect ? 'select' : s.connected ? 'on' : ''}`;
  box.querySelector('.label').textContent = s.inChampSelect ? '챔프 선택 중' : s.connected ? '클라이언트 연결됨' : '클라이언트 없음';
}

async function loadIcons() {
  try {
    const res = await fetch('https://ddragon.leagueoflegends.com/api/versions.json');
    const [latest] = await res.json();
    iconBase = `https://ddragon.leagueoflegends.com/cdn/${latest}/img/champion/`;
    renderCheck();
    renderRuleList();
  } catch {
    // offline: letters stay in place of icons
  }
}

async function init() {
  state.champions = await bridge.getChampions();
  state.byKey = new Map(state.champions.map((c) => [c.key, c]));

  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  $('#on-top').addEventListener('change', async (e) => {
    e.target.checked = await bridge.setAlwaysOnTop(e.target.checked);
  });

  setupCheckView();
  setupEditView();
  setRules(await bridge.getRules());

  state.client = await bridge.getClientState();
  renderClientStatus();
  renderCheck();
  bridge.onClientUpdate((s) => {
    state.client = s;
    renderClientStatus();
    renderCheck();
  });

  loadIcons();
}

init();
