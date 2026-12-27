# Démo en ligne : le pont en mode --public (faux jeu intégré). Electron est une
# devDependency, donc absent de l'image.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY server server
COPY proto proto
COPY public public
COPY LICENSE NOTICE ./

# Seul dossier inscriptible : l'hologramme téléchargé. Le volume hérite de ce propriétaire.
RUN mkdir -p cache/holo && chown -R node:node cache
USER node

EXPOSE 8742
CMD ["node", "server/bridge.js", "--public", "--host", "0.0.0.0"]
