FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm ci --omit=dev --workspace=@pixelforge/backend --include-workspace-root=false
COPY --chown=node:node backend/src ./backend/src
RUN mkdir -p /data/pixelforge && chown -R node:node /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 TEMP_DIR=/data/pixelforge
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "backend/src/server.js"]
