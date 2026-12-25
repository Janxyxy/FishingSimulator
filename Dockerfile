FROM node:24.22.1-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js ./
COPY lib ./lib
COPY views ./views
COPY public ./public

USER node
CMD ["node", "server.js"]
