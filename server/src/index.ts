import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDatabase } from './db/seed.js';
import { authRouter } from './routes/auth.js';
import { openingsRouter } from './routes/openings.js';
import { trainingRouter } from './routes/training.js';
import { ledgerRouter } from './routes/ledger.js';
import { gamesRouter } from './routes/games.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

seedDatabase();

const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT || 3001);

app.use((_req, res, next) => {
  // Enable SharedArrayBuffer for multi-threaded Stockfish 18 WASM without blocking cross-origin Google Fonts
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  next();
});

app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// Serve Stockfish 18 WASM engine builds directly (Lite 7MB + Full NNUE 108MB single & multi-thread)
const candidateEngineDirs = [
  path.resolve(__dirname, '../../client/node_modules/stockfish/bin'),
  path.resolve(__dirname, '../../../../client/node_modules/stockfish/bin'),
  path.resolve(process.cwd(), 'client/node_modules/stockfish/bin'),
  path.resolve(process.cwd(), '../client/node_modules/stockfish/bin'),
  path.resolve(process.cwd(), 'engine'),
];
const engineBinDir = candidateEngineDirs.find((p) => fs.existsSync(path.join(p, 'stockfish-18.wasm')));
if (engineBinDir) {
  app.use(
    '/engine',
    express.static(engineBinDir, {
      setHeaders: (res) => {
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    })
  );
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'sixtyfour-api' });
});

app.use('/api/auth', authRouter);
app.use('/api/openings', openingsRouter);
app.use('/api/training', trainingRouter);
app.use('/api/training', gamesRouter);
app.use('/api/ledger', ledgerRouter);

// Serve built client assets when running in production mode
const candidateDists = [
  path.resolve(__dirname, '../../client/dist'),
  path.resolve(__dirname, '../../../../client/dist'),
  path.resolve(process.cwd(), '../client/dist'),
  path.resolve(process.cwd(), 'client/dist'),
];
const clientDist = candidateDists.find((p) => fs.existsSync(path.join(p, 'index.html')));
if (clientDist) {
  app.use(
    express.static(clientDist, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: 'Internal server error' });
  }
);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`SixtyFour API listening on http://localhost:${PORT}`);
});
