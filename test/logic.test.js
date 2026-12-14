const test = require('node:test');
const assert = require('node:assert/strict');
const Logic = require('../src/shared/logic');
const champions = require('../data/champions.json');

const keys = new Set(champions.map((c) => c.key));

test('champion list has unique keys and names', () => {
  assert.equal(keys.size, champions.length);
  assert.equal(new Set(champions.map((c) => c.name)).size, champions.length);
});

test('search by Korean name, initial consonants and English key', () => {
  assert.equal(Logic.searchChampions(champions, '야스')[0].key, 'Yasuo');
  assert.equal(Logic.searchChampions(champions, 'ㅇㅅㅇ')[0].key, 'Yasuo');
  assert.equal(Logic.searchChampions(champions, 'ㅁㅍ')[0].key, 'Malphite');
  assert.equal(Logic.searchChampions(champions, 'wukong').length, 0);
  assert.equal(Logic.searchChampions(champions, '오공')[0].key, 'MonkeyKing');
  assert.equal(Logic.searchChampions(champions, 'lee sin')[0].key, 'LeeSin');
  assert.deepEqual(Logic.searchChampions(champions, '   '), []);
});

test('validateRule', () => {
  const ok = { enemy: 'Malphite', avoid: 'Tryndamere', level: 'never' };
  assert.equal(Logic.validateRule(ok, keys), null);
  assert.ok(Logic.validateRule({ ...ok, avoid: 'Malphite' }, keys));
  assert.ok(Logic.validateRule({ ...ok, enemy: 'Nobody' }, keys));
  assert.ok(Logic.validateRule({ ...ok, level: 'maybe' }, keys));
  assert.ok(Logic.validateRule({ ...ok, avoid: null }, keys));
});

test('upsertRule replaces the same pair, removeRule removes it', () => {
  let rules = [];
  rules = Logic.upsertRule(rules, { enemy: 'Malphite', avoid: 'Tryndamere', level: 'bad', reason: ' a ' });
  rules = Logic.upsertRule(rules, { enemy: 'Malphite', avoid: 'Tryndamere', level: 'never', reason: 'b' });
  assert.deepEqual(rules, [{ enemy: 'Malphite', avoid: 'Tryndamere', level: 'never', reason: 'b' }]);
  assert.deepEqual(Logic.removeRule(rules, 'Malphite', 'Tryndamere'), []);
});

test('findBannedPicks merges enemies and puts the worst first', () => {
  const rules = [
    { enemy: 'Malphite', avoid: 'Tryndamere', level: 'bad', reason: 'armor' },
    { enemy: 'Teemo', avoid: 'Tryndamere', level: 'never', reason: 'blind' },
    { enemy: 'Teemo', avoid: 'Garen', level: 'bad', reason: '' },
    { enemy: 'Morgana', avoid: 'Blitzcrank', level: 'never', reason: '' },
  ];
  const result = Logic.findBannedPicks(rules, ['Malphite', 'Teemo', null]);
  assert.deepEqual(result.map((r) => [r.avoid, r.level, r.because.length]), [
    ['Tryndamere', 'never', 2],
    ['Garen', 'bad', 1],
  ]);
  assert.deepEqual(Logic.findBannedPicks(rules, []), []);
});

test('parseRulesFile keeps valid rules and counts the rest', () => {
  const { rules, skipped } = Logic.parseRulesFile(
    { rules: [{ enemy: 'Malphite', avoid: 'Tryndamere', level: 'never' }, { enemy: 'X', avoid: 'Y', level: 'never' }] },
    keys
  );
  assert.equal(rules.length, 1);
  assert.equal(skipped, 1);
  assert.throws(() => Logic.parseRulesFile({ nope: 1 }, keys));
});

test('client credentials from lockfile and command line', () => {
  assert.deepEqual(Logic.parseLockfile('LeagueClient:1234:54321:secretPw:https'), {
    port: 54321,
    password: 'secretPw',
    protocol: 'https',
  });
  assert.equal(Logic.parseLockfile('garbage'), null);
  const cmd = '"C:/Riot Games/League of Legends/LeagueClientUx.exe" "--remoting-auth-token=AbC_12-x" "--app-port=61234" --foo';
  assert.deepEqual(Logic.parseClientCommandLine(cmd), { port: 61234, password: 'AbC_12-x', protocol: 'https' });
  assert.equal(Logic.parseClientCommandLine('nothing here'), null);
});

test('readChampSelect finds enemies and my hovered or locked champion', () => {
  const idToKey = new Map([[54, 'Malphite'], [23, 'Tryndamere'], [17, 'Teemo']]);
  const session = {
    localPlayerCellId: 2,
    myTeam: [
      { cellId: 1, championId: 0, championPickIntent: 0 },
      { cellId: 2, championId: 0, championPickIntent: 23 },
    ],
    theirTeam: [{ championId: 54 }, { championId: 0 }, { championId: 17 }],
  };
  assert.deepEqual(Logic.readChampSelect(session, idToKey), {
    enemies: ['Malphite', 'Teemo'],
    myChampion: 'Tryndamere',
    myLocked: false,
  });
  session.myTeam[1].championId = 23;
  assert.equal(Logic.readChampSelect(session, idToKey).myLocked, true);
});
