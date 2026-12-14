const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const Logic = require('../shared/logic');
const { LeagueClient } = require('./lcu');

const ROOT = path.join(__dirname, '..', '..');
const champions = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'champions.json'), 'utf8'));
const championKeys = new Set(champions.map((c) => c.key));

// Counters live in the user's app data folder so updates never overwrite them.
const countersPath = () => path.join(app.getPath('userData'), 'counters.json');

function loadRules() {
  try {
    return Logic.parseRulesFile(JSON.parse(fs.readFileSync(countersPath(), 'utf8')), championKeys).rules;
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('counters.json을 읽지 못했습니다:', err);
    return [];
  }
}

function saveRules(rules) {
  const file = countersPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, rules }, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

let win;
// LOL_INSTALL_DIR: League install folder, if it is not in the default place (holds the lockfile).
const client = new LeagueClient({ getInstallDir: () => process.env.LOL_INSTALL_DIR || null });

function createWindow() {
  win = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 760,
    minHeight: 560,
    title: '롤 도우미',
    backgroundColor: '#0b0f17',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
}

ipcMain.handle('champions:get', () => champions);
ipcMain.handle('rules:get', () => loadRules());

ipcMain.handle('rules:save', (_e, rules) => {
  const { rules: clean, skipped } = Logic.parseRulesFile({ rules }, championKeys);
  if (skipped) throw new Error('잘못된 카운터가 있어 저장하지 않았습니다.');
  saveRules(clean);
  return clean;
});

ipcMain.handle('rules:export', async () => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '카운터 내보내기',
    defaultPath: 'lol-helper-counters.json',
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, JSON.stringify({ version: 1, rules: loadRules() }, null, 2), 'utf8');
  return filePath;
});

// mode: "merge" keeps existing counters (imported ones win on the same pair), "replace" drops them.
ipcMain.handle('rules:import', async (_e, mode) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '카운터 가져오기',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePaths.length) return null;
  const parsed = Logic.parseRulesFile(JSON.parse(fs.readFileSync(filePaths[0], 'utf8')), championKeys);
  let rules = mode === 'replace' ? [] : loadRules();
  for (const r of parsed.rules) rules = Logic.upsertRule(rules, r);
  saveRules(rules);
  return { rules, imported: parsed.rules.length, skipped: parsed.skipped };
});

ipcMain.handle('window:setOnTop', (_e, on) => {
  win.setAlwaysOnTop(!!on);
  return win.isAlwaysOnTop();
});

ipcMain.handle('client:state', () => client.state);
client.on('update', (state) => {
  if (win && !win.isDestroyed()) win.webContents.send('client:update', state);
});

app.whenReady().then(() => {
  createWindow();
  client.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  client.stop();
  if (process.platform !== 'darwin') app.quit();
});
