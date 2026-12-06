# Multi-stage production build for SixtyFour (Node 24 + native node:sqlite + Stockfish 18 WASM)
FROM node:24-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
COPY shared/package.json ./shared/
COPY server/package.json server/package-lock.json* ./server/
COPY client/package.json client/package-lock.json* ./client/

RUN npm install && npm --prefix server install && npm --prefix client install

COPY shared ./shared
COPY server ./server
COPY client ./client

RUN npm run build

FROM node:24-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV SQLITE_DB_PATH=/data/sixtyfour.sqlite

COPY package.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/

RUN npm install --omit=dev && npm --prefix server install --omit=dev

COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist
COPY --from=builder /app/client/node_modules/stockfish/bin/stockfish-18-lite-single.js ./engine/
COPY --from=builder /app/client/node_modules/stockfish/bin/stockfish-18-lite-single.wasm ./engine/
COPY --from=builder /app/client/node_modules/stockfish/bin/stockfish-18.js ./engine/
COPY --from=builder /app/client/node_modules/stockfish/bin/stockfish-18.wasm ./engine/
COPY --from=builder /app/client/node_modules/stockfish/bin/stockfish-18-single.js ./engine/
COPY --from=builder /app/client/node_modules/stockfish/bin/stockfish-18-single.wasm ./engine/

RUN mkdir -p /data

EXPOSE 3001

CMD ["node", "server/dist/server/src/index.js"]
