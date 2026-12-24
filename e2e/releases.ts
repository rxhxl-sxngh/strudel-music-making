import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo, Socket } from 'node:net';
import { extname, join } from 'node:path';
import { tone } from './sampleSites.ts';

const DIST = join(import.meta.dirname, '../dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

/** A server that can be unplugged. */
class Plug {
  up = true;
  private server: Server;
  private sockets = new Set<Socket>();

  constructor(answer: (path: string) => Promise<{ status?: number; type?: string; body?: string | Buffer }>) {
    this.server = createServer(async (req, res) => {
      const { status = 200, type = 'text/plain', body = '' } = await answer(new URL(req.url!, 'http://x').pathname);
      // As on GitHub Pages, where a browser may keep files for ten minutes without asking.
      res.writeHead(status, { 'content-type': type, 'cache-control': 'max-age=600', 'access-control-allow-origin': '*' }).end(body);
    });
    this.server.on('connection', (socket) => {
      if (!this.up) return void socket.destroy();
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
  }

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, resolve));
    return `http://localhost:${(this.server.address() as AddressInfo).port}`;
  }

  set(up: boolean) {
    this.up = up;
    if (!up) for (const socket of this.sockets) socket.destroy();
  }

  stop() {
    this.set(false);
    this.server.close();
  }
}

/**
 * The built app on a server of its own, under a path like on GitHub Pages,
 * where the test can release new versions and cut the connection.
 */
export class Site {
  /** The version being served, 1 to begin with. */
  version = 1;
  /** Serve the worker that removes itself, as a build with the switch off does. */
  switchedOff = false;
  /** Files the server no longer has. */
  gone = /^$/;
  /** Files that only arrive once `held` resolves. */
  slow = /^$/;
  held: Promise<void> = Promise.resolve();
  readonly soundsAsked: string[] = [];
  url = '';
  soundsUrl = '';

  private app = new Plug(async (path) => {
    const file = path.replace(/^\/music\//, '') || 'index.html';
    if (!path.startsWith('/music/') || this.gone.test(file)) return { status: 404 };
    if (this.slow.test(file)) await this.held;
    try {
      const body = await readFile(join(DIST, file));
      const type = TYPES[extname(file)];
      return { type, body: /^(sw\.js|index\.html)$/.test(file) ? await this.released(body.toString()) : body };
    } catch {
      return { status: 404 };
    }
  });
  private sounds = new Plug(async (path) => {
    this.soundsAsked.push(path);
    return { type: 'audio/wav', body: tone() };
  });

  async start() {
    this.url = `${await this.app.start()}/music/`;
    this.soundsUrl = `${await this.sounds.start()}/`;
    return this;
  }

  stop() {
    this.app.stop();
    this.sounds.stop();
  }

  connect(up: boolean) {
    this.app.set(up);
    this.sounds.set(up);
  }

  private async released(text: string) {
    const [, build] = /name="build" content="(\w+)"/.exec(await readFile(join(DIST, 'index.html'), 'utf8'))!;
    const out = text.replaceAll(build, `${build}v${this.version}`);
    return this.switchedOff ? out.replace('"on":true', '"on":false') : out;
  }
}
