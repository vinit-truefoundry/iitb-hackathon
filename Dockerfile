# One image for both services: the booth (default command) and the vault MCP (`node server/vault-mcp.js`).
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY client ./client
RUN npm run build

FROM node:24-slim
# node:sqlite needs Node >= 22.14. The vault must listen on all interfaces so TrueForge can reach it in the cluster.
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 VAULT_MCP_HOST=0.0.0.0
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node server ./server
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node --from=build /app/client/dist ./client/dist
# The SQLite file lives in data/. Mount a persistent volume here, or every redeploy wipes the players.
RUN mkdir data && chown node:node data
USER node
EXPOSE 3000 8791
CMD ["node", "--no-warnings", "server/server.js"]
