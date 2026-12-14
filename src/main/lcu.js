// Talks to the local League client (LCU API) to follow champ select.
// The client serves HTTPS on 127.0.0.1 with its own self-signed certificate,
// so certificate checks are turned off for these localhost requests only.
const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { EventEmitter } = require('events');
const Logic = require('../shared/logic');

const POLL_MS = 1500;

const LOCKFILE_DIRS = [
  'C:\\Riot Games\\League of Legends',
  'D:\\Riot Games\\League of Legends',
  '/Applications/League of Legends.app/Contents/LoL',
];

const localAgent = new https.Agent({ rejectUnauthorized: false });

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(err ? '' : stdout));
  });
}

async function credentialsFromProcess() {
  let out = '';
  if (process.platform === 'win32') {
    out = await run('powershell.exe', [
      '-NoProfile',
      '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='LeagueClientUx.exe'\" | Select-Object -ExpandProperty CommandLine",
    ]);
  } else if (process.platform === 'darwin') {
    out = await run('ps', ['-A', '-o', 'args']);
    out = out.split('\n').find((l) => l.includes('LeagueClientUx')) || '';
  }
  return Logic.parseClientCommandLine(out);
}

function credentialsFromLockfile(extraDir) {
  const dirs = extraDir ? [extraDir, ...LOCKFILE_DIRS] : LOCKFILE_DIRS;
  for (const dir of dirs) {
    try {
      const creds = Logic.parseLockfile(fs.readFileSync(path.join(dir, 'lockfile'), 'utf8'));
      if (creds) return creds;
    } catch {
      // not installed here
    }
  }
  return null;
}

function request(creds, urlPath) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port: creds.port,
        path: urlPath,
        method: 'GET',
        agent: localAgent,
        timeout: 3000,
        headers: {
          Accept: 'application/json',
          Authorization: 'Basic ' + Buffer.from('riot:' + creds.password).toString('base64'),
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (body += d));
        res.on('end', () => {
          let json = null;
          try {
            json = body ? JSON.parse(body) : null;
          } catch {
            // keep null
          }
          resolve({ status: res.statusCode, json });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

class LeagueClient extends EventEmitter {
  constructor({ getInstallDir } = {}) {
    super();
    this.getInstallDir = getInstallDir || (() => null);
    this.creds = null;
    this.idToKey = null;
    this.timer = null;
    this.state = { connected: false, inChampSelect: false, enemies: [], myChampion: null, myLocked: false };
  }

  start() {
    if (!this.timer) this.loop();
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  async loop() {
    try {
      await this.tick();
    } catch {
      this.creds = null;
      this.idToKey = null;
      this.update({ connected: false, inChampSelect: false, enemies: [], myChampion: null, myLocked: false });
    }
    this.timer = setTimeout(() => this.loop(), POLL_MS);
  }

  async tick() {
    if (!this.creds) {
      this.creds = (await credentialsFromProcess()) || credentialsFromLockfile(this.getInstallDir());
      if (!this.creds) throw new Error('client not running');
    }
    if (!this.idToKey) {
      const res = await request(this.creds, '/lol-game-data/assets/v1/champion-summary.json');
      if (res.status !== 200 || !Array.isArray(res.json)) throw new Error('client not ready');
      this.idToKey = new Map(res.json.filter((c) => c.id > 0).map((c) => [c.id, c.alias]));
    }
    const res = await request(this.creds, '/lol-champ-select/v1/session');
    if (res.status === 200 && res.json) {
      this.update({ connected: true, inChampSelect: true, ...Logic.readChampSelect(res.json, this.idToKey) });
    } else {
      this.update({ connected: true, inChampSelect: false, enemies: [], myChampion: null, myLocked: false });
    }
  }

  update(next) {
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.state = next;
    this.emit('update', next);
  }
}

module.exports = { LeagueClient };
