FROM node:24-bookworm-slim AS dependencies
WORKDIR /opt/inhouse
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /opt/inhouse
COPY --from=dependencies /opt/inhouse/node_modules ./node_modules
COPY . .
RUN mkdir -p /var/lib/inhouse && chown node:node /var/lib/inhouse && chmod 700 /var/lib/inhouse
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 INHOUSE_DATA=/var/lib/inhouse
USER node
EXPOSE 3000
ENTRYPOINT ["node","out/enterprise/main.js"]
CMD ["serve"]
