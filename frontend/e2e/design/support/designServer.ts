import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function designReferenceRoot(): string {
  const candidates = [
    path.resolve(process.cwd(), 'design-reference/part2'),
    path.resolve(process.cwd(), 'frontend/design-reference/part2'),
  ];
  const root = candidates.find((candidate) => existsSync(candidate));

  if (!root) {
    throw new Error(
      'Design reference directory is missing. Expected frontend/design-reference/part2.',
    );
  }

  return root;
}

export interface DesignReferenceServer {
  baseUrl: string;
  close: () => Promise<void>;
}

/**
 * Serves the unpacked design archive from the repo so acceptance specs compare
 * against the real reference HTML/CSS/SVG files, not committed approximations.
 */
export async function startDesignReferenceServer(): Promise<DesignReferenceServer> {
  const root = designReferenceRoot();
  const server: Server = createServer((request, response) => {
    void (async () => {
      try {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        const pathname = decodeURIComponent(url.pathname);
        const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const filePath = path.resolve(root, relativePath);

        if (filePath !== root && !filePath.startsWith(`${root}${path.sep}`)) {
          response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
          response.end('Forbidden');
          return;
        }

        const data = await readFile(filePath);
        const extension = path.extname(filePath).toLowerCase();
        response.writeHead(200, {
          'cache-control': 'no-store',
          'content-type': MIME_TYPES[extension] ?? 'application/octet-stream',
        });
        response.end(data);
      } catch {
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('Not found');
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();

  if (address === null || typeof address === 'string') {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new Error('Design reference server did not expose a TCP port.');
  }

  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    }),
  };
}
