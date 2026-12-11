FROM node:22-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma ./prisma
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS production-dependencies
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
# Prisma CLI and its config/merge tooling are build-time only. Keep them out of
# the app and seed runtime images (the generated Prisma Client remains intact).
RUN npm ci --omit=dev --legacy-peer-deps --ignore-scripts && rm -rf node_modules/prisma node_modules/@prisma/config node_modules/deepmerge-ts node_modules/effect

FROM node:22-alpine AS runtime
RUN apk add --no-cache openssl
ENV NODE_ENV=production
ENV VERCEL_CONTAINER=true
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/uploads && chown -R node:node /app
USER node
EXPOSE 80
CMD ["npm", "start"]
