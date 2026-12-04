FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY contracts/ contracts/
COPY src/ src/
COPY scripts/ scripts/
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /app/dist/ dist/
COPY package.json ./
COPY server/ server/
COPY test/server.mjs test/synthetic.mjs test/
COPY test/public/analytics.js test/public/reports.js test/public/operations.html test/public/operations.js test/public/style.css test/public/
USER node
ENV OCULUS_HOST=0.0.0.0 PORT=4174
EXPOSE 4174
CMD ["node", "server/start.mjs"]
