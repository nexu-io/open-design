FROM node:24-alpine

RUN addgroup -S -g 1001 open-design-auth \
    && adduser -S -D -H -u 1001 -G open-design-auth open-design-auth

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.ts ./

RUN mkdir -p /data && chown -R open-design-auth:open-design-auth /app /data

USER open-design-auth
EXPOSE 8080
CMD ["node", "/app/server.ts"]
