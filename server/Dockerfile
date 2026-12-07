FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY contracts/ contracts/
COPY src/ src/
COPY scripts/ scripts/
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/dist/ dist/
COPY package.json ./
COPY server/ server/
COPY analytics/ analytics/
USER node
ENV OCULUS_HOST=0.0.0.0 PORT=4174
EXPOSE 4174
CMD ["node", "server/start.mjs"]
