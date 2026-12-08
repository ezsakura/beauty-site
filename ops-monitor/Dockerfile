FROM node:22-alpine
RUN apk add --no-cache docker-cli
WORKDIR /app
COPY package.json server.mjs ./
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
CMD ["npm","start"]
